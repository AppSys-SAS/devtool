use std::{collections::HashMap, net::SocketAddr, sync::{Arc, RwLock, atomic::{AtomicUsize, Ordering}}, time::Duration};
use async_trait::async_trait;
use crate::upgrade::{self,Stage};

use pingora::{prelude::*, proxy::FailToProxy};
use serde::Deserialize;

pub type Values = tokio::sync::watch::Sender<Option<Option<Arc<Added>>>>;
pub type Table = Arc<RwLock<Arc<crate::Config>>>;

#[derive(Deserialize)]
pub struct Route {
    pub network: bool,
    path: Option<String>,
    exclude: Option<String>,
    prefix: Option<String>,
    preserve: bool,
    pub reader: Option<String>,
    literal: Option<Arc<Added>>,
    frame: Option<String>,
    targets: Vec<Target>,
    #[serde(skip)]
    next: AtomicUsize,
}

impl Route {
    /// Return whether this route lacks a destination.
    pub fn empty(&self) -> bool { self.targets.is_empty() }
}

#[derive(Deserialize)]
struct Target {
    host: String,
    name: String,
    port: u16,
    secure: bool,
    tls: bool,
    base: String,
    exposed: bool,
    /// The addresses its name resolves to, the one that failed last at the end, resolved again once all failed.
    #[serde(skip)]
    addresses: RwLock<Option<Arc<Vec<SocketAddr>>>>,
}

impl Target {
    /// Give the addresses of the target, resolving its name when none is kept.
    async fn addresses(&self) -> Result<Arc<Vec<SocketAddr>>> {
        if let Some(addresses) = self.addresses.read().ok().and_then(|kept| kept.clone()) {
            return Ok(addresses)
        }
        let resolved: Vec<SocketAddr> = tokio::time::timeout(Duration::from_secs(10), tokio::net::lookup_host((self.name.as_str(), self.port))).await
            .ok().and_then(|r| r.ok()).ok_or_else(|| Error::new_str("unresolved upstream"))?.collect();
        if resolved.is_empty() {
            return Err(Error::new_str("unresolved upstream"))
        }
        let resolved = Arc::new(resolved);
        if let Ok(mut kept) = self.addresses.write() {
            *kept = Some(resolved.clone());
        }
        Ok(resolved)
    }

    /// Move an address that failed to connect after the others, or forget them all once none is left to try; an address
    /// the addresses kept no longer hold, resolved again meanwhile, leaves them as they are.
    fn failed(&self, address: SocketAddr, untried: bool) {
        let Ok(mut kept) = self.addresses.write() else {return};
        let Some(addresses) = kept.as_ref().filter(|addresses| addresses.contains(&address)) else {return};
        *kept = untried.then(|| Arc::new(addresses.iter().copied().filter(|a| *a != address).chain([address]).collect()));
    }
}

#[derive(Default)]
pub struct Context {
    route: Option<(Arc<Route>, usize)>,
    private: bool,
    connect_failed: bool,
    /// The address tried last for this request.
    address: Option<SocketAddr>,
    /// How many addresses of the target failed to connect for this request.
    failures: usize,
    /// Whether the target has an address this request did not try yet.
    untried: bool,
}

pub struct Router(pub Table);

#[derive(Clone, Default, Deserialize)]
pub struct Added {
    headers: HashMap<String, String>,
    cookies: indexmap::IndexMap<String, String>,
}

/// Merge service cookies by name while preserving browser cookie order.
fn merge(original: &str, values: &indexmap::IndexMap<String,String>) -> String {
    let mut names = std::collections::HashSet::new();
    let mut pairs = Vec::new();
    for pair in original.split(';').map(str::trim).filter(|p|!p.is_empty()) {
        let name=pair.split('=').next().unwrap_or_default().trim();
        names.insert(name);
        pairs.push(values.get(name).map_or_else(||pair.to_owned(),|v|format!("{name}={v}")));
    }
    for (name,value) in values {
        if !names.contains(name.as_str()) {pairs.push(format!("{name}={value}"))}
    }
    pairs.join("; ")
}

/// Join duplicate Cookie fields in their original order.
fn cookies(request: &RequestHeader) -> String {
    request.headers.get_all("cookie").iter().filter_map(|v| v.to_str().ok()).collect::<Vec<_>>().join("; ")
}

/// Select a route using the request authority and the original path including the query.
fn select(config: &crate::Config, host: &str, path: &str) -> Option<Arc<Route>> {
    config.routes.get(host)?.iter().find(|r| {
        r.path.as_ref().is_none_or(|p| path.starts_with(p))
            && !r.exclude.as_ref().is_some_and(|p| !p.is_empty() && path.starts_with(p))
    }).cloned()
}

#[async_trait]
impl ProxyHttp for Router {
    type CTX = Context;

    /// Allocate per-request routing state.
    fn new_ctx(&self) -> Context { Context::default() }

    /// Check the peer before resolving private values or dispatching a request.
    async fn request_filter(&self, session: &mut Session, ctx: &mut Context) -> Result<bool> {
        let config = self.0.read().map_err(|_| Error::new_str("routes unavailable"))?.clone();
        let request = session.req_header();
        let authority = request.uri.authority().cloned().or_else(|| request.headers.get("host")?.to_str().ok()?.parse().ok());
        let host = authority.as_ref().map(|a| a.host().to_ascii_lowercase()).unwrap_or_default();
        let path = request.uri.path_and_query().map_or("/", |p| p.as_str());
        let Some(route) = select(&config, &host, path) else {
            session.respond_error_with_body(404, "404 Not Found".into()).await?;
            return Ok(true)
        };
        let client = session.client_addr().and_then(|a| a.as_inet()).ok_or_else(|| Error::new_str("missing peer"))?.ip();
        if !route.network && !client.is_loopback() {
            session.respond_error_with_body(403, "403 Forbidden".into()).await?;
            return Ok(true)
        }
        let index = route.next.fetch_add(1, Ordering::Relaxed) % route.targets.len();
        let target = &route.targets[index];
        let tail = route.prefix.as_ref().and_then(|prefix| path.strip_prefix(prefix)).unwrap_or(path);
        let uri = format!("{}{}{}", target.base, if tail.starts_with('/') { "" } else { "/" }, tail);
        let cookie = cookies(request);
        let upgrading = session.is_upgrade_req();
        let mut extra = None;
        if !target.exposed {
            extra = route.literal.clone();
            if let Some(reader) = &route.reader {
                let mut values = config.values.get(reader).ok_or_else(|| Error::new_str("missing service"))?.subscribe();
                let lookup = tokio::time::timeout(Duration::from_secs(60), values.wait_for(Option::is_some));
                let result = if upgrading {
                    upgrade::set(session,Stage::ReadingValues);
                    tokio::select! {
                        biased;
                        result = lookup => result,
                        _ = session.read_body_or_idle(true) => return Err(Error::new_str("upgrade cancelled"))
                    }
                } else { lookup.await };
                let result = result.map_err(|_| Error::new_str("header timeout"))?.map_err(|_| Error::new_str("retired service"))?;
                extra = Some(result.as_ref().cloned().flatten().ok_or_else(||Error::new_str("service values unavailable"))?);
            }
        }
        if upgrading {upgrade::set(session,Stage::AwaitingResponse);}
        if session.req_header().headers.get("expect").is_some_and(|s|s.as_bytes().eq_ignore_ascii_case(b"100-continue")) {
            session.write_response_header(Box::new(ResponseHeader::build(100,None)?),false).await?;
            session.req_header_mut().remove_header("expect");
        }
        let headers = session.req_header_mut();
        headers.set_raw_path(uri.as_bytes())?;
        headers.insert_header("host", if route.preserve { &host } else { &target.host }.as_str())?;
        headers.insert_header("x-forwarded-for", client.to_string())?;
        headers.insert_header("x-forwarded-proto", if target.tls {"https"} else {"http"})?;
        headers.insert_header("x-forwarded-ssl", if target.tls {"on"} else {"off"})?;
        let port = authority.and_then(|a| a.port_u16()).unwrap_or(if target.tls {443} else {80});
        headers.insert_header("x-forwarded-port", port.to_string())?;
        if !cookie.is_empty() {headers.insert_header("cookie",cookie.as_str())?;}
        if let Some(extra) = extra {
        ctx.private = !extra.headers.is_empty() || !extra.cookies.is_empty();
        if !extra.cookies.is_empty() {headers.insert_header("cookie",merge(&cookie,&extra.cookies))?;}
        for (name, value) in &extra.headers {
            let name = http::HeaderName::from_bytes(name.as_bytes()).map_err(|_| Error::new_str("invalid header name"))?;
            headers.insert_header(name, value.as_str())?;
        }
        }
        ctx.route = Some((route, index));
        Ok(false)
    }

    /// Resolve the selected target without blocking runtime workers, trying the address after the one that failed.
    async fn upstream_peer(&self, _: &mut Session, ctx: &mut Context) -> Result<Box<HttpPeer>> {
        let (route, index) = ctx.route.as_ref().ok_or_else(|| Error::new_str("missing route"))?;
        let target = &route.targets[*index];
        let addresses = target.addresses().await?;
        let addr = addresses[0];
        ctx.address = Some(addr);
        ctx.untried = ctx.failures + 1 < addresses.len();
        ctx.connect_failed = false;
        let mut peer = HttpPeer::new(addr, target.secure, target.name.clone());
        peer.options.connection_timeout = Some(Duration::from_secs(10));
        Ok(Box::new(peer))
    }

    /// Apply cache and framing policy to upstream responses.
    async fn response_filter(&self, session: &mut Session, response: &mut ResponseHeader, ctx: &mut Context) -> Result<()> {
        if session.is_upgrade_req() {
            if response.status == 101 {upgrade::set(session,Stage::Open);}
            else if !response.status.is_informational() {session.set_keepalive(None);}
        }
        if ctx.private { response.insert_header("cache-control", "no-store")?; }
        if let Some(frame) = ctx.route.as_ref().and_then(|(route, _)| route.frame.as_ref()) {
            response.remove_header("x-frame-options");
            let mut policies = Vec::new();
            for header in response.headers.get_all("content-security-policy") {
                let text = header.to_str().map_err(|_| Error::new_str("invalid security policy"))?;
                for policy in text.split(',') {
                    let filtered = policy.split(';').map(str::trim).filter(|d| !d.is_empty() && !d.split_whitespace().next().is_some_and(|s| s.eq_ignore_ascii_case("frame-ancestors"))).collect::<Vec<_>>().join("; ");
                    if !filtered.is_empty() { policies.push(filtered); }
                }
            }
            policies.push(format!("frame-ancestors {frame}:*"));
            response.insert_header("content-security-policy", policies.join(", "))?;
        }
        Ok(())
    }

    /// Mark a failure before any upstream exchange, retried on the next address the name of the target resolves to.
    fn fail_to_connect(&self, _: &mut Session, _: &HttpPeer, ctx: &mut Context, mut error: Box<Error>) -> Box<Error> {
        ctx.connect_failed = true;
        ctx.failures += 1;
        if let (Some((route, index)), Some(address)) = (&ctx.route, ctx.address) {
            route.targets[*index].failed(address, ctx.untried);
        }
        if ctx.untried {
            error.set_retry(true);
        }
        error
    }

    /// Report unavailable upstreams only before response headers are committed.
    async fn fail_to_proxy(&self, session: &mut Session, _: &Error, ctx: &mut Context) -> FailToProxy {
        let mut reusable = false;
        if session.response_written().is_none_or(|r| r.status == 100) {
            let body = "503 Service Unavailable";
            if !session.is_upgrade_req() && let Ok(Ok(())) = tokio::time::timeout(Duration::from_secs(1), session.drain_request_body()).await {
                let sent: Result<()> = async {
                    let mut response = ResponseHeader::build(503,None)?;
                    response.insert_header("content-length",body.len().to_string())?;
                    session.write_response_header(Box::new(response),false).await?;
                    session.write_response_body(Some(body.into()),true).await
                }.await;
                reusable = sent.is_ok();
                if reusable && ctx.connect_failed && session.get_keepalive().is_some() && session.is_body_done() {
                    upgrade::set(session,Stage::Reusable);
                }
            } else {
                let _ = session.respond_error_with_body(503, body.into()).await;
            }
        }
        FailToProxy { error_code: 503, can_reuse_downstream: reusable }
    }
}

//! In-process TLS listener and reverse proxy.
mod routes;
mod upgrade;

use std::{collections::HashMap, net::SocketAddr, os::fd::AsRawFd, sync::{Arc, RwLock}, time::Duration};
use napi::{bindgen_prelude::{spawn, PromiseRaw}, Env, Error, Result};
use napi_derive::napi;
use pingora::{apps::ServerApp, listeners::tls::Acceptor, protocols::{GetSocketDigest, SocketDigest, http::v2::server::default_h2_options, l4::stream::Stream}, proxy::{HttpProxy, http_proxy}};
use routes::{Route, Router, Table, Values};
use rustls::{ServerConfig, pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject}};
use serde::Deserialize;
use tokio::{io::{AsyncReadExt,AsyncWriteExt}, net::{TcpListener,TcpStream}, sync::watch, task::{JoinHandle, JoinSet}, time::timeout};

#[derive(Deserialize)]
struct Relay {
    hosts: Vec<String>,
    host: String,
    port: u16,
    access: String,
}

#[derive(Deserialize)]
struct Settings {
    certificates: indexmap::IndexMap<String, (String, String)>,
    routes: HashMap<String, Vec<Arc<Route>>>,
    passthrough: Vec<Relay>,
    version: u8,
}

struct Config {
    certificates: Vec<(String, Acceptor)>,
    routes: HashMap<String, Vec<Arc<Route>>>,
    passthrough: Vec<Relay>,
    values: HashMap<String,Values>,
}

/// Prepare every identity before publishing the replacement table.
fn prepare(json: String) -> Result<Arc<Config>> {
    let settings: Settings = serde_json::from_str(&json).map_err(|e| Error::from_reason(e.to_string()))?;
    if settings.routes.values().flatten().any(|r| r.empty()) || !matches!(settings.version,1|2) {
        return Err(Error::from_reason("Invalid routing configuration"))
    }
    let mut certificates = Vec::new();
    for (domain,(cert,key)) in settings.certificates {
        let chain = CertificateDer::pem_slice_iter(cert.as_bytes()).collect::<std::result::Result<Vec<_>,_>>().map_err(|_| Error::from_reason("Invalid certificate"))?;
        let key = PrivateKeyDer::from_pem_slice(key.as_bytes()).map_err(|_| Error::from_reason("Invalid private key"))?;
        let mut tls = ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions().map_err(|e| Error::from_reason(e.to_string()))?
            .with_no_client_auth().with_single_cert(chain,key).map_err(|e| Error::from_reason(e.to_string()))?;
        if settings.version == 2 { tls.alpn_protocols.push(b"h2".to_vec()); }
        tls.alpn_protocols.push(b"http/1.1".to_vec());
        certificates.push((domain, Acceptor::from_server_config(Arc::new(tls))));
    }
    let values = settings.routes.values().flatten().filter_map(|route|route.reader.clone()).map(|key|(key,watch::channel(None).0)).collect();
    Ok(Arc::new(Config { certificates, routes: settings.routes, passthrough: settings.passthrough, values }))
}

/// Read the TLS server name while keeping all consumed bytes for the selected endpoint.
async fn hello(socket: &mut TcpStream) -> Option<(Option<String>,Vec<u8>)> {
    let mut parser = rustls::server::Acceptor::default();
    let mut bytes = Vec::new();
    let mut chunk = [0;4096];
    while bytes.len() < 65536 {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {return None}
        bytes.extend_from_slice(&chunk[..n]);
        let mut input = &chunk[..n];
        while !input.is_empty() {
            if parser.read_tls(&mut input).ok()? == 0 {return None}
            if let Some(accepted) = parser.accept().ok()? {
                return Some((accepted.client_hello().server_name().map(str::to_ascii_lowercase),bytes))
            }
        }
    }
    None
}

/// Forward opaque TLS or negotiate a local HTTP connection using the accepted peer.
async fn serve(mut socket: TcpStream, peer: SocketAddr, table: Table, proxy: Arc<HttpProxy<Router>>, shutdown: watch::Receiver<bool>) -> Option<()> {
    let limit = Duration::from_secs(10);
    socket.set_nodelay(true).ok()?;
    let config = table.read().ok()?.clone();
    let digest = SocketDigest::from_raw_fd(socket.as_raw_fd());
    digest.peer_addr.set(Some(peer.into())).ok()?;
    if config.certificates.is_empty() {
        drop(config);
        let mut stream = Stream::from(socket);
        stream.set_socket_digest(digest);
        return handle(Box::new(stream), proxy, shutdown).await
    }
    let (name, bytes) = timeout(limit,hello(&mut socket)).await.ok()??;
    let local = peer.ip().is_loopback();
    let identity = if let Some(host) = name {
        if let Some(rule) = config.passthrough.iter().find(|r| r.hosts.iter().any(|pattern| pattern==&host || pattern.strip_prefix("*.").is_some_and(|suffix|host.ends_with(&format!(".{suffix}"))))) {
            if !local && rule.access!="network" { return None }
            let mut upstream = timeout(limit,TcpStream::connect((rule.host.as_str(),rule.port))).await.ok()?.ok()?;
            upstream.write_all(&bytes).await.ok()?;
            drop(config);
            tokio::io::copy_bidirectional(&mut socket,&mut upstream).await.ok()?;
            return Some(())
        }
        if !local && config.routes.get(&host).is_some_and(|routes| !routes.iter().any(|r|r.network)) {return None}
        let domain = format!(".{host}");
        &config.certificates.iter().find(|(suffix,_)|domain.ends_with(suffix))?.1
    } else { &config.certificates.first()?.1 };
    let mut stream = Stream::from(socket);
    stream.set_socket_digest(digest);
    stream.rewind(&bytes);
    let tls = timeout(limit,identity.tls_handshake(stream)).await.ok()?.ok()?;
    drop(config);
    handle(Box::new(tls), proxy, shutdown).await
}

/// Serve multiplexed requests or successive keep-alive exchanges on one transport.
async fn handle(mut connection: pingora::protocols::Stream, proxy: Arc<HttpProxy<Router>>, shutdown: watch::Receiver<bool>) -> Option<()> {
    if matches!(connection.selected_alpn_proto(),Some(pingora::protocols::ALPN::H2)) {
        proxy.process_new(connection,&shutdown).await;
        return Some(())
    }
    loop {
        let (transport, recovered) = upgrade::wrap(connection);
        proxy.process_new(transport,&shutdown).await;
        connection = recovered.await.ok()?;
    }
}

/// Run each accepted client independently and drop all sockets when the listener stops.
async fn listen(listener: std::net::TcpListener, table: Table, mut shutdown: watch::Receiver<bool>) {
    let Ok(listener) = TcpListener::from_std(listener) else {return};
    let mut proxy = http_proxy(&Arc::default(), Router(table.clone()));
    let mut h2 = default_h2_options();
    h2.initial_window_size(1048576).initial_connection_window_size(1048576).max_concurrent_streams(128);
    proxy.h2_options = Some(h2);
    let proxy = Arc::new(proxy);
    let mut tasks = JoinSet::new();
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            _ = tasks.join_next(), if !tasks.is_empty() => {},
            result = listener.accept() => match result {
                Ok((socket,peer)) => {tasks.spawn(serve(socket,peer,table.clone(),proxy.clone(),shutdown.clone()));}
                Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
            }
        }
    }
    tasks.shutdown().await;
}

/// A listener with an atomically replaceable routing table.
#[napi]
pub struct Engine {
    table: Table,
    task: Option<JoinHandle<()>>,
    stop: Arc<watch::Sender<bool>>,
}

#[napi]
impl Engine {
    /// Create a server from serialized routes and a dynamic header reader.
    #[napi(constructor)]
    pub fn new(env: Env, json: String) -> Result<Self> {
        let table = Arc::new(RwLock::new(prepare(json)?));
        let (stop,_) = watch::channel(false);
        let stop = Arc::new(stop);
        env.add_env_cleanup_hook(Arc::downgrade(&stop), |weak| { if let Some(sender) = weak.upgrade() {sender.send_replace(true);} })?;
        Ok(Self {table,task:None,stop})
    }

    /// Swap a validated configuration without closing active clients: a service kept by the new configuration keeps
    /// its values channel, emptied so that its requests wait for the values published next; a removed service is retired.
    #[napi]
    pub fn reload(&self, json:String) -> Result<()> {
        let mut next = prepare(json)?;
        let mut current = self.table.write().map_err(|_| Error::from_reason("Routing table unavailable"))?;
        for (service, values) in Arc::get_mut(&mut next).ok_or_else(|| Error::from_reason("Routing table shared"))?.values.iter_mut() {
            if let Some(kept) = current.values.get(service) {
                kept.send_replace(None);
                *values = kept.clone();
            }
        }
        for (service, values) in &current.values {
            if !next.values.contains_key(service) {values.send_replace(Some(None));}
        }
        *current = next;
        Ok(())
    }

    /// Remove session-dependent values before new snapshots are published.
    #[napi]
    pub fn invalidate(&self) -> Result<()> {
        let config = self.table.read().map_err(|_| Error::from_reason("Routing table unavailable"))?;
        for values in config.values.values() {values.send_replace(None);}
        Ok(())
    }

    /// Publish service values, or report a failed read to waiting requests.
    #[napi]
    pub fn publish(&self, service: String, json: Option<String>) -> Result<()> {
        let config = self.table.read().map_err(|_| Error::from_reason("Routing table unavailable"))?;
        if let Some(values) = config.values.get(&service) {
            let snapshot = json.map(|s|serde_json::from_str(&s)).transpose().map_err(|_|Error::from_reason("Invalid service values"))?;
            values.send_replace(Some(snapshot));
        }
        Ok(())
    }

    /// Bind a TCP port and return the port selected by the operating system.
    #[napi]
    pub fn listen(&mut self, port: u16) -> Result<u16> {
        if self.task.is_some() {return Err(Error::from_reason("Already listening"))}
        let socket = socket2::Socket::new(socket2::Domain::IPV4,socket2::Type::STREAM,None)?;
        socket.set_reuse_address(true)?;
        socket.set_nonblocking(true)?;
        socket.bind(&SocketAddr::from(([0,0,0,0],port)).into()).map_err(|e| if e.kind()==std::io::ErrorKind::AddrInUse { Error::from_reason("EADDRINUSE: load balancer port in use") } else {e.into()})?;
        socket.listen(511)?;
        let listener: std::net::TcpListener = socket.into();
        let port = listener.local_addr()?.port();
        self.stop.send_replace(false);
        self.task = Some(spawn(listen(listener, self.table.clone(), self.stop.subscribe())));
        Ok(port)
    }

    /// Release the port and wait for accepted connections to stop.
    #[napi]
    pub fn close<'a>(&mut self, env: &'a Env) -> Result<PromiseRaw<'a, ()>> {
        self.stop.send_replace(true);
        let task = self.task.take();
        env.spawn_future(async move {
            if let Some(task) = task { task.await.map_err(|e| Error::from_reason(e.to_string()))?; }
            Ok(())
        })
    }
}

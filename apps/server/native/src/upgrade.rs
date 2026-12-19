//! Bound early WebSocket data while service values are being resolved.
use async_trait::async_trait;
use pingora::protocols::{GetProxyDigest, GetSocketDigest, GetTimingDigest, Peek, Shutdown, SocketDigest, Ssl, Stream, TimingDigest, UniqueID, raw_connect::ProxyDigest};
use pingora::proxy::Session;
use std::{io, pin::Pin, sync::{Arc,atomic::{AtomicU8,Ordering}},task::{Context,Poll}};
use tokio::sync::oneshot;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};

const MAX_EARLY: usize = 64 * 1024;

#[derive(Debug)]
pub struct Transport {
    inner: Option<Stream>,
    recycle: Option<oneshot::Sender<Stream>>,
    early: Vec<u8>,
    offset: usize,
    stage: AtomicU8,
}

#[derive(Clone, Copy)]
pub enum Stage { Open, ReadingValues, AwaitingResponse, Reusable }

/// Wrap an HTTP/1 stream before its first request.
pub fn wrap(inner: Stream) -> (Stream, oneshot::Receiver<Stream>) {
    let (tx,rx) = oneshot::channel();
    (Box::new(Transport { inner: Some(inner), recycle:Some(tx), early: Vec::new(), offset:0, stage:AtomicU8::new(Stage::Open as u8) }),rx)
}

/// Control idle reads for an upgrade on the current session.
pub fn set(session:&Session, stage:Stage) {
    if let Some(io) = session.stream().and_then(|s|s.as_any().downcast_ref::<Transport>()) {
        io.stage.store(stage as u8,Ordering::Release);
    }
}

impl AsyncRead for Transport {
    /// Hold early frames until the upstream accepts the upgrade.
    fn poll_read(self:Pin<&mut Self>, cx:&mut Context<'_>, output:&mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        let stage = this.stage.load(Ordering::Acquire);
        if stage == Stage::Open as u8 {
            if this.offset < this.early.len() {
                let n = output.remaining().min(this.early.len()-this.offset);
                output.put_slice(&this.early[this.offset..this.offset+n]);
                this.offset+=n;
                if this.offset == this.early.len() {this.early=Vec::new();this.offset=0;}
                return Poll::Ready(Ok(()))
            }
            return Pin::new(this.inner.as_mut().unwrap()).poll_read(cx,output)
        }
        let mut buffer=[0;8192];
        loop {
            if stage==Stage::AwaitingResponse as u8 && !this.early.is_empty() {return Poll::Pending}
            let mut chunk=ReadBuf::new(&mut buffer);
            std::task::ready!(Pin::new(this.inner.as_mut().unwrap()).poll_read(cx,&mut chunk))?;
            if chunk.filled().is_empty() {return Poll::Ready(Ok(()))}
            if this.early.len()+chunk.filled().len()>MAX_EARLY {return Poll::Ready(Err(io::ErrorKind::InvalidData.into()))}
            this.early.extend_from_slice(chunk.filled());
        }
    }
}

impl AsyncWrite for Transport {
    /// Forward response bytes to the underlying stream.
    fn poll_write(mut self:Pin<&mut Self>,cx:&mut Context<'_>,data:&[u8])->Poll<io::Result<usize>> { Pin::new(self.inner.as_mut().unwrap()).poll_write(cx,data) }
    /// Flush pending response bytes.
    fn poll_flush(mut self:Pin<&mut Self>,cx:&mut Context<'_>)->Poll<io::Result<()>> { Pin::new(self.inner.as_mut().unwrap()).poll_flush(cx) }
    /// Finish writing to the client.
    fn poll_shutdown(mut self:Pin<&mut Self>,cx:&mut Context<'_>)->Poll<io::Result<()>> { Pin::new(self.inner.as_mut().unwrap()).poll_shutdown(cx) }
}
#[async_trait]
impl Shutdown for Transport {
    /// Close the underlying transport.
    async fn shutdown(&mut self) { Shutdown::shutdown(self.inner.as_deref_mut().unwrap()).await }
}
impl UniqueID for Transport {
    /// Return the identifier of the underlying connection.
    fn id(&self)->i32 { self.inner.as_ref().unwrap().id() }
}
impl Ssl for Transport {
    /// Return TLS metadata for encrypted connections.
    fn get_ssl_digest(&self)->Option<Arc<pingora::protocols::tls::SslDigest>> { self.inner.as_ref().unwrap().get_ssl_digest() }
}
impl Peek for Transport {}
impl GetSocketDigest for Transport {
    /// Preserve the original client address.
    fn get_socket_digest(&self)->Option<Arc<SocketDigest>> {self.inner.as_ref().unwrap().get_socket_digest()}
}
impl GetTimingDigest for Transport {
    /// Return connection timings.
    fn get_timing_digest(&self)->Vec<Option<TimingDigest>> {self.inner.as_ref().unwrap().get_timing_digest()}
}
impl GetProxyDigest for Transport {
    /// Return transport proxy metadata.
    fn get_proxy_digest(&self)->Option<Arc<ProxyDigest>> {self.inner.as_ref().unwrap().get_proxy_digest()}
}

impl Drop for Transport {
    /// Return a fully drained client stream after an upstream connection failure.
    fn drop(&mut self) {
        if self.stage.load(Ordering::Acquire) == Stage::Reusable as u8
            && let (Some(tx),Some(stream)) = (self.recycle.take(),self.inner.take()) {
            let _ = tx.send(stream);
        }
    }
}

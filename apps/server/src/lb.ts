import { readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import http2, { type IncomingHttpHeaders, type ServerHttp2Stream } from 'node:http2'
import net from 'node:net'
import tls from 'node:tls'
import { certificateDomainOf, logger } from '@appsys-sas/devtool-shared'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import type { RuntimeConfig } from '@appsys-sas/devtool-shared'
import { allows, matchesHost } from './access.js'
import type { ServiceHeadersReader } from './service-headers.js'
import { DevtoolDns } from './dns.js'
import { DevtoolProxy, requestHost } from './proxy.js'
import { readServerName } from './sni.js'
import type { LoadBalancerContext } from './types.js'
import { closeAtOnce, startListening, trackConnections } from './utils.js'

/** The load balancer listens on every interface, who reaches each host being decided per host. */
const LB_LISTEN_ADDRESS = '0.0.0.0'
const MAX_CLIENT_HELLO_BYTES = 64 * 1024
const CLIENT_HELLO_TIMEOUT_MS = 10_000
const HTTP2_MAX_CONCURRENT_STREAMS = 128
const HTTP2_RECEIVE_WINDOW = 1024 * 1024

/**
 * Chooses the protocol of a TLS connection among those its client offers: HTTP/2, else HTTP/1.1.
 * @param info What the client offers.
 * @param info.protocols The protocols it offers.
 * @returns The protocol chosen, undefined when it offers neither.
 */
function chooseProtocol ({ protocols }: { protocols: string[] }): string | undefined {
  return ['h2', 'http/1.1'].find(protocol => protocols.includes(protocol))
}

export class DevtoolLB {
  /** The configuration applied last, whose routes, certificates, ports and DNS the load balancer serves. */
  private _config: RuntimeConfig

  private readonly proxy: DevtoolProxy

  private certificates: Record<string, tls.SecureContext>

  /** The certificate given to clients naming no server: the first one declared, null without any. */
  private defaultCertificate: { cert: string, key: string } | null

  /** The listening server: the TLS front reading the server names, or the plain HTTP server. */
  private server: net.Server | null

  /**
   * The TLS server the front hands its connections to, listening on no port of its own: it serves HTTP/2 itself and
   * hands the connections choosing HTTP/1.1 to an HTTP server listening on no port either.
   */
  private secureServer: http2.Http2SecureServer | null

  private isSecure: boolean

  /** The local DNS, started and reloaded with the load balancer. */
  private readonly dns = new DevtoolDns()

  /** The changes of the listening servers, run one after the other. */
  private _transitions: Promise<void> = Promise.resolve()

  /** Whether the load balancer was asked to listen, so that recreating its servers listens again. */
  private _listens = false

  /**
   * @param config The configuration first applied.
   */
  private constructor (config: RuntimeConfig) {
    this._config = config
    this.proxy = new DevtoolProxy()
    this.certificates = {}
    this.defaultCertificate = null
    this.server = null
    this.secureServer = null
    this.isSecure = false
  }

  /**
   * Creates the load balancer from the current configuration, without listening yet.
   * @param serverContext Holds the current configuration.
   * @returns The load balancer.
   */
  static async create (serverContext: LoadBalancerContext): Promise<DevtoolLB> {
    const instance = new DevtoolLB(serverContext.config)
    await instance.reload(serverContext.config, serverContext.serviceHeaders)
    instance.createServer()
    return instance
  }

  /**
   * Takes a new configuration: routes, certificates and the configuration the next changes of the listening servers
   * use, at once, in the order the reloads are called, then, once listening, the local DNS. Every certificate is read
   * before anything changes, so that a certificate that cannot be read leaves all of them as they were.
   * @param config The configuration.
   * @param serviceHeaders Reads the headers and cookies the services add to the requests they forward, by service key.
   * @returns True when the listening server must be recreated, its port or its security having changed.
   */
  async reload (config: RuntimeConfig, serviceHeaders: Record<string, ServiceHeadersReader>): Promise<boolean> {
    const nextSecure = Object.keys(config.loadBalancers).length > 0
    const currentPort = this.getListeningPort()
    const shouldRecreate = this.server !== null && (this.isSecure !== nextSecure || currentPort !== config.adt.ports.loadBalancer)

    const certificates: Record<string, tls.SecureContext> = {}
    let defaultCertificate: { cert: string, key: string } | null = null
    for (const [serverName, options] of Object.entries(config.loadBalancers)) {
      const cert = this.resolveCertificateInput(options.crt)
      const key = this.resolveCertificateInput(options.key)

      certificates[serverName] = tls.createSecureContext({ cert, key })
      defaultCertificate ??= { cert, key }
    }

    this.proxy.reload(config, serviceHeaders)
    this._config = config
    this.certificates = certificates
    this.defaultCertificate = defaultCertificate
    if (defaultCertificate) {
      this.secureServer?.setSecureContext(defaultCertificate)
    }
    if (this.server?.listening) {
      await this.dns.apply(config.dns)
    }

    return shouldRecreate
  }

  /**
   * Creates the servers again for the port and security of the configuration applied last, once the changes asked
   * before are done, the connections still open on the former servers ended, and listens again when it was asked
   * to listen, even when an earlier attempt failed. Servers already listening on that port with that security are
   * left as they are.
   * @returns Resolves once done, rejects when the servers cannot listen on that port.
   */
  async recreate (): Promise<void> {
    await this.inTurn(async () => {
      if (!this.server) {
        return
      }
      const port = this._config.adt.ports.loadBalancer
      if (this.server.listening && this.isSecure === (this.defaultCertificate !== null) && this.getListeningPort() === port) {
        return
      }
      if (this.server.listening) {
        await closeAtOnce(this.server)
      }
      this.secureServer?.close()
      this.secureServer = null
      this.createServer()
      if (this._listens) {
        await this.listenNow(port)
      }
    })
  }

  /**
   * Starts listening on every interface, on the port of the configuration applied last once the changes asked before
   * are done, then starts the local DNS.
   * @returns Resolves once listening, rejects when the port cannot be used.
   */
  async listen (): Promise<void> {
    this._listens = true
    await this.inTurn(async () => this.listenNow(this._config.adt.ports.loadBalancer))
  }

  /**
   * Runs a change of the listening servers once the changes asked before it are done.
   * @param change The change.
   * @returns Resolves, or rejects, as the change does.
   */
  private async inTurn (change: () => Promise<void>): Promise<void> {
    const run = this._transitions.then(change)
    this._transitions = run.catch(() => undefined)
    await run
  }

  /**
   * Starts listening on every interface, then starts the local DNS, unless the server listens already.
   * @param port The port of the load balancer.
   */
  private async listenNow (port: number): Promise<void> {
    if (!this.server || this.server.listening) {
      return
    }

    await startListening(this.server, port, LB_LISTEN_ADDRESS)

    logger.info('LoadBalancer', this.isSecure ? 'HTTPS' : 'HTTP', `Started on port ${port}`)
    await this.dns.apply(this._config.dns)
  }

  private getListeningPort (): number | null {
    if (!this.server) {
      return null
    }

    const address = this.server.address()
    if (!address || typeof address === 'string') {
      return null
    }

    return address.port
  }

  /**
   * Creates the servers of the load balancer: with certificates, the TLS front reading the server name of each
   * connection and the TLS server it hands them to, with the certificate current; without, a plain HTTP server.
   */
  private createServer (): void {
    this.isSecure = this.defaultCertificate !== null
    const httpServer = http.createServer((req, res) => this.onRequest(req, res))
    httpServer.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => this.onUpgrade(req, socket, head))
    if (!this.defaultCertificate) {
      if (this._config.passthrough.length) {
        logger.warn('LoadBalancer', 'Passthrough', 'Ignored without certificates: it needs TLS')
      }
      this.server = trackConnections(httpServer)
      return
    }

    const secureServer = http2.createSecureServer({
      ...this.defaultCertificate,
      ALPNCallback: chooseProtocol,
      SNICallback: this.sniCallback.bind(this),
      settings: { maxConcurrentStreams: HTTP2_MAX_CONCURRENT_STREAMS, initialWindowSize: HTTP2_RECEIVE_WINDOW }
    })
    secureServer.on('session', session => session.setLocalWindowSize(HTTP2_RECEIVE_WINDOW))
    secureServer.on('stream', (stream: ServerHttp2Stream, headers: IncomingHttpHeaders, flags: number) => this.onStream(stream, headers, flags))
    secureServer.on('unknownProtocol', (socket: tls.TLSSocket) => httpServer.emit('connection', socket))
    this.secureServer = secureServer
    this.server = trackConnections(net.createServer(this.onConnection.bind(this)))
  }

  /**
   * Reads the ClientHello of a TLS connection, then dispatches the connection by its server name.
   * @param socket The connection of the client.
   */
  private onConnection (socket: Socket): void {
    let received: Buffer = Buffer.alloc(0)
    const onReadable = (): void => {
      let chunk: Buffer | null
      while ((chunk = socket.read() as Buffer | null) !== null) {
        received = received.length ? Buffer.concat([received, chunk]) : chunk
      }
      const serverName = received.length > MAX_CLIENT_HELLO_BYTES ? null : readServerName(received)
      if (serverName === undefined) {
        return
      }

      socket.off('readable', onReadable)
      socket.setTimeout(0)
      this.dispatch(socket, received, serverName)
    }

    socket.on('readable', onReadable)
    socket.on('error', () => socket.destroy())
    socket.setTimeout(CLIENT_HELLO_TIMEOUT_MS, () => socket.destroy())
  }

  /**
   * Forwards a TLS connection untouched to the target of its passthrough host, closes it when the client
   * may not reach its host, or hands it, the bytes read given back, to the TLS server behind the front.
   * @param socket The connection of the client, no longer read.
   * @param received The bytes already read from it.
   * @param serverName The server name of its ClientHello, null when it named none.
   */
  private dispatch (socket: Socket, received: Buffer, serverName: string | null): void {
    const passthrough = serverName ? this._config.passthrough.find(rule => rule.hosts.some(pattern => matchesHost(pattern, serverName))) : undefined
    if (passthrough) {
      if (!allows(passthrough.access, socket.remoteAddress)) {
        logger.warn('LoadBalancer', serverName ?? '-', `Passthrough refused for ${socket.remoteAddress}`)
        socket.destroy()
        return
      }

      this.relay(socket, received, passthrough.port, passthrough.host)
      return
    }

    const access = serverName ? this.proxy.accessOf(serverName) : null
    if (access && !allows(access, socket.remoteAddress)) {
      logger.warn('LoadBalancer', serverName ?? '-', `Refused for ${socket.remoteAddress}`)
      socket.destroy()
      return
    }

    if (!this.secureServer) {
      socket.destroy()
      return
    }
    socket.unshift(received)
    this.secureServer.emit('connection', socket)
  }

  /**
   * Relays a connection to another server, the bytes already read first.
   * @param socket The connection of the client, no longer read.
   * @param received The bytes already read from it.
   * @param port The port of the server.
   * @param host The address of the server.
   */
  private relay (socket: Socket, received: Buffer, port: number, host: string): void {
    const upstream = net.connect(port, host, () => {
      upstream.write(received)
      socket.pipe(upstream).pipe(socket)
      socket.resume()
    })
    upstream.on('error', () => socket.destroy())
    socket.on('close', () => upstream.destroy())
  }

  /**
   * Reads a certificate or a key given as a file, at once, so that a reload takes its configuration without
   * another reload interleaving.
   * @param input The path of the file, or the content itself.
   * @returns The content of the file, else the input as given.
   */
  private resolveCertificateInput (input: string): string {
    try {
      return statSync(input).isFile() ? readFileSync(input, 'utf-8') : input
    } catch {
      return input
    }
  }

  /**
   * Proxies an HTTP/1.1 request to the server of its host, or answers 404 when no server serves it.
   * @param req The request.
   * @param res Its response.
   */
  private onRequest (req: IncomingMessage, res: ServerResponse): void {
    if (this.proxy.proxyRequest(req, res)) {
      return
    }

    logger.warn('LoadBalancer', requestHost(req.headers), 'No proxy found')
    res.writeHead(404)
    res.end('404 Not Found')
  }

  /**
   * Proxies an HTTP/2 request to the server of its host, or answers 404 when no server serves it; an error of its
   * stream, such as its client resetting it, ends it alone.
   * @param stream The stream of the request.
   * @param headers Its headers.
   * @param flags The flags of its headers.
   */
  private onStream (stream: ServerHttp2Stream, headers: IncomingHttpHeaders, flags: number): void {
    stream.on('error', () => undefined)
    if (this.proxy.proxyStream(stream, headers, flags)) {
      return
    }

    logger.warn('LoadBalancer', requestHost(headers), 'No proxy found')
    stream.respond({ ':status': 404 })
    stream.end('404 Not Found')
  }

  /**
   * Proxies a WebSocket upgrade to the server of its host, or closes the connection when no server
   * serves it.
   * @param req The upgrade request.
   * @param socket The connection of the client.
   * @param head The first bytes of the upgraded stream.
   */
  private onUpgrade (req: IncomingMessage, socket: Socket, head: Buffer): void {
    if (this.proxy.proxyUpgrade(req, socket, head)) {
      return
    }

    logger.warn('LoadBalancer', requestHost(req.headers), 'No proxy found')
    socket.destroy()
  }

  /**
   * Gives the certificate serving the host a TLS client asks for.
   * @param serverName The host the client asks for.
   * @param callback Receives the certificate, or an error when none serves the host.
   * @returns The certificate when no callback is given.
   */
  private sniCallback (serverName: string, callback?: (error: Error | null, context?: tls.SecureContext) => void): tls.SecureContext | void {
    const name = serverName.split(':')[0] ?? ''
    const host = `.${name}`
    const domain = certificateDomainOf(name, Object.keys(this.certificates))
    const context = domain === null ? undefined : this.certificates[domain]

    if (!context) {
      logger.error('LoadBalancer', serverName, `SSL certificate not found for host ${host}`)
      if (callback) {
        callback(new Error(`SSL certificate not found for host ${host}`))
      }
      return undefined
    }

    if (callback) {
      callback(null, context)
      return undefined
    }

    return context
  }
}

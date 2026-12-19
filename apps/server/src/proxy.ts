import http from 'node:http'
import http2, { type ServerHttp2Stream } from 'node:http2'
import https from 'node:https'
import { PassThrough, type Readable, type Writable } from 'node:stream'
import { logger } from '@appsys-sas/devtool-shared'
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Pool, type Dispatcher } from 'undici'
import type { DirectoryLoadBalancerRule, HostAccess, ProjectDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { allows } from './access.js'
import { serviceKey } from './configure.js'
import { IDENTITY_PATH } from './instance-registry.js'
import { exposesServiceHeaders, type ServiceHeaders, type ServiceHeadersReader } from './service-headers.js'

const POOL_OPTIONS = { headersTimeout: 0, bodyTimeout: 0 }

/** The most bytes a client may send on a WebSocket upgrade while the values its service adds are read. */
const MAX_EARLY_UPGRADE_BYTES = 64 * 1024

/** What a server adding no header nor cookie adds. */
const NO_HEADERS: ServiceHeaders = { headers: {}, cookies: {} }

/** A target of a server, read once when the configuration is applied. */
interface Target {
  logScope: string
  /** Whether the requests reach it as HTTPS requests. */
  tls: boolean
  address: URL
  pool: Pool
  basePath: string
  /** Whether it is reached unencrypted on another machine, never sent what its server adds. */
  exposed: boolean
}

/**
 * Drains a removed origin without delaying a configuration change.
 * @param pool The connections to retire.
 */
function retire (pool: Pool): void {
  pool.close().catch((error: unknown) => {
    logger.warn('Proxy', 'Pool', error instanceof Error ? error.message : String(error))
  })
}

/**
 * Gives what a server adds to a request sent to one of its targets, nothing for a target reached unencrypted on
 * another machine.
 * @param target The target.
 * @param added The headers and cookies the server adds.
 * @returns The headers and cookies sent to the target.
 */
function addedFor (target: Target, added: ServiceHeaders): ServiceHeaders {
  return target.exposed ? NO_HEADERS : added
}

/**
 * Gives the worktree serving a shared host of a service of the sections themselves.
 * @param service The service of the sections themselves.
 * @param host The host, lower case.
 * @returns The name of the worktree, undefined when the service serves it itself.
 */
function servingWorktree (service: DirectoryLoadBalancerRule | undefined, host: string): string | undefined {
  return service && Object.hasOwn(service.servedBy, host) ? service.servedBy[host] : undefined
}

/**
 * Gives the hosts the load balancer routes to a service, lower case: a host the sections themselves and a copy in a
 * worktree both serve goes to the service of the sections themselves, unless the worktree serves that host.
 * @param config The configuration.
 * @param project The section of the service, or its copy in a worktree.
 * @param directorySlug The directory of the service.
 * @param serviceSlug The slug of the service.
 * @param service The service.
 * @returns The hosts.
 */
function routedHosts (config: RuntimeConfig, project: ProjectDefinition, directorySlug: string, serviceSlug: string, service: DirectoryLoadBalancerRule): string[] {
  const lower = (hosts: string[]): string[] => hosts.map(host => host.toLowerCase())
  if (project.worktree) {
    const name = project.worktree.name
    const base = config.projects[project.worktree.base]?.directories[directorySlug]?.loadBalancer[serviceSlug] as DirectoryLoadBalancerRule | undefined
    const shared = new Set(lower(service.sharedHosts).filter(host => servingWorktree(base, host) !== name))
    return lower(service.hosts).filter(host => !shared.has(host))
  }
  return lower(service.hosts).filter(host => {
    const name = servingWorktree(service, host)
    const copy = name === undefined ? undefined : Object.values(config.projects).find(candidate => candidate.worktree?.base === project.slug && candidate.worktree.name === name)
    return !lower(copy?.directories[directorySlug]?.loadBalancer[serviceSlug]?.sharedHosts ?? []).includes(host)
  })
}

/**
 * Headers describing a single connection, or handled by the load balancer itself as the expectation of a body, never
 * forwarded from one connection to another.
 */
const CONNECTION_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'http2-settings', 'host', 'expect'])

/** A request the load balancer received, over HTTP/1.1 or HTTP/2, and the way to answer it. */
interface Exchange {
  /** The headers of the request, with the pseudo-headers of HTTP/2. */
  headers: IncomingHttpHeaders
  method: string
  /** The path and query asked for. */
  url: string
  /** The body of the request, null when it declares none. */
  body: Readable | null
  /** The address of the client connection. */
  client: string | undefined
  output: ServerResponse | ServerHttp2Stream
}

/**
 * Gives the host name a request is sent to.
 * @param headers The headers of the request, HTTP/1.1 or HTTP/2.
 * @returns The host name, lower case, without port.
 */
export function requestHost (headers: IncomingHttpHeaders): string {
  return requestAuthority(headers).host
}

interface RequestAuthority {
  host: string
  port: string | undefined
}

/**
 * Reads the routing host and the explicit forwarding port together.
 * @param headers The incoming headers.
 * @returns The normalized host and optional port.
 */
function requestAuthority (headers: IncomingHttpHeaders): RequestAuthority {
  const value = String(headers[':authority'] ?? headers.host ?? '')
  const colon = value.indexOf(':')
  if (colon < 0) return { host: value.toLowerCase(), port: undefined }
  return { host: value.slice(0, colon).toLowerCase(), port: /:(\d+)$/.exec(value)?.[1] }
}

/**
 * Tells whether an HTTP/1.1 request declares a body, by the length or the coding of its body.
 * @param headers The headers of the request.
 * @returns True when it declares a body that may hold bytes.
 */
function declaresBody (headers: IncomingHttpHeaders): boolean {
  return headers['transfer-encoding'] !== undefined || (headers['content-length'] !== undefined && headers['content-length'] !== '0')
}

/**
 * Describes a request received over HTTP/1.1.
 * @param req The request.
 * @param res Its response.
 * @returns The exchange.
 */
function exchangeOfRequest (req: IncomingMessage, res: ServerResponse): Exchange {
  return {
    headers: req.headers,
    method: req.method ?? 'GET',
    url: req.url ?? '/',
    body: declaresBody(req.headers) ? req : null,
    client: req.socket.remoteAddress,
    output: res
  }
}

/**
 * Describes a request received over HTTP/2.
 * @param stream The stream of the request.
 * @param headers Its headers.
 * @param flags The flags of its headers, telling whether a body follows.
 * @returns The exchange.
 */
function exchangeOfStream (stream: ServerHttp2Stream, headers: IncomingHttpHeaders, flags: number): Exchange {
  const ended = (flags & http2.constants.NGHTTP2_FLAG_END_STREAM) !== 0 || headers['content-length'] === '0'
  return {
    headers,
    method: String(headers[':method'] ?? 'GET'),
    url: String(headers[':path'] ?? '/'),
    body: ended ? null : stream,
    client: stream.session?.socket.remoteAddress,
    output: stream
  }
}

/**
 * Writes response headers and gives the destination for the body.
 * @param output The response or HTTP/2 stream.
 * @param status The HTTP status code.
 * @param headers The outgoing headers owned by this response.
 * @returns The destination for the body.
 */
function respond (output: Exchange['output'], status: number, headers: OutgoingHttpHeaders = {}): Writable {
  if (!output.destroyed) {
    if ('respond' in output) {
      headers[':status'] = status
      output.respond(headers)
    } else {
      output.writeHead(status, headers)
    }
  }
  return output
}

/**
 * Tells whether a header belongs to the message rather than the connection.
 * @param name The lower-case header name.
 * @returns Whether to forward the header.
 */
function isEndToEndHeader (name: string): boolean {
  return !name.startsWith(':') && !CONNECTION_HEADERS.has(name)
}

/**
 * Filters the target response in place, letting one host frame it when given.
 * @param headers The target response headers.
 * @param frameAncestor The host allowed to show the response in a frame, null to keep the framing rules
 * of the response.
 */
function prepareResponseHeaders (headers: IncomingHttpHeaders, frameAncestor: string | null): void {
  for (const name in headers) {
    if (Object.hasOwn(headers, name) && (headers[name] === undefined || !isEndToEndHeader(name))) {
      delete headers[name]
    }
  }
  if (!frameAncestor) {
    return
  }

  delete headers['x-frame-options']
  const policies = [headers['content-security-policy'] ?? []].flat().flatMap(value => String(value).split(',')).map(policy =>
    policy
      .split(';')
      .map(directive => directive.trim())
      .filter(directive => directive && !/^frame-ancestors\b/i.test(directive))
      .join('; ')
  )
  headers['content-security-policy'] = [...policies.filter(Boolean), `frame-ancestors ${frameAncestor}:*`].join(', ')
}

/**
 * Transfers a target response to one client with flow control from that client.
 */
class ProxyTransfer implements Dispatcher.DispatchHandler {
  private controller: Dispatcher.DispatchController | null = null

  /**
   * Tracks a request until the target finishes or the client leaves.
   * @param output The response to the client.
   * @param frameAncestor The host allowed to frame the response.
   * @param noStore Whether the service supplied private request values.
   * @param fail Handles a failure before the response starts.
   */
  constructor (
    private readonly output: Exchange['output'],
    private readonly frameAncestor: string | null,
    private readonly noStore: boolean,
    private readonly fail: (error: unknown) => void
  ) {
    output.once('close', () => this.controller?.abort(new Error('Client disconnected')))
  }

  /**
   * Cancels a queued request if its client has already left.
   * @param controller The current attempt.
   */
  onRequestStart (controller: Dispatcher.DispatchController): void {
    this.controller = controller
    if (this.output.destroyed) {
      controller.abort(new Error('Client disconnected'))
    }
  }

  /**
   * Forwards final headers, including responses completed by the headers alone.
   * @param _controller The current attempt.
   * @param status The target status.
   * @param headers The target headers.
   */
  onResponseStart (_controller: Dispatcher.DispatchController, status: number, headers: IncomingHttpHeaders): void {
    if (status < 200) return
    prepareResponseHeaders(headers, this.frameAncestor)
    if (this.noStore) {
      headers['cache-control'] = 'no-store'
    }
    respond(this.output, status, headers)
  }

  /**
   * Pauses the target while the client write buffer is full.
   * @param controller The current attempt.
   * @param chunk The next response bytes.
   */
  onResponseData (controller: Dispatcher.DispatchController, chunk: Buffer): void {
    if (!this.output.write(chunk)) {
      controller.pause()
      this.output.once('drain', () => controller.resume())
    }
  }

  /**
   * Ends the response unless the protocol already closed it.
   */
  onResponseEnd (): void {
    this.controller = null
    if (!this.output.writableEnded && !this.output.destroyed) {
      this.output.end()
    }
  }

  /**
   * Reports an unavailable target or terminates an incomplete response.
   * @param _controller The attempt, absent on dispatch failure.
   * @param error The transfer failure.
   */
  onResponseError (_controller: Dispatcher.DispatchController | null, error: Error): void {
    this.controller = null
    if (this.output.destroyed) return
    if (this.output.headersSent) {
      this.output.destroy(error)
    } else {
      this.fail(error)
    }
  }
}

/**
 * Writes the status line and the headers of a response on a raw connection.
 * @param socket The connection.
 * @param response The response.
 */
function writeHead (socket: Socket, response: IncomingMessage): void {
  const lines = [`HTTP/1.1 ${response.statusCode ?? 502} ${response.statusMessage ?? ''}`]
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    lines.push(`${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}`)
  }
  socket.write(`${lines.join('\r\n')}\r\n\r\n`)
}

/**
 * Closes one side of a relayed connection whose other side closed, unless it was ended already: an ended side
 * still sends what it holds, then closes on its own.
 * @param socket The side to close.
 */
function closeUnlessEnded (socket: Socket): void {
  if (!socket.writableEnded) {
    socket.destroy()
  }
}

/**
 * Merges cookies into the `Cookie` header of a request: each cookie of the request is kept, the value of
 * one named here being replaced, and the cookies it lacks are added after its own.
 * @param header The `Cookie` header of the request, absent when it sends none.
 * @param cookies The cookies merged, by name.
 * @returns The merged header.
 */
function mergeCookies (header: string | string[] | undefined, cookies: Record<string, string>): string {
  const pairs = [header ?? []].flat().flatMap(value => value.split(';')).map(pair => pair.trim()).filter(Boolean)
  const merged = pairs.map(pair => {
    const name = pair.split('=', 1)[0].trim()
    return Object.hasOwn(cookies, name) ? `${name}=${cookies[name]}` : pair
  })
  const sent = new Set(pairs.map(pair => pair.split('=', 1)[0].trim()))
  const added = Object.entries(cookies).filter(([name]) => !sent.has(name)).map(([name, value]) => `${name}=${value}`)
  return [...merged, ...added].join('; ')
}

interface ServerCandidate {
  slug: string
  hosts: string[]
  targets: Target[]
  path: string | null
  prefix: string | null
  pathNot: string | null
  preserveHost: boolean
  access: HostAccess
  roundRobinTargetIndex: number
  /** Reads the headers and cookies added to every request forwarded, null when none is added. */
  headersSource: ServiceHeadersReader | null
}

/**
 * Reads the address the interface of the devtool is served from, when it is a URL.
 * @param uiPath The folder or the URL of the interface.
 * @returns The target, null when the interface is a folder.
 */
function readUiProxyTarget (uiPath: string | undefined): URL | null {
  if (typeof uiPath !== 'string') {
    return null
  }

  const value = uiPath.trim()
  if (!value.length) {
    return null
  }

  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }

    return parsed
  } catch {
    return null
  }
}

export class DevtoolProxy {
  private pools = new Map<string, Pool>()

  /** The servers of each host, the one with the longest path first, in the order of the configuration otherwise. */
  private serversByHost = new Map<string, ServerCandidate[]>()

  /** Hosts of the integrations shown in the devtool, which the devtool host may frame. */
  private framedHosts = new Set<string>()

  /** The host allowed to frame the integrations, null without a devtool host. */
  private frameAncestor: string | null = null

  /**
   * Builds the routes of the configuration: the services of the directories and the interface of the devtool,
   * each with who may reach it and what reads the headers and cookies it adds, and the hosts the devtool frames.
   * The identity of the devtool is always answered by the devtool itself, wherever the interface is served and
   * whatever service is declared on its host.
   * @param config The configuration.
   * @param serviceHeaders Reads the headers and cookies the services add to the requests they forward, by service key.
   */
  reload (config: RuntimeConfig, serviceHeaders: Record<string, ServiceHeadersReader> = {}): void {
    const nextServers: ServerCandidate[] = []
    const pools = new Map<string, Pool>()
    /**
     * Binds a route to the connections shared by its origin.
     * @param slug The server identifier.
     * @param url The target URL.
     * @param tls Whether the client reaches the service over HTTPS.
     * @returns The target and its forwarding settings.
     */
    const targetOf = (slug: string, url: string, tls: boolean): Target => {
      const address = new URL(url)
      const origin = address.origin
      const pool = pools.get(origin) ?? this.pools.get(origin) ?? new Pool(origin, POOL_OPTIONS)
      pools.set(origin, pool)
      return { logScope: `${slug}:${url}`, tls, address, pool, basePath: address.pathname.replace(/\/$/, ''), exposed: exposesServiceHeaders(url) }
    }
    const integrations = [...config.integrations, ...Object.values(config.projects).flatMap(project => Object.values(project.directories).flatMap(directory => directory.integrations))]
    const framedHosts = new Set(integrations.filter(integration => integration.embed).map(integration => new URL(integration.url).hostname.toLowerCase()))

    for (const [projectSlug, project] of Object.entries(config.projects)) {
      for (const [directorySlug, directory] of Object.entries(project.directories)) {
        for (const [serverSlug, server] of Object.entries(directory.loadBalancer)) {
          const slug = serviceKey(projectSlug, directorySlug, serverSlug)
          const targets = server.targets.map(url => targetOf(slug, url, server.tls || url.startsWith('https://')))
          const hosts = routedHosts(config, project, directorySlug, serverSlug, server)

          if (!targets.length || !hosts.length) {
            continue
          }

          nextServers.push({
            slug,
            hosts,
            targets,
            path: server.path,
            prefix: server.prefix,
            pathNot: server.pathNot,
            preserveHost: server.preserveHost,
            access: server.access,
            roundRobinTargetIndex: targets.length - 1,
            headersSource: serviceHeaders[slug] ?? null
          })
        }
      }
    }

    if (config.adt.host) {
      const devtoolUrl = `http://127.0.0.1:${config.adt.ports.server}`
      const ui = readUiProxyTarget(config.adt.uiPath)
      const targets = [targetOf('DEVTOOL:HTTP', ui?.href ?? devtoolUrl, !ui || ui.protocol === 'https:')]
      nextServers.push({
        slug: 'DEVTOOL:HTTP',
        hosts: [config.adt.host.toLowerCase()],
        targets,
        path: null,
        prefix: null,
        pathNot: null,
        preserveHost: false,
        access: config.adt.access,
        roundRobinTargetIndex: targets.length - 1,
        headersSource: null
      })
      nextServers.unshift({
        slug: 'DEVTOOL:IDENTITY',
        hosts: [config.adt.host.toLowerCase()],
        targets: [targetOf('DEVTOOL:IDENTITY', devtoolUrl, true)],
        path: IDENTITY_PATH,
        prefix: null,
        pathNot: null,
        preserveHost: false,
        access: config.adt.access,
        roundRobinTargetIndex: 0,
        headersSource: null
      })
    }

    const serversByHost = new Map<string, ServerCandidate[]>()
    for (const server of nextServers) {
      for (const host of new Set(server.hosts)) {
        const servers = serversByHost.get(host)
        if (servers) {
          servers.push(server)
        } else {
          serversByHost.set(host, [server])
        }
      }
    }
    for (const servers of serversByHost.values()) {
      servers.sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))
    }
    this.serversByHost = serversByHost
    this.framedHosts = framedHosts
    this.frameAncestor = config.adt.host?.toLowerCase() ?? null
    for (const [origin, pool] of this.pools) {
      if (!pools.has(origin)) {
        retire(pool)
      }
    }
    this.pools = pools
  }

  /**
   * Tells who reaches a host, whatever the path asked for.
   * @param host The host name, lower case.
   * @returns `network` when some server of the host is reachable from the network, `local` when none
   * is, null when no server serves the host.
   */
  accessOf (host: string): HostAccess | null {
    const servers = this.serversByHost.get(host)
    if (!servers) {
      return null
    }
    return servers.some(server => server.access === 'network') ? 'network' : 'local'
  }

  /**
   * Proxies a request received over HTTP/1.1 to the server matching its host and path, as {@link forward} does.
   * @param req Incoming request.
   * @param res Response to write to.
   * @returns True when a server matched, the request being proxied or refused.
   */
  proxyRequest (req: IncomingMessage, res: ServerResponse): boolean {
    return this.forward(exchangeOfRequest(req, res))
  }

  /**
   * Proxies a request received over HTTP/2 to the server matching its host and path, as {@link forward} does.
   * @param stream The stream of the request.
   * @param headers Its headers.
   * @param flags The flags of its headers.
   * @returns True when a server matched, the request being proxied or refused.
   */
  proxyStream (stream: ServerHttp2Stream, headers: IncomingHttpHeaders, flags: number): boolean {
    return this.forward(exchangeOfStream(stream, headers, flags))
  }

  /**
   * Proxies a request to the server matching its host and path, over connections to its targets kept open, once the
   * headers and cookies the server adds are read, answering 403 when the client may not reach that server and 503 when
   * it is down; the request to the target is dropped once the client leaves, by the abort of the request before its
   * response starts, by the end of the stream of its response after. A response to a request carrying what the
   * server adds is never stored by the browser, as what is added may change without its address changing.
   * @param exchange The request and the way to answer it.
   * @returns True when a server matched, the request being proxied or refused.
   */
  private forward (exchange: Exchange): boolean {
    const authority = requestAuthority(exchange.headers)
    const server = this.getMatchServer(authority.host, exchange.url)
    if (!server) {
      return false
    }

    if (!allows(server.access, exchange.client)) {
      logger.warn('Proxy', server.slug, `Refused for ${exchange.client}`)
      respond(exchange.output, 403).end('403 Forbidden')
      return true
    }

    const frameAncestor = this.framedHosts.has(authority.host) ? this.frameAncestor : null
    /**
     * Drains an unfinished upload and reports an unavailable target.
     * @param error The reason the request failed.
     */
    const fail = (error: unknown): void => {
      if (exchange.output.destroyed) return
      logger.warn('Proxy', server.slug, error instanceof Error ? error.message : String(error))
      exchange.body?.unpipe().resume()
      respond(exchange.output, 503).end('503 Service Unavailable')
    }
    if (!server.headersSource) {
      try {
        this.send(exchange, authority, server, NO_HEADERS, frameAncestor, fail)
      } catch (error) {
        fail(error)
      }
    } else {
      this.whenHeadersRead(server, added => this.send(exchange, authority, server, added, frameAncestor, fail), fail)
    }
    return true
  }

  /**
   * Dispatches to the selected origin once service headers are available.
   * @param exchange The client exchange.
   * @param authority The original host and port.
   * @param server The matched service.
   * @param added The service headers and cookies.
   * @param frameAncestor The host allowed to frame the response.
   * @param fail Handles a failure before the response starts.
   */
  private send (exchange: Exchange, authority: RequestAuthority, server: ServerCandidate, added: ServiceHeaders, frameAncestor: string | null, fail: (error: unknown) => void): void {
    if (exchange.output.destroyed) return
    const target = this.nextTarget(server)
    const sent = addedFor(target, added)
    const headers = this.forwardedHeaders(exchange, authority, server, target, sent)
    if (exchange.method === 'GET' && !exchange.body && sent === NO_HEADERS && !server.prefix && !target.basePath && exchange.url.startsWith('/') && !target.pool.closed) {
      logger.debug('Proxy', target.logScope, exchange.url)
      target.pool.dispatch({ path: exchange.url, method: 'GET', headers }, new ProxyTransfer(exchange.output, frameAncestor, false, fail))
      return
    }

    const path = this.targetPath(target, exchange.url, server)
    const noStore = sent !== NO_HEADERS && (Object.keys(sent.headers).length > 0 || Object.keys(sent.cookies).length > 0)
    logger.debug('Proxy', target.logScope, path)
    const pool = target.pool.closed ? new Pool(target.address.origin, POOL_OPTIONS) : target.pool
    try {
      pool.dispatch({
        path,
        method: exchange.method,
        headers,
        body: exchange.body?.pipe(new PassThrough()) ?? null
      }, new ProxyTransfer(exchange.output, frameAncestor, noStore, fail))
    } finally {
      if (pool !== target.pool) {
        retire(pool)
      }
    }
  }

  /**
   * Proxies a WebSocket upgrade to the server matching its host and path once the headers and cookies the
   * server adds are read, unless the client ended or closed its connection meanwhile; closes the connection
   * when the client may not reach that server, or sends more than {@link MAX_EARLY_UPGRADE_BYTES} bytes meanwhile.
   * The request to the server is dropped when the client ends or closes its connection before the server answers;
   * a client sending more than that limit before the answer is read no further until then, its end or close being
   * seen once the server answers. Once upgraded, a side closing without ending closes the other.
   * @param req Incoming upgrade request.
   * @param socket Connection of the client.
   * @param head First bytes of the upgraded stream.
   * @returns True when a server matched, the upgrade being proxied or refused.
   */
  proxyUpgrade (req: IncomingMessage, socket: Socket, head: Buffer): boolean {
    const authority = requestAuthority(req.headers)
    const server = this.getMatchServer(authority.host, req.url ?? '/')
    if (!server) {
      return false
    }

    const client = socket.remoteAddress
    if (!allows(server.access, client)) {
      logger.warn('Proxy', server.slug, `Refused for ${client}`)
      socket.destroy()
      return true
    }

    const early: Buffer[] = []
    let earlyBytes = head.length
    let ended = false
    let outgoing: http.ClientRequest | null = null
    /**
     * Keeps what the client sends before the upgrade is accepted: past the limit, closes the connection while the
     * values are read, else stops reading the client until the server answers, its end or close being seen then.
     * @param chunk The bytes received.
     */
    const keepEarly = (chunk: Buffer): void => {
      earlyBytes += chunk.length
      if (earlyBytes > MAX_EARLY_UPGRADE_BYTES && !outgoing) {
        socket.destroy()
        return
      }
      early.push(chunk)
      if (earlyBytes > MAX_EARLY_UPGRADE_BYTES) {
        socket.pause()
      }
    }
    /**
     * Records that the client ended its connection, dropping the request to the server.
     */
    const markEnded = (): void => {
      ended = true
      outgoing?.destroy()
    }
    /**
     * Drops the request to the server once the client connection is closed.
     */
    const abandon = (): void => {
      outgoing?.destroy()
    }
    socket.on('error', () => socket.destroy())
    socket.on('data', keepEarly)
    socket.once('end', markEnded)
    socket.once('close', abandon)
    this.whenHeadersRead(
      server,
      added => {
        if (ended || socket.destroyed) {
          socket.destroy()
          return
        }
        outgoing = this.openUpgrade(req, authority, server, this.nextTarget(server), client, added)
        outgoing.on('upgrade', (response, upstream, upstreamHead) => {
          socket.off('data', keepEarly)
          socket.off('end', markEnded)
          socket.off('close', abandon)
          if (socket.destroyed) {
            upstream.destroy()
            socket.destroy()
            return
          }
          socket.pause()
          if (early.length) {
            socket.unshift(Buffer.concat(early))
          }
          writeHead(socket, response)
          socket.write(upstreamHead)
          upstream.write(head)
          upstream.on('error', () => socket.destroy())
          socket.on('error', () => upstream.destroy())
          upstream.once('close', () => closeUnlessEnded(socket))
          socket.once('close', () => closeUnlessEnded(upstream))
          upstream.pipe(socket).pipe(upstream)
        })
        outgoing.on('response', response => {
          socket.off('data', keepEarly)
          socket.off('end', markEnded)
          socket.resume()
          writeHead(socket, response)
          response.pipe(socket)
        })
        outgoing.on('error', error => {
          if (!ended && !socket.destroyed) {
            logger.warn('Proxy', server.slug, error.message)
          }
          socket.destroy()
        })
        outgoing.end()
      },
      error => {
        logger.warn('Proxy', server.slug, error instanceof Error ? error.message : String(error))
        socket.destroy()
      }
    )
    return true
  }

  /**
   * Forwards a request once the headers and cookies its server adds are read: at once for a server adding
   * none, else once they are read.
   * @param server The server.
   * @param forward Forwards the request with what the server adds.
   * @param fail Answers the request when reading what the server adds or forwarding the request fails.
   */
  private whenHeadersRead (server: ServerCandidate, forward: (added: ServiceHeaders) => void, fail: (error: unknown) => void): void {
    const run = (added: ServiceHeaders): void => {
      try {
        forward(added)
      } catch (error) {
        fail(error)
      }
    }
    if (server.headersSource) {
      server.headersSource.read().then(run, fail)
    } else {
      run(NO_HEADERS)
    }
  }

  /**
   * Gives the headers a request takes to a target of its server: its own but those describing its connection, its host
   * or the target's, the forwarded headers, then the headers the server adds and its cookies merged with those of the
   * request, never sent unencrypted to another machine.
   * @param exchange The request.
   * @param authority The original host and port.
   * @param server The server.
   * @param target The target of the server.
   * @param sent The headers and cookies the server adds that this target may receive.
   * @returns The headers.
   */
  private forwardedHeaders (exchange: Pick<Exchange, 'headers' | 'client'>, authority: RequestAuthority, server: ServerCandidate, target: Target, sent: ServiceHeaders): OutgoingHttpHeaders {
    const headers: OutgoingHttpHeaders = {}
    for (const name in exchange.headers) {
      if (Object.hasOwn(exchange.headers, name) && isEndToEndHeader(name)) {
        const value = exchange.headers[name]
        if (value !== undefined) {
          headers[name] = value
        }
      }
    }

    headers.host = server.preserveHost ? authority.host : target.address.host
    headers['x-forwarded-proto'] = target.tls ? 'https' : 'http'
    headers['x-forwarded-port'] = authority.port ?? (target.tls ? '443' : '80')
    headers['x-forwarded-ssl'] = target.tls ? 'on' : 'off'
    if (exchange.client) {
      headers['x-forwarded-for'] = exchange.client
    } else {
      delete headers['x-forwarded-for']
    }
    if (sent === NO_HEADERS) {
      return headers
    }
    Object.assign(headers, sent.headers)
    if (Object.keys(sent.cookies).length) {
      headers.cookie = mergeCookies(exchange.headers.cookie, sent.cookies)
    }
    return headers
  }

  /**
   * Opens the WebSocket upgrade of a request to a target of its server, on a connection of its own, with the headers
   * {@link forwardedHeaders} gives.
   * @param req Incoming upgrade request.
   * @param authority The original host and port.
   * @param server The server.
   * @param target The target of the server.
   * @param client The address of the client, never taken from a header.
   * @param added The headers and cookies the server adds.
   * @returns The request, still to end.
   */
  private openUpgrade (req: IncomingMessage, authority: RequestAuthority, server: ServerCandidate, target: Target, client: string | undefined, added: ServiceHeaders): http.ClientRequest {
    const url = target.address
    const headers = this.forwardedHeaders({ headers: req.headers, client }, authority, server, target, addedFor(target, added))
    headers.connection = 'Upgrade'
    headers.upgrade = req.headers.upgrade

    const path = this.targetPath(target, req.url ?? '/', server)
    logger.debug('Proxy', target.logScope, path)
    const secure = url.protocol === 'https:'
    return (secure ? https : http).request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
      port: url.port || undefined,
      method: req.method,
      path,
      headers,
      agent: false
    })
  }

  /**
   * Gives the server of a host answering a path: among those whose path the path starts with and whose excluded path it
   * does not, the one with the longest path, the first declared otherwise.
   * @param host The host, lower case.
   * @param requestUrl The path asked for.
   * @returns The server, null when none answers.
   */
  private getMatchServer (host: string, requestUrl: string): ServerCandidate | null {
    return this.serversByHost.get(host)?.find(candidate => (!candidate.path || requestUrl.startsWith(candidate.path)) && (!candidate.pathNot || !requestUrl.startsWith(candidate.pathNot))) ?? null
  }

  /**
   * Gives the next target of a server, each in turn.
   * @param server The server.
   * @returns The target.
   */
  private nextTarget (server: ServerCandidate): Target {
    server.roundRobinTargetIndex = (server.roundRobinTargetIndex + 1) % server.targets.length
    return server.targets[server.roundRobinTargetIndex]
  }

  /**
   * Gives the path a request takes on a target: the path of the target, then the requested path
   * without the prefix of the server.
   * @param target The target.
   * @param requestUrl The requested path.
   * @param server The server.
   * @returns The path on the target.
   */
  private targetPath (target: Target, requestUrl: string, server: ServerCandidate): string {
    let path = server.prefix && requestUrl.startsWith(server.prefix) ? requestUrl.slice(server.prefix.length) : requestUrl
    if (!path.startsWith('/')) {
      path = `/${path}`
    }
    return target.basePath + path
  }
}

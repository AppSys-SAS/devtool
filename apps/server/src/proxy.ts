import http from 'node:http'
import type { Http2ServerRequest } from 'node:http2'
import https from 'node:https'
import { logger } from '@appsys-sas/devtool-shared'
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http'
import type { Socket } from 'node:net'
import type { DirectoryLoadBalancerRule, HostAccess, ProjectDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { allows, clientAddressOf } from './access.js'
import { serviceKey } from './configure.js'
import { IDENTITY_PATH } from './instance-registry.js'
import { exposesServiceHeaders, type ServiceHeaders, type ServiceHeadersReader } from './service-headers.js'

const httpAgent = new http.Agent({ keepAlive: true })
const httpsAgent = new https.Agent({ keepAlive: true })

/** The most bytes a client may send on a WebSocket upgrade while the values its service adds are read. */
const MAX_EARLY_UPGRADE_BYTES = 64 * 1024

/** What a server adding no header nor cookie adds. */
const NO_HEADERS: ServiceHeaders = { headers: {}, cookies: {} }

/**
 * Gives what a server adds to a request sent to one of its targets, nothing for a target reached unencrypted on
 * another machine.
 * @param target The URL of the target.
 * @param added The headers and cookies the server adds.
 * @returns The headers and cookies sent to the target.
 */
function addedFor (target: string, added: ServiceHeaders): ServiceHeaders {
  return exposesServiceHeaders(target) ? NO_HEADERS : added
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

/** Headers describing a single connection, never forwarded from one connection to another. */
const CONNECTION_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'http2-settings', 'host'])

/** A request the load balancer receives, over HTTP/1.1 or HTTP/2. */
export type ProxyRequest = IncomingMessage | Http2ServerRequest

/** The response to a request the load balancer receives, over HTTP/1.1 or HTTP/2. */
export interface ProxyResponse extends NodeJS.WritableStream {
  readonly headersSent: boolean
  writeHead(statusCode: number, headers?: OutgoingHttpHeaders): unknown
}

/**
 * Gives the host name a request is sent to.
 * @param request The request.
 * @returns The host name, lower case, without port.
 */
export function requestHost (request: ProxyRequest): string {
  const authority = request.headers[':authority'] ?? request.headers.host ?? ''
  return String(authority).split(':')[0].toLowerCase()
}

/**
 * Copies the headers of a response, without those describing its connection, letting one host frame
 * it when given.
 * @param response The response.
 * @param frameAncestor The host allowed to show the response in a frame, null to keep the framing rules
 * of the response.
 * @returns The headers to send on.
 */
function responseHeaders (response: IncomingMessage, frameAncestor: string | null): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined && !CONNECTION_HEADERS.has(name)) {
      headers[name] = value
    }
  }
  if (!frameAncestor) {
    return headers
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
  return headers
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
  targets: {
    url: string
    tls: boolean
  }[]
  path: string | null
  prefix: string | null
  pathNot: string | null
  preserveHost: boolean
  access: HostAccess
  roundRobinTargetIndex: number
  /** Reads the headers and cookies added to every request forwarded, null when none is added. */
  headersSource: ServiceHeadersReader | null
}

function readUiProxyTarget (uiPath: string | undefined): { url: string, tls: boolean } | null {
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

    return {
      url: parsed.toString(),
      tls: parsed.protocol === 'https:'
    }
  } catch {
    return null
  }
}

export class DevtoolProxy {
  private serversAvailable: ServerCandidate[]

  /** Hosts of the integrations shown in the devtool, which the devtool host may frame. */
  private framedHosts = new Set<string>()

  /** The host allowed to frame the integrations, null without a devtool host. */
  private frameAncestor: string | null = null

  constructor () {
    this.serversAvailable = []
  }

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
    const integrations = [...config.integrations, ...Object.values(config.projects).flatMap(project => Object.values(project.directories).flatMap(directory => directory.integrations))]
    this.framedHosts = new Set(integrations.filter(integration => integration.embed).map(integration => new URL(integration.url).hostname.toLowerCase()))
    this.frameAncestor = config.adt.host?.toLowerCase() ?? null

    for (const [projectSlug, project] of Object.entries(config.projects)) {
      for (const [directorySlug, directory] of Object.entries(project.directories)) {
        for (const [serverSlug, server] of Object.entries(directory.loadBalancer)) {
          const targets = server.targets.map(url => ({ url, tls: server.tls || url.startsWith('https://') }))
          const hosts = routedHosts(config, project, directorySlug, serverSlug, server)

          if (!targets.length || !hosts.length) {
            continue
          }

          const slug = serviceKey(projectSlug, directorySlug, serverSlug)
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
      const devtoolServer = { url: `http://127.0.0.1:${config.adt.ports.server}`, tls: true }
      const targets = [readUiProxyTarget(config.adt.uiPath) ?? devtoolServer]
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
        targets: [devtoolServer],
        path: IDENTITY_PATH,
        prefix: null,
        pathNot: null,
        preserveHost: false,
        access: config.adt.access,
        roundRobinTargetIndex: 0,
        headersSource: null
      })
    }

    this.serversAvailable = nextServers
  }

  /**
   * Tells who reaches a host, whatever the path asked for.
   * @param host The host name, lower case.
   * @returns `network` when some server of the host is reachable from the network, `local` when none
   * is, null when no server serves the host.
   */
  accessOf (host: string): HostAccess | null {
    const servers = this.serversAvailable.filter(candidate => candidate.hosts.includes(host))
    if (!servers.length) {
      return null
    }
    return servers.some(server => server.access === 'network') ? 'network' : 'local'
  }

  /**
   * Proxies an HTTP/1.1 or HTTP/2 request to the server matching its host and path, reusing upstream
   * connections, once the headers and cookies the server adds are read, answering 403 when the client may
   * not reach that server and 503 when it is down; a response to a request carrying what the server adds is
   * never stored by the browser, as what is added may change without its address changing.
   * @param req Incoming request.
   * @param res Response to write to.
   * @returns True when a server matched, the request being proxied or refused.
   */
  proxyRequest (req: ProxyRequest, res: ProxyResponse): boolean {
    const host = requestHost(req)
    const server = this.getMatchServer(host, req.url ?? '/')
    if (!server) {
      return false
    }

    const client = clientAddressOf(req.socket)
    if (!allows(server.access, client)) {
      logger.warn('Proxy', server.slug, `Refused for ${client}`)
      res.writeHead(403)
      res.end('403 Forbidden')
      return true
    }

    let outgoing: http.ClientRequest | null = null
    let completed = false
    let closed = false
    const frameAncestor = this.framedHosts.has(host) ? this.frameAncestor : null
    res.on('close', () => {
      closed = true
      if (!completed) {
        outgoing?.destroy()
      }
    })
    this.whenHeadersRead(
      server,
      added => {
        if (closed) {
          return
        }
        const target = this.nextTarget(server)
        const sent = addedFor(target.url, added)
        const request = this.openRequest(req, server, target, client, false, added)
        outgoing = request
        request.on('response', response => {
          const headers = responseHeaders(response, frameAncestor)
          if (Object.keys(sent.headers).length || Object.keys(sent.cookies).length) {
            headers['cache-control'] = 'no-store'
          }
          res.writeHead(response.statusCode ?? 502, headers)
          response.on('end', () => (completed = true))
          response.pipe(res)
        })
        request.on('error', error => this.answerUnavailable(res, server, error))
        req.pipe(request)
      },
      error => this.answerUnavailable(res, server, error)
    )
    return true
  }

  /**
   * Ends the response to a request a server could not answer: 503 when nothing was sent yet.
   * @param res The response.
   * @param server The server.
   * @param error Why the server could not answer.
   */
  private answerUnavailable (res: ProxyResponse, server: ServerCandidate, error: unknown): void {
    logger.warn('Proxy', server.slug, error instanceof Error ? error.message : String(error))
    if (res.headersSent) {
      res.end()
      return
    }
    res.writeHead(503)
    res.end('503 Service Unavailable')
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
    const server = this.getMatchServer(requestHost(req), req.url ?? '/')
    if (!server) {
      return false
    }

    const client = clientAddressOf(socket)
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
        outgoing = this.openRequest(req, server, this.nextTarget(server), client, true, added)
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
   * Opens the request to a target of a server, with the headers of the incoming request but those
   * describing its connection, its host or the target's, the forwarded headers, then the headers the
   * server adds and its cookies merged with those of the request, never sent unencrypted to another machine.
   * @param req Incoming request.
   * @param server The server.
   * @param target The target of the server.
   * @param client The address of the client, never taken from a header.
   * @param upgrade Whether the request asks for a WebSocket upgrade.
   * @param added The headers and cookies the server adds.
   * @returns The request, its body still to send.
   */
  private openRequest (req: ProxyRequest, server: ServerCandidate, target: { url: string, tls: boolean }, client: string | undefined, upgrade: boolean, added: ServiceHeaders): http.ClientRequest {
    const url = new URL(target.url)
    const headers: OutgoingHttpHeaders = {}
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined && !name.startsWith(':') && !CONNECTION_HEADERS.has(name)) {
        headers[name] = value
      }
    }

    const authorityPort = /:(\d+)$/.exec(String(req.headers[':authority'] ?? req.headers.host ?? ''))?.[1]
    headers.host = server.preserveHost ? requestHost(req) : url.host
    headers['x-forwarded-proto'] = target.tls ? 'https' : 'http'
    headers['x-forwarded-port'] = authorityPort ?? (target.tls ? '443' : '80')
    headers['x-forwarded-ssl'] = target.tls ? 'on' : 'off'
    if (client) {
      headers['x-forwarded-for'] = client
    } else {
      delete headers['x-forwarded-for']
    }
    const sent = addedFor(target.url, added)
    Object.assign(headers, sent.headers)
    if (Object.keys(sent.cookies).length) {
      headers.cookie = mergeCookies(req.headers.cookie, sent.cookies)
    }
    if (upgrade) {
      headers.connection = 'Upgrade'
      headers.upgrade = req.headers.upgrade
    }

    const path = this.targetPath(url, req.url ?? '/', server)
    logger.debug('Proxy', `${server.slug}:${target.url}`, path)
    const secure = url.protocol === 'https:'
    return (secure ? https : http).request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
      port: url.port || undefined,
      method: req.method,
      path,
      headers,
      agent: upgrade ? false : secure ? httpsAgent : httpAgent
    })
  }

  private getMatchServer (host: string, requestUrl: string): ServerCandidate | null {
    const servers = this.serversAvailable.filter(candidate => {
      const hostMatch = !candidate.hosts.length || candidate.hosts.includes(host)
      const pathMatch = !candidate.path || requestUrl.startsWith(candidate.path)
      const pathNotMatch = !candidate.pathNot || !requestUrl.startsWith(candidate.pathNot)
      return hostMatch && pathMatch && pathNotMatch
    })

    servers.sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))

    return servers[0] ?? null
  }

  private nextTarget (server: ServerCandidate): { url: string, tls: boolean } {
    server.roundRobinTargetIndex = (server.roundRobinTargetIndex + 1) % server.targets.length
    return server.targets[server.roundRobinTargetIndex]
  }

  /**
   * Gives the path a request takes on a target: the path of the target, then the requested path
   * without the prefix of the server.
   * @param target The URL of the target.
   * @param requestUrl The requested path.
   * @param server The server.
   * @returns The path on the target.
   */
  private targetPath (target: URL, requestUrl: string, server: ServerCandidate): string {
    let path = server.prefix && requestUrl.startsWith(server.prefix) ? requestUrl.slice(server.prefix.length) : requestUrl
    if (!path.startsWith('/')) {
      path = `/${path}`
    }
    return `${target.pathname.replace(/\/$/, '')}${path}`
  }
}

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { DirectoryLoadBalancerRule, HostAccess, ProjectDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { serviceKey } from './configure.js'
import { IDENTITY_PATH } from './instance-registry.js'
import { SERVICE_HEADERS_RETRY_MS, exposesServiceHeaders, type ServiceHeadersReader } from './service-headers.js'

/** A target of a server, read once when the configuration is applied. */
interface Target {
  /** Whether the requests reach it as HTTPS requests. */
  tls: boolean
  address: URL
  basePath: string
  /** Whether it is reached unencrypted on another machine, never sent what its server adds. */
  exposed: boolean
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

interface ServerCandidate {
  slug: string
  hosts: string[]
  targets: Target[]
  path: string | null
  prefix: string | null
  pathNot: string | null
  preserveHost: boolean
  access: HostAccess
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

interface Engine {
  reload: (settings: string) => void
  invalidate: () => void
  publish: (key: string, values: string | null) => void
  listen: (port: number) => number
  close: () => Promise<void>
}

/**
 * Resolve a certificate file or inline PEM value.
 * @param input The configured certificate or key.
 * @returns The PEM text.
 */
function pem (input: string): string {
  return input.includes('-----BEGIN ') ? input : readFileSync(input, 'utf8')
}

/** Compiles service configuration and owns the native HTTP listener. */
export class DevtoolProxy {
  private _engine?: Engine
  private _port: number | null = null
  private _readers: Record<string, ServiceHeadersReader> = {}
  private _generation = 0
  private readonly _timers = new Set<NodeJS.Timeout>()

  /** Invalidate private values before refreshing the active configuration. */
  refresh (): void {
    this._engine?.invalidate()
    const generation = ++this._generation
    for (const timer of this._timers) {
      clearTimeout(timer)
    }
    this._timers.clear()
    for (const [key, reader] of Object.entries(this._readers)) {
      if (!reader.literal) {
        void this.resolve(key, reader, generation)
      }
    }
  }

  /**
   * Publish a snapshot only while its configuration and session are current.
   * @param key Service identifier.
   * @param reader Service value source.
   * @param generation Configuration and session revision.
   */
  private async resolve (key: string, reader: ServiceHeadersReader, generation: number): Promise<void> {
    let retry: boolean
    try {
      const values = await reader.read()
      if (generation !== this._generation) return
      this._engine?.publish(key, JSON.stringify(values))
      retry = !!values.retry
    } catch {
      if (generation !== this._generation) return
      this._engine?.publish(key, null)
      retry = true
    }
    if (retry) {
      const timer = setTimeout(() => {
        this._timers.delete(timer)
        if (generation === this._generation) {
          void this.resolve(key, reader, generation)
        }
      }, SERVICE_HEADERS_RETRY_MS)
      this._timers.add(timer.unref())
    }
  }

  /** Whether the native server owns a port. */
  get listening (): boolean {
    return this._port !== null
  }

  /** @returns The bound port, or null until listening. */
  address (): { port: number } | null {
    return this._port === null ? null : { port: this._port }
  }

  /**
   * Start accepting connections on every IPv4 interface.
   * @param port Requested port, zero for an ephemeral one.
   */
  listen (port: number): void {
    if (!this._engine) throw new Error('Missing load balancer configuration')
    this._port = this._engine.listen(port)
  }

  /**
   * Release the listener and optionally retain the configuration for a port change.
   * @param restarting Whether the same server will listen again.
   * @returns A promise settled after the native listener releases its sockets.
   */
  async close (restarting = false): Promise<void> {
    if (!restarting) {
      this._readers = {}
      this.refresh()
    }
    await this._engine?.close()
    this._port = null
  }

  /**
   * Serialize the ordered host rules without credentials or live connection pools.
   * @param serversByHost Ordered candidates by hostname.
   * @param framedHosts Hosts embedded in the interface.
   * @param frameAncestor Interface origin host.
   * @returns The routes indexed by host.
   */
  private nativeRoutes (serversByHost: Map<string, ServerCandidate[]>, framedHosts: Set<string>, frameAncestor: string | null) {
    return Object.fromEntries(Array.from(serversByHost, ([host, servers]) => [host, servers.map(server => ({
      network: server.access === 'network',
      path: server.path,
      exclude: server.pathNot,
      prefix: server.prefix,
      preserve: server.preserveHost,
      reader: server.headersSource && !server.headersSource.literal ? server.slug : null,
      literal: server.headersSource?.literal,
      frame: framedHosts.has(host) ? frameAncestor : null,
      targets: server.targets.map(({ address, tls, basePath, exposed }) => ({
        host: address.host,
        name: address.hostname.replace(/^\[|\]$/g, ''),
        port: Number(address.port || (address.protocol === 'https:' ? 443 : 80)),
        secure: address.protocol === 'https:',
        tls,
        base: basePath,
        exposed
      }))
    }))]))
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
    /**
     * Resolve the target and its forwarding policy.
     * @param url The target URL.
     * @param tls Whether the client reaches the service over HTTPS.
     * @returns The target and its forwarding settings.
     */
    const targetOf = (url: string, tls: boolean): Target => {
      const address = new URL(url)
      return { tls, address, basePath: address.pathname.replace(/\/$/, ''), exposed: exposesServiceHeaders(url) }
    }
    const integrations = [...config.integrations, ...Object.values(config.projects).flatMap(project => Object.values(project.directories).flatMap(directory => directory.integrations))]
    const framedHosts = new Set(integrations.filter(integration => integration.embed).map(integration => new URL(integration.url).hostname.toLowerCase()))

    for (const [projectSlug, project] of Object.entries(config.projects)) {
      for (const [directorySlug, directory] of Object.entries(project.directories)) {
        for (const [serverSlug, server] of Object.entries(directory.loadBalancer)) {
          const slug = serviceKey(projectSlug, directorySlug, serverSlug)
          const targets = server.targets.map(url => targetOf(url, server.tls || url.startsWith('https://')))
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
            headersSource: serviceHeaders[slug] ?? null
          })
        }
      }
    }

    if (config.adt.host) {
      const devtoolUrl = `http://127.0.0.1:${config.adt.ports.server}`
      const ui = readUiProxyTarget(config.adt.uiPath)
      const targets = [targetOf(ui?.href ?? devtoolUrl, !ui || ui.protocol === 'https:')]
      nextServers.push({
        slug: 'DEVTOOL:HTTP',
        hosts: [config.adt.host.toLowerCase()],
        targets,
        path: null,
        prefix: null,
        pathNot: null,
        preserveHost: false,
        access: config.adt.access,
        headersSource: null
      })
      nextServers.unshift({
        slug: 'DEVTOOL:IDENTITY',
        hosts: [config.adt.host.toLowerCase()],
        targets: [targetOf(devtoolUrl, true)],
        path: IDENTITY_PATH,
        prefix: null,
        pathNot: null,
        preserveHost: false,
        access: config.adt.access,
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
    const certificates = Object.fromEntries(Object.entries(config.loadBalancers).map(([domain, options]) =>
      [domain, [pem(options.crt), pem(options.key)]]
    ))
    const settings = JSON.stringify({ certificates, routes: this.nativeRoutes(serversByHost, framedHosts, config.adt.host?.toLowerCase() ?? null), passthrough: config.passthrough, version: config.adt.httpVersion ?? 2 })
    if (this._engine) {
      this._engine.reload(settings)
    } else {
      const { Engine } = createRequire(import.meta.url)(`../native/bin/devtool-lb-${process.platform}-${process.arch}.node`) as {
        Engine: new (settings: string) => Engine
      }
      this._engine = new Engine(settings)
    }
    this._readers = serviceHeaders
    this.refresh()
  }
}

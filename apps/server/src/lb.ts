import { logger, type RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DevtoolDns } from './dns.js'
import { DevtoolProxy } from './proxy.js'
import type { ServiceHeadersReader } from './service-headers.js'
import type { LoadBalancerContext } from './types.js'

/** Manages the native listener, routing configuration and local DNS. */
export class DevtoolLB {
  /** The configuration applied last, whose routes, certificates, ports and DNS the load balancer serves. */
  private _config: RuntimeConfig

  private readonly server = new DevtoolProxy()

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
    instance.isSecure = Object.keys(serverContext.config.loadBalancers).length > 0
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
    const shouldRecreate = (this.isSecure !== nextSecure || this.server.address()?.port !== config.adt.ports.loadBalancer)
    if (!nextSecure && config.passthrough.length) {
      logger.warn('LoadBalancer', 'Passthrough', 'Ignored without certificates: it needs TLS')
    }
    this.server.reload(config, serviceHeaders)
    this._config = config
    if (this.server.listening) {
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
      const secure = Object.keys(this._config.loadBalancers).length > 0
      if (this.server.address()?.port === this._config.adt.ports.loadBalancer && this.isSecure === secure) {
        return
      }
      if (this.server.listening) {
        await this.server.close(true)
      }
      this.isSecure = Object.keys(this._config.loadBalancers).length > 0
      const port = this._config.adt.ports.loadBalancer
      if (this._listens) {
        await this.listenNow(port)
      }
    })
  }

  /** Refresh service values for the active developer session. */
  refresh (): void {
    this.server.refresh()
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
    if (this.server.listening) {
      return
    }

    this.server.listen(port)
    logger.info('LoadBalancer', this.isSecure ? 'HTTPS' : 'HTTP', `Started on port ${port}`)
    await this.dns.apply(this._config.dns)
  }
}

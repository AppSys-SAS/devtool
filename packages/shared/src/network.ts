import type { LoadBalancerAddress, RuntimeConfig } from './types.js'

/**
 * Tells how browsers reach the load balancer of a configuration.
 * @param config The configuration.
 * @returns The port browsers use, its public port when set, and whether it serves HTTPS.
 */
export function loadBalancerAddress (config: Pick<RuntimeConfig, 'adt' | 'loadBalancers'>): LoadBalancerAddress {
  return { port: config.adt.ports.public ?? config.adt.ports.loadBalancer, secure: Object.keys(config.loadBalancers).length > 0 }
}

/**
 * Finds the certificate of the load balancer serving a host: the first of its domains the host belongs to.
 * @param host The host name, without its port.
 * @param domains The domains of the certificates, each starting with a dot.
 * @returns The domain, null when no certificate serves the host.
 */
export function certificateDomainOf (host: string, domains: Iterable<string>): string | null {
  const name = `.${host}`
  for (const domain of domains) {
    if (name.endsWith(domain)) {
      return domain
    }
  }
  return null
}

/**
 * Gives the URL of a host served by the load balancer, its port left out when it is the default port of its scheme.
 * @param host The host.
 * @param loadBalancer How the load balancer is reached.
 * @returns The URL of the host, without a path.
 */
export function serviceUrl (host: string, loadBalancer: LoadBalancerAddress): string {
  const defaultPort = loadBalancer.secure ? 443 : 80
  return `${loadBalancer.secure ? 'https' : 'http'}://${host}${loadBalancer.port === defaultPort ? '' : `:${loadBalancer.port}`}`
}

/**
 * Tells whether a connection comes from this machine.
 * @param address The remote address of the connection.
 * @returns True for a loopback address, IPv4 or IPv6.
 */
export function isLoopback (address: string | undefined): boolean {
  if (!address) {
    return false
  }

  const ipv4 = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return ipv4.startsWith('127.') || address === '::1'
}

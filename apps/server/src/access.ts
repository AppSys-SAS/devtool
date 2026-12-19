import { type HostAccess, isLoopback } from '@appsys-sas/devtool-shared'

/**
 * Tells whether a client may reach a host.
 * @param access Who reaches the host.
 * @param address The remote address of the client connection, never a forwarded header.
 * @returns True when the client is allowed.
 */
export function allows (access: HostAccess, address: string | undefined): boolean {
  return access === 'network' || isLoopback(address)
}

/**
 * Tells whether a host name matches a pattern.
 * @param pattern An exact host name, or `*.<domain>` for its subdomains.
 * @param host The host name, lower case.
 * @returns True when the host matches.
 */
export function matchesHost (pattern: string, host: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern
}

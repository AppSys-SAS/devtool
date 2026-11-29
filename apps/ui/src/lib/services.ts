import { type DirectoryDefinition, type DirectoryLoadBalancerRule, type HostAccess, serviceUrl } from '@appsys-sas/devtool-shared'
import { iconFromMeta } from '@/lib/directory-commands'
import configStore from '@/stores/config'

const SERVICE_ICON = 'lucide:globe'

/** A host the services of a directory serve, as the interface shows it. */
export interface DirectoryService {
  host: string
  icon: string
  /** Who reaches it, the widest access among the services serving it. */
  access: HostAccess
  url: string
}

/**
 * Gives the icon of a service: the icon of its display settings, else a globe.
 * @param rule The service.
 * @returns The Iconify name of the icon.
 */
export function serviceIcon (rule: DirectoryLoadBalancerRule): string {
  return iconFromMeta(rule.meta, SERVICE_ICON)
}

/**
 * Lists the hosts the services of a directory serve, each once, with the icon of the first service
 * serving it and its address through the load balancer.
 * @param directory The directory.
 * @returns The hosts, in the order the services declare them.
 */
export function directoryServices (directory: Pick<DirectoryDefinition, 'loadBalancer'>): DirectoryService[] {
  const services = new Map<string, DirectoryService>()
  for (const rule of Object.values(directory.loadBalancer)) {
    for (const host of rule.hosts) {
      const known = services.get(host)
      if (known) {
        known.access = known.access === 'network' ? 'network' : rule.access
        continue
      }
      services.set(host, { host, icon: serviceIcon(rule), access: rule.access, url: serviceUrl(host, configStore.loadBalancer.value) })
    }
  }
  return [...services.values()]
}

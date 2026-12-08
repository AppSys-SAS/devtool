import { type DirectoryDefinition, type DirectoryLoadBalancerRule, type HostAccess, type ProjectDefinition, serviceUrl } from '@appsys-sas/devtool-shared'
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

/** A host a service of a worktree shares with its service in the section itself. */
export interface WorktreeSharedHost {
  /** The slug of the section itself. */
  section: string
  directory: string
  /** The slug of the service. */
  service: string
  /** The host, lower case. */
  host: string
  /** The worktree serving it, null when the section serves it. */
  servedBy: string | null
}

/**
 * Lists the hosts the services of a copy of a section in a worktree share with the section itself, with the
 * worktree serving each.
 * @param copy The copy of the section.
 * @returns The hosts, none for a section that is no copy.
 */
export function worktreeSharedHosts (copy: ProjectDefinition): WorktreeSharedHost[] {
  const section = copy.worktree?.base
  if (section === undefined) {
    return []
  }
  return Object.values(copy.directories).flatMap(directory => Object.values(directory.loadBalancer).flatMap(rule => {
    const servedBy = configStore.projects.value?.[section]?.directories[directory.slug]?.loadBalancer[rule.slug]?.servedBy ?? {}
    return rule.sharedHosts.map(shared => {
      const host = shared.toLowerCase()
      return { section, directory: directory.slug, service: rule.slug, host, servedBy: Object.hasOwn(servedBy, host) ? servedBy[host] : null }
    })
  }))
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

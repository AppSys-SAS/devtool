import type { RouteLocationRaw } from 'vue-router'
import type { DirectoryDefinition, DirectoryShortcut, ForgeItemsPayload, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { forgeCriteriaKeep, forgeEntries, integrationKey, serviceUrl } from '@appsys-sas/devtool-shared'
import router from '@/router'
import { commandName, directoryCommandRoute, iconFromMeta, latestCommandStream, startCommandFromButton, startDefaultCommand } from '@/lib/directory-commands'
import { integrationTabRoute } from '@/lib/git-page'
import { serviceIcon } from '@/lib/services'
import type { CommandStreamStore } from '@/stores/command-stream'
import configStore from '@/stores/config'
import forgeItemsStore from '@/stores/forge-items'

const GENERIC_INTEGRATION_ICON = 'lucide:app-window'

/** The look of the number of items an integration counts, next to its icon. */
export const BADGE_COUNT_CLASS = 'rounded-full bg-sky-500/20 px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-sky-700 dark:text-sky-300'

/** Something the sidebar offers in one click, as an icon or a row. */
export interface SidebarShortcut {
  key: string
  name: string
  /** Iconify name of its icon. */
  icon: string
  /** The page of the devtool it shows, null when it opens a tab or runs a command. */
  route: RouteLocationRaw | null
  open: () => void
  /** A number shown with it, such as what waits for the person, absent when there is none. */
  count?: number
  /** For a command: how to start it, and its latest terminal, absent for any other shortcut. */
  command?: {
    start: () => void
    stream: () => CommandStreamStore | null
  }
}

/**
 * Gives the page of the devtool showing an integration: the tab of its repository on the Git page for pull requests and
 * issues, else a page of its own.
 * @param integration The integration.
 * @param projectSlug The project declaring it, or holding the directory declaring it, if any.
 * @param directorySlug The directory declaring it, if any.
 * @returns Its route, a page of its own being under the project or the directory declaring it when there is one.
 */
export function integrationRoute (integration: IntegrationDefinition, projectSlug?: string, directorySlug?: string): RouteLocationRaw {
  const tab = projectSlug && integration.type !== 'web' ? integrationTabRoute(integrationKey(projectSlug, directorySlug ?? null, integration.slug)) : null
  if (tab) {
    return tab
  }
  if (projectSlug && directorySlug) {
    return { name: 'directory-integration', params: { projectSlug, directorySlug, integration: integration.slug } }
  }
  if (projectSlug) {
    return { name: 'project-integration', params: { projectSlug, integration: integration.slug } }
  }
  return { name: 'integration', params: { integration: integration.slug } }
}

/**
 * Tells whether an integration is shown in a page of the devtool rather than opened in a new tab.
 * @param integration The integration.
 * @returns Whether it has a page: embedded, or listing pull requests or issues.
 */
export function hasIntegrationPage (integration: IntegrationDefinition): boolean {
  return integration.embed || integration.type !== 'web'
}

/**
 * Counts the items of an integration its filters with `badge` keep: the sum of the counts of the forge when it
 * counted every one of them, else the items read kept by at least one of them, each item once.
 * @param integration The integration.
 * @param state Its items.
 * @returns Their number, 0 before they are read.
 */
export function badgeCount (integration: IntegrationDefinition, state: ForgeItemsPayload | null): number {
  const counted = integration.filters.filter(filter => filter.badge)
  if (!state) {
    return 0
  }
  if (counted.every(filter => state.counts[filter.slug] !== undefined)) {
    return counted.reduce((total, filter) => total + state.counts[filter.slug], 0)
  }
  return forgeEntries(state).filter(entry => counted.some(filter => forgeCriteriaKeep(filter.criteria, entry))).length
}

/**
 * Gives the shortcut opening an integration: its page when embedded or listing pull requests or issues,
 * else its URL in a new tab; pull requests and issues count those kept by the filters with `badge`, unless `badge` is off.
 * @param integration The integration.
 * @param projectSlug The project declaring it, or holding the directory declaring it, if any.
 * @param directorySlug The directory declaring it, if any.
 * @returns The shortcut.
 */
export function integrationShortcut (integration: IntegrationDefinition, projectSlug?: string, directorySlug?: string): SidebarShortcut {
  const route = hasIntegrationPage(integration) ? integrationRoute(integration, projectSlug, directorySlug) : null
  const waiting = integration.badge && projectSlug ? badgeCount(integration, forgeItemsStore.get(integrationKey(projectSlug, directorySlug ?? null, integration.slug))) : 0
  return {
    key: `integration:${integration.slug}`,
    name: integration.name,
    icon: integration.icon,
    route,
    open: () => (route ? void router.push(route) : openTab(integration.url)),
    ...(waiting ? { count: waiting } : {})
  }
}

/**
 * Turns the shortcuts a directory declares into what the sidebar shows.
 * @param projectSlug The project of the directory.
 * @param directory The directory.
 * @param shortcuts Its icons or lines.
 * @returns The shortcuts, in order, without those naming nothing.
 */
export function directoryShortcuts (projectSlug: string, directory: DirectoryDefinition, shortcuts: DirectoryShortcut[]): SidebarShortcut[] {
  return shortcuts.flatMap((shortcut): SidebarShortcut[] => {
    const key = `${shortcut.type}:${shortcut.slug}:${shortcut.index}`
    if (shortcut.type === 'integration') {
      const integration = directory.integrations.find(item => item.slug === shortcut.slug)
      return integration ? [integrationShortcut(integration, projectSlug, directory.slug)] : []
    }
    if (shortcut.type === 'command') {
      const command = directory.extras[shortcut.slug]
      if (!command) {
        return []
      }
      const route = directoryCommandRoute(projectSlug, directory.slug, command.slug)
      return [{
        key,
        name: commandName(command),
        icon: iconFromMeta(command.meta),
        route,
        open: () => void router.push(route),
        command: {
          start: () => startCommandFromButton(projectSlug, directory, command),
          stream: () => latestCommandStream(projectSlug, directory.slug, command.slug)
        }
      }]
    }
    if (shortcut.type === 'files') {
      const files = directory.files[shortcut.slug]
      const route = { name: 'directory-files', params: { projectSlug, directorySlug: directory.slug, fileSpace: shortcut.slug } }
      const icon = files?.type === 'agentSkills' ? 'lucide:sparkles' : 'lucide:folder-open'
      return files ? [{ key, name: files.name, icon, route, open: () => void router.push(route) }] : []
    }
    const rule = directory.loadBalancer[shortcut.slug]
    const host = rule?.hosts[shortcut.index]
    return rule && host ? [{ key, name: host, icon: serviceIcon(rule), route: null, open: () => openTab(serviceUrl(host, configStore.loadBalancer.value)) }] : []
  })
}

/**
 * Turns shortcuts naming integrations only, those of the configuration or of a project, into what the sidebar shows.
 * @param integrations The integrations they may name.
 * @param shortcuts The icons or lines.
 * @param projectSlug The project declaring the integrations, absent for those of the configuration.
 * @returns The shortcuts, in order, without those naming nothing.
 */
export function integrationShortcuts (integrations: IntegrationDefinition[], shortcuts: DirectoryShortcut[], projectSlug?: string): SidebarShortcut[] {
  return shortcuts.flatMap(shortcut => {
    const integration = shortcut.type === 'integration' ? integrations.find(item => item.slug === shortcut.slug) : undefined
    return integration ? [integrationShortcut(integration, projectSlug)] : []
  })
}

/**
 * Gives the shortcut doing what a directory does by default, a command starting as its main command.
 * @param projectSlug The project of the directory.
 * @param directory The directory.
 * @returns The shortcut, null when the directory declares no default action.
 */
export function defaultShortcut (projectSlug: string, directory: DirectoryDefinition): SidebarShortcut | null {
  const action = directory.defaultAction
  if (!action) {
    return null
  }
  const shortcut
    = action.shortcut.type === 'command'
      ? { key: 'default', name: directory.name, icon: 'lucide:play', route: null, open: () => startDefaultCommand(projectSlug, directory) }
      : directoryShortcuts(projectSlug, directory, [action.shortcut])[0]
  if (!shortcut) {
    return null
  }
  if (action.icon && action.icon !== 'own') {
    return { ...shortcut, icon: action.icon }
  }
  return action.shortcut.type === 'integration' && action.icon !== 'own' ? { ...shortcut, icon: GENERIC_INTEGRATION_ICON } : shortcut
}

/**
 * Opens a URL in a new tab of the browser.
 * @param url The URL.
 */
function openTab (url: string): void {
  window.open(url, '_blank', 'noopener')
}

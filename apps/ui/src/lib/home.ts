import type { RouteLocationRaw } from 'vue-router'
import {
  type BootstrapTaskPayload,
  type CertificatePayload,
  forgeCriteriaKeep,
  type ForgeEntry,
  type ForgeFilter,
  type ForgeKind,
  type HomeBlock,
  homeBlockShows,
  homeEntries,
  type HomeLink,
  type IntegrationDefinition,
  integrationKey,
  type ProjectDefinition
} from '@appsys-sas/devtool-shared'
import type { AgentPlace } from '@/lib/agents'
import { expiresWithin } from '@/lib/expiry'
import { forgeItemRoute } from '@/lib/forge'
import { integrationTabRoute, tabRoute } from '@/lib/git-page'
import { directoryServices, type DirectoryService } from '@/lib/services'
import { directoryShortcuts, integrationShortcut, type SidebarShortcut } from '@/lib/shortcuts'
import bootstrapStore from '@/stores/bootstrap'
import certificatesStore from '@/stores/certificates'
import type { CommandStreamStore } from '@/stores/command-stream'
import configStore from '@/stores/config'
import forgeItemsStore from '@/stores/forge-items'
import gitStore from '@/stores/git'

/** A command as the home page shows it. */
export interface HomeCommand {
  key: string
  stream: CommandStreamStore
  /** The names of its section and of its project, those it has. */
  place: string[]
  /** The first host its project serves, for its main command, null for none. */
  service: DirectoryService | null
}

/** Something asking for the attention of the person. */
export type HomeAlert = { key: string } & (
  | { type: 'failed' | 'outdated', command: HomeCommand }
  | { type: 'setup', task: BootstrapTaskPayload }
  | { type: 'certificate', certificate: CertificatePayload }
  | { type: 'warning', text: string }
)

/** A pull request or an issue as the home page shows it. */
export interface HomeItem {
  key: string
  entry: ForgeEntry
  integration: IntegrationDefinition
  /** The key of the integration, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** The name of its repository. */
  repository: string
  /** Its page in the devtool. */
  route: RouteLocationRaw
  /** Where an agent started on it works. */
  place: AgentPlace
}

/** A button of a block of links. */
export interface HomeLinkTarget {
  shortcut: SidebarShortcut
  /** Shown on hover: the address of an integration, or the command and its project. */
  title: string
  /** The address of an integration opened in a new tab, null for any other button. */
  url: string | null
}

/** The rows of a block of the same section, or kept by the same filter. */
export interface HomeGroup<Row> {
  key: string
  name: string
  rows: Row[]
}

/** A repository a block of pull requests or issues shows, and how the read of its items goes. */
export interface HomeRepository {
  /** Its address. */
  url: string
  name: string
  /** The integrations reading it. */
  keys: string[]
  /** When its items were last read, the oldest read of its integrations, null before any. */
  readAt: string | null
  /** Whether its items were never read yet. */
  unread: boolean
  /** Whether its items are being read. */
  reading: boolean
  /** Why its items could not be read last. */
  error: string | null
}

/** What a block of the home page shows now. */
export type HomeContent = { block: HomeBlock } & (
  | { type: 'attention', rows: HomeAlert[] }
  | { type: 'running', groups: HomeGroup<HomeCommand>[] }
  | { type: 'links', links: HomeLinkTarget[] }
  | { type: ForgeKind, groups: HomeGroup<HomeItem>[], repositories: HomeRepository[] }
)

/** An integration listing pull requests or issues, with what declares it. */
interface HomeForge {
  key: string
  integration: IntegrationDefinition
  /** The name of the project, section or repository declaring it. */
  name: string
  section: string | null
  project: string | null
  /** Where the agents started on its items work. */
  place: AgentPlace
  /**
   * Gives the page of an item while the Git page does not show its repository.
   * @param number The number of the item.
   * @returns The route.
   */
  routeOf: (number: number) => RouteLocationRaw
}

/**
 * Gives the section itself a section or its copy in a worktree is about.
 * @param projectSlug The slug of the section or of its copy, null outside any section.
 * @returns The slug of the section itself, null outside any section.
 */
function baseSection (projectSlug: string | null): string | null {
  return projectSlug === null ? null : configStore.projects.value?.[projectSlug]?.worktree?.base ?? projectSlug
}

/**
 * Lists the sections themselves, in the order of the sidebar.
 * @returns The sections, their copies in worktrees left out.
 */
function sectionsShown (): ProjectDefinition[] {
  return configStore.sidebar.value.sections.flatMap(slug => configStore.projects.value?.[slug] ?? [])
}

/**
 * Describes a command with its place.
 * @param stream The command.
 * @returns The command as the home page shows it.
 */
function homeCommand (stream: CommandStreamStore): HomeCommand {
  const section = stream.projectSlug === null ? undefined : configStore.projects.value?.[stream.projectSlug]
  const directory = stream.directorySlug === null ? undefined : section?.directories[stream.directorySlug]
  return {
    key: stream.slug,
    stream,
    place: [section?.name ?? stream.projectSlug, directory?.name ?? stream.directorySlug].filter(name => name !== null),
    service: stream.primary && directory ? directoryServices(directory)[0] ?? null : null
  }
}

/**
 * Lists the commands a block shows.
 * @param block The block.
 * @returns The commands, in the order they were started.
 */
function commandsOf (block: HomeBlock): CommandStreamStore[] {
  return configStore.commandStreams.value.filter(stream => homeBlockShows(block, baseSection(stream.projectSlug), stream.directorySlug))
}

/**
 * Lists what asks for the attention of the person: the commands that failed or run with old values, the entries of the
 * bootstrap to do or being done for the person, the certificates to renew, then the warnings of the configuration. What belongs to no project, such
 * as a certificate, always shows.
 * @param block The block.
 * @returns The rows.
 */
function alertsOf (block: HomeBlock): HomeAlert[] {
  return [
    ...commandsOf(block).flatMap((stream): HomeAlert[] => {
      const type = stream.status === 'ERROR' ? 'failed' : stream.status === 'RUNNING' && stream.outdated ? 'outdated' : null
      return type ? [{ key: `command:${stream.slug}`, type, command: homeCommand(stream) }] : []
    }),
    ...bootstrapStore.tasks.value
      .filter(task => task.status === 'todo' || (task.status === 'running' && task.attended))
      .filter(task => task.command === null || homeBlockShows(block, baseSection(task.command.projectSlug), task.command.directorySlug))
      .map((task): HomeAlert => ({ key: `setup:${task.slug}`, type: 'setup', task })),
    ...certificatesStore.items.value
      .filter(certificate => certificate.error !== null || (certificate.expiresAt !== null && expiresWithin(certificate.expiresAt, certificate.warnDays)))
      .map((certificate): HomeAlert => ({ key: `certificate:${certificate.name}`, type: 'certificate', certificate })),
    ...configStore.warnings.value.map((text, index): HomeAlert => ({ key: `warning:${index}`, type: 'warning', text }))
  ]
}

/**
 * Lists the commands running, by section in the order of the sidebar, those of no section last.
 * @param block The block.
 * @returns The sections with a command running.
 */
function runningOf (block: HomeBlock): HomeGroup<HomeCommand>[] {
  const running = commandsOf(block).filter(stream => stream.status === 'RUNNING')
  const known = sectionsShown().map(section => section.slug)
  const slugs = [...new Set([...known, ...running.map(stream => baseSection(stream.projectSlug)).filter(slug => slug !== null)])]
  return [...slugs, null].flatMap(slug => {
    const rows = running.filter(stream => baseSection(stream.projectSlug) === slug).map(homeCommand)
    const name = slug === null ? 'Other terminals' : configStore.projects.value?.[slug]?.name || slug
    return rows.length ? [{ key: slug ?? '', name, rows }] : []
  })
}

/**
 * Gives the buttons of a block of links, commands of the same name followed by their project.
 * @param links The integrations and commands, null for every integration of the configuration.
 * @returns The buttons, those naming nothing left out.
 */
function linksOf (links: HomeLink[] | null): HomeLinkTarget[] {
  const integrations = configStore.integrations.value
  const targets = (links ?? integrations.map((integration): HomeLink => ({ type: 'integration', slug: integration.slug }))).flatMap((link): (HomeLinkTarget & { project: string | null })[] => {
    if (link.type === 'integration') {
      return integrations.filter(integration => integration.slug === link.slug).map(integration => {
        const shortcut = integrationShortcut(integration)
        return { shortcut, project: null, title: integration.url, url: shortcut.route ? null : integration.url }
      })
    }
    const directory = configStore.projects.value?.[link.projectSlug]?.directories[link.directorySlug]
    const project = directory ? directory.name || directory.slug : ''
    return directory ? directoryShortcuts(link.projectSlug, directory, [{ type: 'command', slug: link.slug, index: 0 }]).map(shortcut => ({ shortcut, project, title: `${shortcut.name} (${project})`, url: null })) : []
  })
  const names = targets.map(target => target.shortcut.name)
  return targets.map(({ shortcut, project, title, url }) => {
    const shared = project !== null && names.filter(name => name === shortcut.name).length > 1
    return { shortcut: shared ? { ...shortcut, name: title } : shortcut, title, url }
  })
}

/**
 * Lists the integrations of a kind a block shows: those of the sections and projects in the order of the sidebar, then
 * those of the repositories the Git page adds.
 * @param block The block.
 * @param kind What the integrations list.
 * @returns The integrations.
 */
function forgesOf (block: HomeBlock, kind: ForgeKind): HomeForge[] {
  const declared = sectionsShown().flatMap(section => [
    { name: section.name || section.slug, project: null, path: section.path, integrations: section.integrations },
    ...Object.values(section.directories).map(directory => ({ name: directory.name || directory.slug, project: directory.slug, path: directory.path, integrations: directory.integrations }))
  ].flatMap(({ name, project, path, integrations }) => integrations.map((integration): HomeForge => ({
    key: integrationKey(section.slug, project, integration.slug),
    integration,
    name,
    section: section.slug,
    project,
    place: { projectSlug: section.slug, directorySlug: project, path },
    routeOf: number => forgeItemRoute(section.slug, project, integration.slug, number)
  }))))
  const added = (gitStore.repositories.value ?? []).flatMap(repository => repository.integrations
    .filter(entry => entry.place.projectSlug === null)
    .map((entry): HomeForge => ({
      key: entry.key,
      integration: entry.integration,
      name: repository.name,
      section: null,
      project: null,
      place: { ...entry.place, repository: repository.id },
      routeOf: number => tabRoute(repository.id, kind === 'issues' ? 'issues' : 'pulls', number)
    })))
  return [...declared, ...added].filter(forge => forge.integration.type === kind && homeBlockShows(block, forge.section, forge.project))
}

/**
 * Gives the address naming the repository of an integration, the same however it is written.
 * @param forge The integration.
 * @returns The address.
 */
function repositoryUrl (forge: HomeForge): string {
  return forge.integration.url.replace(/\/+$/, '').toLowerCase()
}

/**
 * Lists the pull requests or issues a block shows by the filter keeping them, each once under the first one whatever
 * the number of integrations giving it, as it changed last, the last changed first.
 * @param forges The integrations the block shows.
 * @param filters The filters of the block.
 * @returns The filters keeping an item, in their order.
 */
function itemsOf (forges: HomeForge[], filters: ForgeFilter[]): HomeGroup<HomeItem>[] {
  const names = new Map([...forges].reverse().map(forge => [repositoryUrl(forge), forge.name]))
  const items = forges.flatMap(({ key, integration, place, routeOf }, index) => {
    const state = forgeItemsStore.get(key)
    const url = repositoryUrl(forges[index])
    return (state ? homeEntries(state) : []).map((entry): HomeItem => {
      const { number } = entry.item
      return { key: `${url}#${number}`, entry, integration, forgeKey: key, repository: names.get(url) ?? '', place, route: integrationTabRoute(key, number) ?? routeOf(number) }
    })
  })
  const changedAt = (item: HomeItem): number => Date.parse(item.entry.item.updatedAt)
  const latest = new Map<string, number>()
  items.forEach(item => latest.set(item.key, Math.max(latest.get(item.key) ?? 0, changedAt(item))))
  const shown = new Set<string>()
  return filters.flatMap(filter => {
    const rows = items.filter(item => {
      const kept = !shown.has(item.key) && changedAt(item) === latest.get(item.key) && forgeCriteriaKeep(filter.criteria, item.entry)
      if (kept) {
        shown.add(item.key)
      }
      return kept
    })
    return rows.length ? [{ key: filter.slug, name: filter.name, rows: rows.sort((left, right) => changedAt(right) - changedAt(left)) }] : []
  })
}

/**
 * Tells how the read of each repository of a block goes.
 * @param forges The integrations the block shows.
 * @returns The repositories, each once whatever the number of integrations reading it.
 */
function repositoriesOf (forges: HomeForge[]): HomeRepository[] {
  return [...new Set(forges.map(repositoryUrl))].map(url => {
    const own = forges.filter(forge => repositoryUrl(forge) === url)
    const states = own.map(forge => forgeItemsStore.get(forge.key))
    const error = states.find(state => state?.homeError)?.homeError ?? null
    const readAt = states.flatMap(state => state?.updatedAt ?? []).sort()[0] ?? null
    return { url, name: own[0].name, keys: own.map(forge => forge.key), readAt, unread: error === null && readAt === null, reading: states.some(state => state?.loading), error }
  })
}

/**
 * Gives what a block of the home page shows now.
 * @param block The block.
 * @returns Its content, null when it has nothing to show, or no repository for one of pull requests or issues.
 */
export function homeContent (block: HomeBlock): HomeContent | null {
  if (block.type === 'pullRequests' || block.type === 'issues') {
    const forges = forgesOf(block, block.type)
    return forges.length ? { block, type: block.type, groups: itemsOf(forges, block.filters), repositories: repositoriesOf(forges) } : null
  }
  if (block.type === 'links') {
    const links = linksOf(block.links)
    return links.length ? { block, type: block.type, links } : null
  }
  if (block.type === 'running') {
    const groups = runningOf(block)
    return groups.length ? { block, type: block.type, groups } : null
  }
  const rows = alertsOf(block)
  return rows.length ? { block, type: block.type, rows } : null
}

/**
 * Lists the blocks taking the width of the page: those of size `full`, and those of size `half` with no other one
 * right after or before to share the row with.
 * @param blocks The blocks shown, in order.
 * @returns Their slugs.
 */
export function wideBlocks (blocks: Pick<HomeBlock, 'slug' | 'size'>[]): Set<string> {
  const wide = new Set<string>()
  for (let index = 0; index < blocks.length; index += 1) {
    if (blocks[index].size === 'half' && blocks[index + 1]?.size === 'half') {
      index += 1
    } else {
      wide.add(blocks[index].slug)
    }
  }
  return wide
}

/** What the blocks of the page show of what the settings of the server hold too. */
export interface HomeShown {
  /** The integrations of the configuration, by slug. */
  integrations: ReadonlySet<string>
  /** The entries of the bootstrap, by slug. */
  tasks: ReadonlySet<string>
  /** The certificates, by name. */
  certificates: ReadonlySet<string>
  /** The warnings of the configuration. */
  warnings: ReadonlySet<string>
}

/**
 * Tells what the blocks of the page show of what the settings of the server hold too, the rows a block keeps behind its
 * limit left out.
 * @param contents What the blocks hold.
 * @param expanded The blocks showing the rows past their limit, by slug.
 * @returns What they show.
 */
export function homeShown (contents: HomeContent[], expanded: readonly string[]): HomeShown {
  const alerts = contents.flatMap(content => (content.type === 'attention' ? content.rows.slice(0, expanded.includes(content.block.slug) ? undefined : content.block.limit ?? undefined) : []))
  const links = contents.flatMap(content => (content.type === 'links' ? content.links.map(link => link.shortcut.key) : []))
  return {
    integrations: new Set(configStore.integrations.value.map(integration => integration.slug).filter(slug => links.includes(`integration:${slug}`))),
    tasks: new Set(alerts.flatMap(alert => (alert.type === 'setup' ? [alert.task.slug] : []))),
    certificates: new Set(alerts.flatMap(alert => (alert.type === 'certificate' ? [alert.certificate.name] : []))),
    warnings: new Set(alerts.flatMap(alert => (alert.type === 'warning' ? [alert.text] : [])))
  }
}

/**
 * Keeps the first rows of groups, the groups left without a row dropped.
 * @param groups The groups.
 * @param limit How many rows are kept in all, null for every row.
 * @returns The groups.
 */
export function limitGroups<Row> (groups: HomeGroup<Row>[], limit: number | null): HomeGroup<Row>[] {
  if (limit === null) {
    return groups
  }
  let left = limit
  return groups.flatMap(group => {
    const rows = group.rows.slice(0, left)
    left -= rows.length
    return rows.length ? [{ ...group, rows }] : []
  })
}

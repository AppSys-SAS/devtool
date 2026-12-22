import type { ForgeKind, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import gitStore from '@/stores/git'

/** A tab of a repository of the Git page. */
export interface GitPageTab {
  /** Its name in the address. */
  name: string
  label: string
  /** The kind of the integration it needs, null for a tab read with git. */
  kind: ForgeKind | null
  /** Whether it lists the items of that integration. */
  items: boolean
}

/** The page of a repository, or of one of its tabs. */
export interface GitPageRoute {
  name: 'git'
  params: Record<string, string>
  query?: Record<string, string>
}

/** The tabs of a repository, in the order shown. */
const GIT_PAGE_TABS: readonly GitPageTab[] = [
  { name: 'checkouts', label: 'Checkouts', kind: null, items: false },
  { name: 'stash', label: 'Stash', kind: null, items: false },
  { name: 'tree', label: 'Tree', kind: null, items: false },
  { name: 'branches', label: 'Branches', kind: null, items: false },
  { name: 'pulls', label: 'Pull requests', kind: 'pullRequests', items: true },
  { name: 'issues', label: 'Issues', kind: 'issues', items: true },
  { name: 'pipelines', label: 'Pipelines', kind: 'pullRequests', items: false }
]

/**
 * Lists the tabs a repository has: those read with git unless it is limited, and those of its integrations.
 * @param repository The repository.
 * @returns The tabs, in the order shown.
 */
export function repositoryTabs (repository: GitRepositoryPayload): GitPageTab[] {
  return GIT_PAGE_TABS.filter(({ kind }) => (kind ? repository.integrations.some(entry => entry.integration.type === kind) : !repository.limited))
}

/**
 * Gives the page of a tab of a repository, or of an item of its forge tab.
 * @param repository The identifier of the repository.
 * @param tab The name of the tab.
 * @param number The number of the item, none for the tab itself.
 * @returns The route.
 */
export function tabRoute (repository: string, tab: string, number?: number): GitPageRoute {
  return { name: 'git', params: { repository, tab, ...(number === undefined ? {} : { number: String(number) }) } }
}

/**
 * Gives the page of the pipelines of a branch of a repository.
 * @param repository The identifier of the repository.
 * @param branch The branch on the forge.
 * @returns The route.
 */
export function branchPipelinesRoute (repository: string, branch: string): GitPageRoute {
  return { ...tabRoute(repository, 'pipelines'), query: { branch } }
}

/**
 * Gives the tab of the Git page listing the items of an integration, or the page of one of them.
 * @param key The integration, `<section>[/<project>]/<slug>`.
 * @param number The number of the item, none for the list.
 * @returns The route, null when no repository of the page shows the integration, or before they are read.
 */
export function integrationTabRoute (key: string, number?: number): GitPageRoute | null {
  const repository = gitStore.repositoryShowing(key)
  const kind = repository?.integrations.find(entry => entry.key === key)?.integration.type
  const tab = GIT_PAGE_TABS.find(entry => entry.items && entry.kind === kind)
  return repository && tab && !repository.missing && repository.error === null ? tabRoute(repository.id, tab.name, number) : null
}

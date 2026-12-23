import type { Component } from 'vue'
import type { LocationQuery, LocationQueryValue, RouteLocationRaw } from 'vue-router'
import { Ban, Circle, CircleArrowRight, CircleCheck, CircleDashed, Contrast, CircleDot, CircleMinus, CirclePlay, CircleSlash, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, LoaderCircle, Play, RotateCcw, RotateCw } from '@lucide/vue'
import type { AgentDefinition, ForgeAgentAction, ForgeChangesTarget, ForgeCheckState, ForgeEntry, ForgeFindingSeverity, ForgeIssueStatusState, ForgeItemState, ForgeJob, ForgeJobOperation, ForgeKind, ForgeListQuery, ForgePersonFilter, ForgePipelineOperation, ForgeTarget } from '@appsys-sas/devtool-shared'
import { agentPrompt, DEFAULT_FORGE_LIST_QUERY, forgeListQuery } from '@appsys-sas/devtool-shared'
import { type AgentPlace, startAgent } from '@/lib/agents'

const OPEN_CLASS = 'text-emerald-600'
const MERGED_CLASS = 'text-violet-600'

/** The icon, color and title of each state of the checks of a pull request. */
export const PULL_REQUEST_CHECKS = {
  success: { icon: CircleCheck, class: 'text-emerald-600', title: 'Checks passed' },
  pending: { icon: LoaderCircle, class: 'text-amber-500', title: 'Checks running' },
  failure: { icon: CircleX, class: 'text-destructive', title: 'Checks failed' }
} as const

/** The words and color of each severity of a finding of a security scan or of the analysis of the code. */
export const FORGE_SEVERITIES: Record<ForgeFindingSeverity, { label: string, class: string }> = {
  critical: { label: 'Critical', class: 'border-red-600/40 bg-red-600/10 text-red-700 dark:text-red-400' },
  high: { label: 'High', class: 'border-orange-600/40 bg-orange-600/10 text-orange-700 dark:text-orange-400' },
  medium: { label: 'Medium', class: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  low: { label: 'Low', class: 'border-sky-600/40 bg-sky-600/10 text-sky-700 dark:text-sky-400' },
  info: { label: 'Info', class: 'text-muted-foreground' },
  unknown: { label: 'Unknown', class: 'text-muted-foreground' }
}

/** The words and icon of each operation on a job or on a pipeline as a whole. */
const OPERATIONS: Record<ForgeJobOperation | ForgePipelineOperation, { job: string, pipeline: string, icon: Component }> = {
  retry: { job: 'Retry', pipeline: 'Retry failed jobs', icon: RotateCw },
  rerun: { job: 'Run again', pipeline: 'Re-run all jobs', icon: RotateCcw },
  play: { job: 'Run', pipeline: 'Run', icon: Play },
  cancel: { job: 'Cancel', pipeline: 'Cancel pipeline', icon: Ban }
}

/**
 * Gives the words and icon of an operation on a job or on a pipeline, a job that passed being run again rather than
 * retried.
 * @param operation The operation.
 * @param job The job acted on, null for the pipeline as a whole.
 * @returns The words and the icon.
 */
export function forgeOperation (operation: ForgeJobOperation | ForgePipelineOperation, job: ForgeJob | null): { label: string, icon: Component } {
  const entry = OPERATIONS[operation]
  if (!job) {
    return { label: entry.pipeline, icon: entry.icon }
  }
  return operation === 'retry' && job.state === 'success' ? { label: OPERATIONS.rerun.job, icon: OPERATIONS.rerun.icon } : { label: entry.job, icon: entry.icon }
}

/** The icon of a status of an issue, by where an issue in it stands. */
export const FORGE_STATUS_ICONS: Record<ForgeIssueStatusState, Component> = {
  triage: CircleDashed,
  toDo: Circle,
  inProgress: Contrast,
  done: CircleCheck,
  canceled: CircleSlash
}

/** What the timeline of an item shows: everything, the comments and reviews only, or the other events only. */
export type ForgeActivityFilter = 'all' | 'comments' | 'history'

/** The icon, color and words of each state of a pipeline, a job or a check. */
export const FORGE_CHECK_STATES: Record<ForgeCheckState, { icon: Component, class: string, label: string }> = {
  success: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-500', label: 'Passed' },
  failure: { icon: CircleX, class: 'text-destructive', label: 'Failed' },
  running: { icon: LoaderCircle, class: 'animate-spin text-sky-600 dark:text-sky-400', label: 'Running' },
  pending: { icon: CircleDashed, class: 'text-amber-500', label: 'Pending' },
  canceled: { icon: CircleSlash, class: 'text-muted-foreground', label: 'Canceled' },
  skipped: { icon: CircleArrowRight, class: 'text-muted-foreground', label: 'Skipped' },
  manual: { icon: CirclePlay, class: 'text-muted-foreground', label: 'Manual' },
  neutral: { icon: CircleMinus, class: 'text-muted-foreground', label: 'Neutral' }
}

/** The label and badge class of each state of the reviews of a pull request. */
export const PULL_REQUEST_REVIEWS = {
  approved: { label: 'Approved', class: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  changesRequested: { label: 'Changes requested', class: 'border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400' },
  required: { label: 'Review required', class: '' }
} as const

/**
 * Gives the icon of an item, telling its kind and state, and the class of its color.
 * @param entry The item.
 * @returns The icon and its class.
 */
export function forgeItemIcon (entry: ForgeEntry): { icon: Component, class: string } {
  const icon = forgeReferenceIcon(entry.kind, entry.item.state)
  return entry.kind === 'pullRequests' && entry.item.state === 'open' && entry.item.draft ? { ...icon, class: 'text-muted-foreground' } : icon
}

/**
 * Gives the icon of a pull request or an issue of a kind and state, and the class of its color.
 * @param kind What the item is.
 * @param state Where it stands.
 * @returns The icon and its class.
 */
export function forgeReferenceIcon (kind: ForgeKind, state: ForgeItemState): { icon: Component, class: string } {
  if (kind === 'issues') {
    return state === 'open' ? { icon: CircleDot, class: OPEN_CLASS } : { icon: CircleCheck, class: MERGED_CLASS }
  }
  if (state === 'merged') {
    return { icon: GitMerge, class: MERGED_CLASS }
  }
  return state === 'closed' ? { icon: GitPullRequestClosed, class: 'text-destructive' } : { icon: GitPullRequest, class: OPEN_CLASS }
}

/** The keys of the query of the address of a list that tell what its items match: its tab, then the filters added. */
export const FORGE_LIST_ROUTE_KEYS = ['tab', 'q', 'author', 'assignee', 'reviewer', 'label', 'milestone', 'draft', 'sort'] as const

/**
 * Writes a person a list filters on in the address of the list, `-` marking a person left out.
 * @param filter The person.
 * @returns The value, undefined when the list does not filter on a person.
 */
function personValue (filter: ForgePersonFilter | null): string | undefined {
  return filter ? `${filter.exclude ? '-' : ''}${filter.username}` : undefined
}

/**
 * Reads a person a list filters on from the address of the list.
 * @param value The value.
 * @returns The person, null when the address names none.
 */
function personOf (value: LocationQueryValue | LocationQueryValue[] | undefined): ForgePersonFilter | null {
  const text = firstValue(value)
  return text ? { username: text.replace(/^-/, ''), exclude: text.startsWith('-') } : null
}

/**
 * Gives the first value of a key of the query of an address.
 * @param value The values of the key.
 * @returns The first value, null when there is none.
 */
function firstValue (value: LocationQueryValue | LocationQueryValue[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null
}

/**
 * Writes the filters added to a tab of a list in the query of the address of the list, those not set left out.
 * @param query The filters added and the order, its state ignored.
 * @returns The keys of {@link FORGE_LIST_ROUTE_KEYS} the filters set, the tab aside.
 */
export function forgeListRouteQuery (query: ForgeListQuery): Record<string, string | string[]> {
  const entries: Record<string, string | string[] | undefined> = {
    q: query.search || undefined,
    author: personValue(query.author),
    assignee: personValue(query.assignee),
    reviewer: personValue(query.reviewer),
    label: query.labels.length ? [...query.labels] : undefined,
    milestone: query.milestone ?? undefined,
    draft: query.draft === null ? undefined : String(query.draft),
    sort: query.sort === DEFAULT_FORGE_LIST_QUERY.sort ? undefined : query.sort
  }
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, string | string[]] => entry[1] !== undefined))
}

/**
 * Reads the filters added to the tab of a list from the query of the address of the list.
 * @param route The query of the address.
 * @param kind What the list shows.
 * @returns The filters added and the order, those not set at their default, the state at its default.
 */
export function forgeListQueryOfRoute (route: LocationQuery, kind: ForgeKind): ForgeListQuery {
  const labels = route.label === undefined ? [] : [route.label].flat()
  const draft = firstValue(route.draft)
  return forgeListQuery({
    search: firstValue(route.q) ?? undefined,
    author: personOf(route.author),
    assignee: personOf(route.assignee),
    reviewer: personOf(route.reviewer),
    labels,
    milestone: firstValue(route.milestone) ?? undefined,
    draft: draft === 'true' ? true : draft === 'false' ? false : null,
    sort: firstValue(route.sort) ?? undefined
  }, kind)
}

/**
 * Adds filters to the query of a tab of a list: the words searched and the people replace those of the tab, the labels
 * join them, the order is that of the filters added.
 * @param tab What the items of the tab match.
 * @param added The filters added, those not set at their default.
 * @returns What the items shown match.
 */
export function forgeTabQuery (tab: ForgeListQuery, added: ForgeListQuery): ForgeListQuery {
  return {
    state: tab.state,
    search: added.search || tab.search,
    author: added.author ?? tab.author,
    assignee: added.assignee ?? tab.assignee,
    reviewer: added.reviewer ?? tab.reviewer,
    labels: [...new Set([...tab.labels, ...added.labels])],
    milestone: added.milestone ?? tab.milestone,
    draft: added.draft ?? tab.draft,
    sort: added.sort
  }
}

/** Where a link of a forge leads in the devtool: a pull request or an issue of the repository, or one of its commits. */
export type ForgeLink = (
  | { type: 'item', kind: ForgeKind, number: number }
  | { type: 'commit', sha: string }
  | { type: 'changes', number: number | null, target: ForgeChangesTarget }
)

/** The paths of the pages of a repository the devtool shows, after the address of the repository. */
const FORGE_PATHS: [RegExp, (found: RegExpExecArray) => ForgeLink][] = [
  [
    /^\/(?:-\/)?merge_requests\/(\d+)\/diffs\?(?:[^#]*&)?diff_id=(\d+)(?:[^#]*&start_sha=([\da-f]{7,64}))?/,
    found => ({ type: 'changes', number: Number(found[1]), target: { type: 'version', version: found[2], from: found[3] ?? null } })
  ],
  [
    /^\/(?:-\/)?merge_requests\/(\d+)\/diffs\?(?:[^#]*&)?start_sha=([\da-f]{7,64})&diff_id=(\d+)/,
    found => ({ type: 'changes', number: Number(found[1]), target: { type: 'version', version: found[3], from: found[2] } })
  ],
  [
    /^\/pull\/(\d+)\/files\/([\da-f]{7,64})\.\.([\da-f]{7,64})/,
    found => ({ type: 'changes', number: Number(found[1]), target: { type: 'range', from: found[2], to: found[3] } })
  ],
  [/^\/(?:-\/)?compare\/([\da-f]{7,64})\.{2,3}([\da-f]{7,64})(?:[/?#]|$)/, found => ({ type: 'changes', number: null, target: { type: 'range', from: found[1], to: found[2] } })],
  [/^\/(?:-\/)?(?:merge_requests|pull)\/\d+\/(?:diffs\?commit_id=|commits\/)([\da-f]{7,64})/, found => ({ type: 'commit', sha: found[1] })],
  [/^\/(?:-\/)?commits?\/([\da-f]{7,64})(?:[/?#]|$)/, found => ({ type: 'commit', sha: found[1] })],
  [/^\/(?:-\/)?(?:merge_requests|pull)\/(\d+)(?:[/?#]|$)/, found => ({ type: 'item', kind: 'pullRequests', number: Number(found[1]) })],
  [/^\/(?:-\/)?(?:issues|work_items)\/(\d+)(?:[/?#]|$)/, found => ({ type: 'item', kind: 'issues', number: Number(found[1]) })]
]

/**
 * Tells where a link of a forge leads in the devtool, when it leads to a page of the repository the devtool shows.
 * @param href The address of the link.
 * @param repositoryUrl The address of the repository on the forge.
 * @returns Where it leads, null for any other address.
 */
export function forgeLink (href: string, repositoryUrl: string): ForgeLink | null {
  const base = repositoryUrl.replace(/\/+$/, '')
  if (!href.startsWith(`${base}/`)) {
    return null
  }
  const rest = href.slice(base.length)
  for (const [pattern, read] of FORGE_PATHS) {
    const found = pattern.exec(rest)
    if (found) {
      return read(found)
    }
  }
  return null
}

/**
 * The address of a repository, at the start of the address of a pull request, an issue or a commit it holds: no file
 * of a repository, whose own path may read as one of them.
 */
const REPOSITORY_OF_PAGE = /^https?:\/\/[^/?#]+((?:\/(?!(?:-|blob|blame|raw|tree)\/)[^/?#]+){2,}?)(?=\/(?:-\/)?(?:merge_requests|pull|issues|work_items|commits?)\/[\da-f])/

/**
 * Tells which pull request, issue or commit a link of a forge leads to, in any repository.
 * @param href The address of the link.
 * @returns The address of its repository and what the link leads to, null for any other address.
 */
export function forgeTarget (href: string): { repositoryUrl: string, target: ForgeTarget } | null {
  const found = REPOSITORY_OF_PAGE.exec(href)
  const link = found && forgeLink(href, found[0])
  if (!link || link.type === 'changes') {
    return null
  }
  const path = found[1].slice(1)
  return {
    repositoryUrl: found[0],
    target: link.type === 'commit' ? { path, kind: 'commits', id: link.sha } : { path, kind: link.kind, id: String(link.number) }
  }
}

/**
 * Writes the reference of a pull request, an issue or a commit as its forge writes it in a text of a repository: after
 * the path of its own repository when it is another one, its name alone in the same group of GitLab.
 * @param provider The name of the forge.
 * @param target The pull request, the issue or the commit.
 * @param from The path of the repository the text is in.
 * @returns The reference, such as `#12`, `shop#12` or `acme/shop@1a2b3c4`.
 */
export function forgeTargetReference (provider: string | null | undefined, target: ForgeTarget, from: string): string {
  const own = target.kind === 'commits' ? target.id.slice(0, 7) : forgeItemReference(provider, target.kind, Number(target.id))
  if (target.path.toLowerCase() === from.toLowerCase()) {
    return own
  }
  const group = from.slice(0, from.lastIndexOf('/') + 1)
  const name = target.path.slice(group.length)
  const near = provider === 'gitlab' && group !== '' && target.path.startsWith(group) && !name.includes('/')
  return `${near ? name : target.path}${target.kind === 'commits' ? '@' : ''}${own}`
}

/**
 * Carries what a list shows into the address of another page, so that a link back to the list shows it the same.
 * @param location The address of the other page.
 * @param query The query of the address of the list.
 * @returns The address, with the keys of {@link FORGE_LIST_ROUTE_KEYS} the list sets.
 */
export function withListQuery (location: RouteLocationRaw, query: LocationQuery): RouteLocationRaw {
  if (typeof location === 'string') {
    return location
  }
  const kept = Object.fromEntries(Object.entries(query).filter(([name]) => (FORGE_LIST_ROUTE_KEYS as readonly string[]).includes(name)))
  return { ...location, query: { ...location.query, ...kept } }
}

/**
 * Gives the reference a forge keeps in the repository of the last commit of a pull request, even of a fork.
 * @param provider The name of the forge.
 * @param number The number of the pull request.
 * @returns The reference, such as `refs/merge-requests/12/head` on GitLab or `refs/pull/12/head` elsewhere.
 */
export function forgeRequestRef (provider: string | null | undefined, number: number): string {
  return provider === 'gitlab' ? `refs/merge-requests/${number}/head` : `refs/pull/${number}/head`
}

/**
 * Writes the reference of an item as its forge writes it: `!` before the number of a merge request of GitLab, `#`
 * otherwise.
 * @param provider The name of the forge.
 * @param kind What the item is.
 * @param number Its number.
 * @returns The reference.
 */
export function forgeItemReference (provider: string | null | undefined, kind: ForgeKind, number: number): string {
  return `${provider === 'gitlab' && kind === 'pullRequests' ? '!' : '#'}${number}`
}

/**
 * Gives the colors a label is drawn in: its own color behind a text dark or light enough to be read on it.
 * @param color The color of the label, `#rrggbb`.
 * @returns The colors, null when the label has none.
 */
export function forgeLabelColors (color: string | null): { background: string, color: string } | null {
  const found = color ? /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color) : null
  if (!found || !color) {
    return null
  }
  const [red, green, blue] = found.slice(1).map(part => Number.parseInt(part, 16))
  return { background: color, color: (red * 299 + green * 587 + blue * 114) / 1000 >= 140 ? '#1f2328' : '#ffffff' }
}

/**
 * Splits a scoped label of GitLab, `scope::value`, into its scope and its value.
 * @param name The name of the label.
 * @returns The scope and the value, null for a label without scope.
 */
export function forgeLabelScope (name: string): { scope: string, value: string } | null {
  const at = name.lastIndexOf('::')
  return at > 0 && at < name.length - 2 ? { scope: name.slice(0, at), value: name.slice(at + 2) } : null
}

/**
 * Gives the page of a file on the forge, as a commit holds it.
 * @param baseUrl The address of the repository on the forge.
 * @param provider The name of the forge.
 * @param commit The commit.
 * @param path The path of the file in the repository.
 * @returns Its address.
 */
export function forgeFileUrl (baseUrl: string, provider: string | null, commit: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${provider === 'gitlab' ? '-/blob' : 'blob'}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * Gives the page of an item of an integration.
 * @param projectSlug The section declaring the integration, or holding the project declaring it.
 * @param directorySlug The project declaring it, null for the section.
 * @param integration The slug of the integration.
 * @param number The number of the item.
 * @returns The route of its page.
 */
export function forgeItemRoute (projectSlug: string, directorySlug: string | null, integration: string, number: number): RouteLocationRaw {
  const params = { projectSlug, integration, number: String(number) }
  return directorySlug ? { name: 'directory-integration-item', params: { ...params, directorySlug } } : { name: 'project-integration-item', params }
}

/**
 * Starts an action of an agent on an item of an integration, with the prompt of the action.
 * @param place Where the agent works.
 * @param entry The item.
 * @param action What the agent does.
 * @param agent The agent.
 */
export function startForgeAction (place: AgentPlace, entry: ForgeEntry, action: ForgeAgentAction, agent: AgentDefinition): void {
  startAgent(agent, place, agentPrompt(action.prompt, entry), `${action.name} #${entry.item.number}`)
}

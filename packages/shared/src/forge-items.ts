import { replaceVariables } from './command-args.js'
import type { AgentDefinition, ForgeAgentAction, ForgeCriteria, ForgeFilter, ForgeItemBase, ForgeItemsPayload, ForgeItemState, ForgeKind, ForgeListQuery, ForgeListSort, ForgeListState, ForgePersonFilter, ForgePipelineTarget, IssuePayload, PullRequestPayload } from './types.js'

/** How many entries a page of a list read when asked for holds. */
export const LIST_PAGE_SIZE = 30

/** The states the items of each kind may be in. */
export const FORGE_ITEM_STATES: Record<ForgeKind, readonly ForgeItemState[]> = {
  pullRequests: ['open', 'closed', 'merged'],
  issues: ['open', 'closed']
}

/** The criteria every open item matches, those a filter or an action declaring none has. */
export const OPEN_ITEMS: ForgeCriteria = { states: ['open'], labels: [], author: null, reviewer: null, assignee: null, draft: null }

/** The tabs of the list of the items of each kind when the integration declares none. */
export const DEFAULT_FORGE_FILTERS: Record<ForgeKind, readonly ForgeFilter[]> = {
  pullRequests: [
    { slug: 'open', name: 'Open', badge: false, criteria: OPEN_ITEMS },
    { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged'] } },
    { slug: 'closed', name: 'Closed', badge: false, criteria: { ...OPEN_ITEMS, states: ['closed'] } },
    { slug: 'all', name: 'All', badge: false, criteria: { ...OPEN_ITEMS, states: ['open', 'merged', 'closed'] } },
    { slug: 'mine', name: 'Mine', badge: false, criteria: { ...OPEN_ITEMS, author: true } },
    { slug: 'review-requested', name: 'Review requested', badge: true, criteria: { ...OPEN_ITEMS, reviewer: true } }
  ],
  issues: [
    { slug: 'open', name: 'Open', badge: false, criteria: OPEN_ITEMS },
    { slug: 'closed', name: 'Closed', badge: false, criteria: { ...OPEN_ITEMS, states: ['closed'] } },
    { slug: 'all', name: 'All', badge: false, criteria: { ...OPEN_ITEMS, states: ['open', 'closed'] } },
    { slug: 'assigned', name: 'Assigned', badge: true, criteria: { ...OPEN_ITEMS, assignee: true } },
    { slug: 'mine', name: 'Mine', badge: false, criteria: { ...OPEN_ITEMS, author: true } }
  ]
}

/** The actions of agents on the items of each kind when the devtool settings declare none. */
export const DEFAULT_AGENT_ACTIONS: Record<ForgeKind, readonly ForgeAgentAction[]> = {
  pullRequests: [
    {
      slug: 'review',
      name: 'Review',
      icon: 'lucide:sparkles',
      prompt:
        'Review the pull request %{ADT:PR_URL} (#%{ADT:PR_NUMBER} "%{ADT:PR_TITLE}", %{ADT:PR_BRANCH} into %{ADT:PR_BASE}). '
        + 'Read its changes without checking out its branch, then list the problems you find by file and line, the most severe first.',
      criteria: OPEN_ITEMS
    },
    {
      slug: 'fix',
      name: 'Fix',
      icon: 'lucide:wrench',
      prompt:
        'Fix the pull request %{ADT:PR_URL} (#%{ADT:PR_NUMBER} "%{ADT:PR_TITLE}", %{ADT:PR_BRANCH} into %{ADT:PR_BASE}). '
        + 'Check out its branch, read its unresolved review threads and comments, fix what they ask, run the tests and review your changes, '
        + 'then summarize what changed for each thread. Do not commit: ask whether to commit.',
      criteria: OPEN_ITEMS
    }
  ],
  issues: [
    {
      slug: 'analyze',
      name: 'Analyze',
      icon: 'lucide:search',
      prompt:
        'Analyze the issue %{ADT:ISSUE_URL} (#%{ADT:ISSUE_NUMBER} "%{ADT:ISSUE_TITLE}"). Read it and its comments, find the code involved, '
        + 'then explain the cause and propose a plan to solve it. Do not change any file.',
      criteria: OPEN_ITEMS
    },
    {
      slug: 'fix',
      name: 'Fix',
      icon: 'lucide:wrench',
      prompt:
        'Fix the issue %{ADT:ISSUE_URL} (#%{ADT:ISSUE_NUMBER} "%{ADT:ISSUE_TITLE}"). Read it and its comments, create a branch named after it, '
        + 'implement and test the fix, then summarize what changed.',
      criteria: OPEN_ITEMS
    }
  ]
}

/** An item of a forge with its kind. */
export type ForgeEntry = { kind: 'pullRequests', item: PullRequestPayload } | { kind: 'issues', item: IssuePayload }

/**
 * Tells whether an item matches criteria: its state, all its labels, and the person as its author,
 * reviewer or assignee and its draft when they are asked for.
 * @param criteria The criteria.
 * @param entry The item.
 * @returns Whether it matches every criterion.
 */
export function forgeCriteriaKeep (criteria: ForgeCriteria, entry: ForgeEntry): boolean {
  const { item } = entry
  const pullRequest = entry.kind === 'pullRequests' ? entry.item : null
  return (
    criteria.states.includes(item.state)
    && criteria.labels.every(name => item.labels.some(label => label.name === name))
    && (criteria.author === null || criteria.author === item.mine)
    && (criteria.reviewer === null || criteria.reviewer === (pullRequest?.reviewRequested ?? false))
    && (criteria.assignee === null || criteria.assignee === item.assigned)
    && (criteria.draft === null || criteria.draft === (pullRequest?.draft ?? false))
  )
}

/** The query of a list showing every open item, the newest first, as the forges show them by default. */
export const DEFAULT_FORGE_LIST_QUERY: ForgeListQuery = { state: 'open', search: '', author: null, assignee: null, reviewer: null, labels: [], milestone: null, draft: null, sort: 'createdDesc' }

/** The states a list of each kind shows, in the order of its tabs. */
export const FORGE_LIST_STATES: Record<ForgeKind, readonly ForgeListState[]> = { pullRequests: ['open', 'merged', 'closed', 'all'], issues: ['open', 'closed', 'all'] }

/** The orders of the items of a list. */
export const FORGE_LIST_SORTS: readonly ForgeListSort[] = ['createdDesc', 'createdAsc', 'updatedDesc', 'updatedAsc']

/** The longest words searched, or name filtered on, a query keeps. */
const QUERY_TEXT_LENGTH = 256

/** The most labels a query filters on. */
const QUERY_LABELS = 20

/**
 * Reads a query of a list of a kind from any value, what it does not hold, or holds in another form, left at its default.
 * @param value The query, as sent or parsed.
 * @param kind What the list shows: a query of issues keeps no reviewer, no draft and no merged state.
 * @returns The query.
 */
export function forgeListQuery (value: unknown, kind: ForgeKind): ForgeListQuery {
  const query = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const text = (entry: unknown): string | null => (typeof entry === 'string' && entry.trim() ? entry.trim().slice(0, QUERY_TEXT_LENGTH) : null)
  const person = (entry: unknown): ForgePersonFilter | null => {
    const filter = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const username = text(filter.username)
    return username ? { username, exclude: filter.exclude === true } : null
  }
  const pullRequests = kind === 'pullRequests'
  return {
    state: FORGE_LIST_STATES[kind].find(state => state === query.state) ?? 'open',
    search: text(query.search) ?? '',
    author: person(query.author),
    assignee: person(query.assignee),
    reviewer: pullRequests ? person(query.reviewer) : null,
    labels: Array.isArray(query.labels) ? [...new Set(query.labels.flatMap(label => text(label) ?? []))].slice(0, QUERY_LABELS) : [],
    milestone: text(query.milestone),
    draft: pullRequests && typeof query.draft === 'boolean' ? query.draft : null,
    sort: FORGE_LIST_SORTS.find(sort => sort === query.sort) ?? 'createdDesc'
  }
}

/**
 * Gives the query of a list keeping the items criteria keep: their only state, or every state when they keep several.
 * @param criteria The criteria, as a filter of the configuration declares them.
 * @param viewer The username of the person, null when unknown.
 * @param kind What the list shows.
 * @returns The query, null when the criteria are about the person and the person is unknown.
 */
export function forgeCriteriaQuery (criteria: ForgeCriteria, viewer: string | null, kind: ForgeKind): ForgeListQuery | null {
  const wanted = [criteria.author, criteria.assignee, ...(kind === 'pullRequests' ? [criteria.reviewer] : [])]
  if (viewer === null && wanted.some(entry => entry !== null)) {
    return null
  }
  const person = (entry: boolean | null): ForgePersonFilter | null => (entry === null || viewer === null ? null : { username: viewer, exclude: !entry })
  return forgeListQuery({
    state: criteria.states.length === 1 ? criteria.states[0] : 'all',
    author: person(criteria.author),
    assignee: person(criteria.assignee),
    reviewer: person(criteria.reviewer),
    labels: criteria.labels,
    draft: criteria.draft
  }, kind)
}

/**
 * Lists the items of an integration with their kind.
 * @param state The items of the integration.
 * @returns Each item with its kind, in order.
 */
export function forgeEntries (state: ForgeItemsPayload): ForgeEntry[] {
  return state.kind === 'pullRequests' ? state.items.map(item => ({ kind: 'pullRequests', item })) : state.items.map(item => ({ kind: 'issues', item }))
}

/**
 * Lists the items of an integration the home page picks from, with their kind: those read for every use and those read
 * for the filters of the page, each item once, as it changed last.
 * @param state The items of the integration.
 * @returns Each item with its kind.
 */
export function homeEntries (state: ForgeItemsPayload): ForgeEntry[] {
  const entries: ForgeEntry[] = [
    ...forgeEntries(state),
    ...(state.kind === 'pullRequests'
      ? Object.values(state.home).flat().map(item => ({ kind: 'pullRequests' as const, item }))
      : Object.values(state.home).flat().map(item => ({ kind: 'issues' as const, item })))
  ]
  const latest = new Map<number, ForgeEntry>()
  for (const entry of entries) {
    const known = latest.get(entry.item.number)
    if (!known || Date.parse(entry.item.updatedAt) > Date.parse(known.item.updatedAt)) {
      latest.set(entry.item.number, entry)
    }
  }
  return [...latest.values()]
}

/**
 * Names an integration of a section or of one of its projects among those of the configuration.
 * @param section The slug of the section.
 * @param project The slug of the project declaring it, null for the section itself.
 * @param slug The slug of the integration.
 * @returns Its key, `<section>[/<project>]/<slug>`.
 */
export function integrationKey (section: string, project: string | null, slug: string): string {
  return project === null ? `${section}/${slug}` : `${section}/${project}/${slug}`
}

/**
 * Names the pipelines of a target of an integration.
 * @param key The integration.
 * @param target Whose pipelines they are: a pull request, a branch, or null for the whole repository.
 * @returns The name, that of the pull request itself for one: `<integration>#<number>`.
 */
export function forgePipelinesName (key: string, target: ForgePipelineTarget): string {
  return typeof target === 'number' ? `${key}#${target}` : `${key}\0${target ?? ''}`
}

/**
 * Writes the prompt of an action of an agent on an item of a forge.
 * @param template The prompt: `%{ADT:PR_URL}`, `PR_NUMBER`, `PR_TITLE`, `PR_BRANCH`, `PR_BASE` and `PR_AUTHOR`
 * stand for a pull request, `%{ADT:ISSUE_URL}`, `ISSUE_NUMBER`, `ISSUE_TITLE` and `ISSUE_AUTHOR` for an issue.
 * @param entry The pull request or the issue.
 * @returns The prompt.
 */
export function agentPrompt (template: string, entry: ForgeEntry): string {
  if (entry.kind === 'pullRequests') {
    return replaceVariables(template, { ...itemValues('PR', entry.item), PR_BRANCH: entry.item.branch, PR_BASE: entry.item.base })
  }
  return replaceVariables(template, itemValues('ISSUE', entry.item))
}

/**
 * Gives the values of the variables every item of a forge has.
 * @param prefix The prefix of the variables of its kind.
 * @param item The item.
 * @returns The values, by variable name.
 */
function itemValues (prefix: string, item: ForgeItemBase): Record<string, string> {
  return {
    [`${prefix}_URL`]: item.url,
    [`${prefix}_NUMBER`]: String(item.number),
    [`${prefix}_TITLE`]: item.title,
    [`${prefix}_AUTHOR`]: item.author?.username ?? ''
  }
}

/**
 * Builds the link starting an agent, its variables encoded.
 * @param agent The agent, started by a link.
 * @param prompt The prompt.
 * @param cwd The folder the agent works in.
 * @returns The link.
 */
export function agentUrl (agent: AgentDefinition, prompt: string, cwd: string): string {
  return replaceVariables(agent.url ?? '', { PROMPT: prompt, CWD: cwd }, encodeURIComponent)
}

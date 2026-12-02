import { replaceVariables } from './command-args.js'
import type { AgentDefinition, ForgeAgentAction, ForgeCriteria, ForgeFilter, ForgeItemBase, ForgeItemsPayload, ForgeItemState, ForgeKind, IssuePayload, PullRequestPayload } from './types.js'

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
    { slug: 'review-requested', name: 'Review requested', badge: true, criteria: { ...OPEN_ITEMS, reviewer: true } },
    { slug: 'mine', name: 'Mine', badge: false, criteria: { ...OPEN_ITEMS, author: true } },
    { slug: 'draft', name: 'Draft', badge: false, criteria: { ...OPEN_ITEMS, draft: true } }
  ],
  issues: [
    { slug: 'open', name: 'Open', badge: false, criteria: OPEN_ITEMS },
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

/**
 * Lists the items of an integration with their kind.
 * @param state The items of the integration.
 * @returns Each item with its kind, in order.
 */
export function forgeEntries (state: ForgeItemsPayload): ForgeEntry[] {
  return state.kind === 'pullRequests' ? state.items.map(item => ({ kind: 'pullRequests', item })) : state.items.map(item => ({ kind: 'issues', item }))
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
    [`${prefix}_AUTHOR`]: item.author ?? ''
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

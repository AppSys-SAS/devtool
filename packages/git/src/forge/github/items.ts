import type { ForgeCheck, ForgeCheckState, ForgeItemDetail, ForgeMergeCheck, ForgeMergeCheckState, ForgeItemState, ForgeLabel, ForgeListQuery, ForgeListState, ForgeMergeMethod, ForgePendingComment, ForgeReviewer, ForgeReviewerState, ForgeUser, IssuePayload, PullRequestChecks, PullRequestPayload, PullRequestReview } from '@appsys-sas/devtool-shared'
import { type ForgeList, labelColor, LIST_PAGE_SIZE } from '../forge.js'
import { type GithubNoteNode, REACTION_FIELDS, reactionsOf } from './timeline.js'

const USER_FIELDS = 'login avatarUrl url ... on User { name }'

const ITEM_FIELDS = `number title url body createdAt updatedAt state author { ${USER_FIELDS} }
  labels(first: 20) { nodes { name color } } assignees(first: 20) { nodes { login avatarUrl url name } } milestone { title }
  comments { totalCount }`

/** The fields read of a pull request of GitHub, in a list or alone. */
export const GITHUB_PULL_REQUEST_FIELDS = `${ITEM_FIELDS} isDraft headRefName baseRefName reviewDecision
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login avatarUrl url name } ... on Team { slug name avatarUrl url } ... on Bot { login avatarUrl url } } } }
  latestReviews(first: 20) { nodes { state author { ${USER_FIELDS} } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`

/** The fields read of an issue of GitHub, in a list or alone. */
export const GITHUB_ISSUE_FIELDS = ITEM_FIELDS

/** Where the checks of a commit stand, by the state of their rollup on GitHub. */
export const ROLLUP_STATES: Record<string, PullRequestChecks> = { SUCCESS: 'success', PENDING: 'pending', EXPECTED: 'pending', FAILURE: 'failure', ERROR: 'failure' }

const REVIEWS: Record<string, PullRequestReview> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changesRequested', REVIEW_REQUIRED: 'required' }

const REVIEWER_STATES: Record<string, ForgeReviewerState> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changesRequested', COMMENTED: 'commented' }

const STATES: Record<string, ForgeItemState> = { OPEN: 'open', CLOSED: 'closed', MERGED: 'merged' }

/** The qualifiers of a search of GitHub keeping the items of each state of a list. */
const STATE_QUALIFIERS: Record<ForgeListState, string> = { open: 'is:open', merged: 'is:merged', closed: 'is:closed is:unmerged', all: '' }

/** The qualifiers of a search of GitHub naming other repositories, left out of the words searched. */
const SCOPE_QUALIFIER = /^-?(?:repo|org|user):/i

/** A person or a bot of GitHub, as the queries read it. */
interface GithubActor {
  login: string
  avatarUrl: string | null
  url: string | null
  name?: string | null
}

/** A pull request or an issue of GitHub, as the queries read it. */
export interface GithubItemNode {
  number: number
  title: string
  url: string
  body: string
  createdAt: string
  updatedAt: string
  state: string
  author: GithubActor | null
  labels: { nodes: { name: string, color: string }[] } | null
  assignees: { nodes: GithubActor[] }
  milestone: { title: string } | null
  comments: { totalCount: number }
}

/** A pull request of GitHub, as the queries read it. */
export interface GithubPullRequestNode extends GithubItemNode {
  isDraft: boolean
  headRefName: string
  baseRefName: string
  reviewDecision: string | null
  reviewRequests: { nodes: { requestedReviewer: (Partial<GithubActor> & { slug?: string }) | null }[] }
  latestReviews: { nodes: { state: string, author: GithubActor | null }[] }
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] }
}

/**
 * Reads a person or a bot of GitHub.
 * @param actor The person as GitHub gives it.
 * @returns The person.
 */
function userOf (actor: GithubActor): ForgeUser {
  return { username: actor.login, name: actor.name || actor.login, avatarUrl: actor.avatarUrl || null, url: actor.url || null }
}

/**
 * Reads what every item of GitHub has.
 * @param item The pull request or the issue.
 * @param viewer The username of the token.
 * @returns Its number, title, link, author, description, labels, dates, state, milestone, comments, assignees and
 * whether the person wrote it or is assigned to it.
 */
function baseOf (item: GithubItemNode, viewer: string): IssuePayload {
  const assignees = item.assignees.nodes.map(userOf)
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    author: item.author ? userOf(item.author) : null,
    body: item.body,
    labels: (item.labels?.nodes ?? []).map((label): ForgeLabel => ({ name: label.name, color: labelColor(label.color) })),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    state: STATES[item.state] ?? 'open',
    milestone: item.milestone?.title ?? null,
    comments: item.comments.totalCount,
    mine: item.author?.login === viewer,
    assignees,
    assigned: assignees.some(assignee => assignee.username === viewer)
  }
}

/**
 * Reads the people asked to review a pull request of GitHub and those who reviewed it, a person asked again shown as
 * waiting.
 * @param pullRequest The pull request.
 * @returns The reviewers, those asked first.
 */
function reviewersOf (pullRequest: GithubPullRequestNode): ForgeReviewer[] {
  const requested = pullRequest.reviewRequests.nodes.flatMap(({ requestedReviewer: reviewer }): ForgeReviewer[] => {
    const username = reviewer?.login ?? reviewer?.slug
    return username ? [{ username, name: reviewer?.name || username, avatarUrl: reviewer?.avatarUrl || null, url: reviewer?.url || null, state: 'pending' }] : []
  })
  const asked = new Set(requested.map(reviewer => reviewer.username))
  const reviewed = pullRequest.latestReviews.nodes.flatMap(({ state, author }): ForgeReviewer[] => {
    const reviewerState = REVIEWER_STATES[state]
    return author && reviewerState && !asked.has(author.login) ? [{ ...userOf(author), state: reviewerState }] : []
  })
  return [...requested, ...reviewed]
}

/**
 * Reads a pull request of GitHub.
 * @param pullRequest The pull request.
 * @param viewer The username of the token.
 * @returns The pull request.
 */
export function githubPullRequest (pullRequest: GithubPullRequestNode, viewer: string): PullRequestPayload {
  const checks = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.state
  const reviewers = reviewersOf(pullRequest)
  return {
    ...baseOf(pullRequest, viewer),
    branch: pullRequest.headRefName,
    base: pullRequest.baseRefName,
    draft: pullRequest.isDraft,
    checks: checks ? (ROLLUP_STATES[checks] ?? null) : null,
    review: REVIEWS[pullRequest.reviewDecision ?? ''] ?? null,
    reviewRequested: reviewers.some(reviewer => reviewer.state === 'pending' && reviewer.username === viewer),
    reviewers,
    approvals: { given: reviewers.filter(reviewer => reviewer.state === 'approved').length, required: null }
  }
}

/**
 * Reads an issue of GitHub.
 * @param issue The issue.
 * @param viewer The username of the token.
 * @returns The issue.
 */
export function githubIssue (issue: GithubItemNode, viewer: string): IssuePayload {
  return baseOf(issue, viewer)
}

/**
 * Writes a value of a qualifier of a search of GitHub, quoted when it holds spaces.
 * @param value The value.
 * @returns The value as the search reads it.
 */
function qualifierValue (value: string): string {
  const plain = value.replaceAll('"', '')
  return /\s/.test(plain) ? `"${plain}"` : plain
}

/**
 * Writes the search of GitHub keeping the items of a repository that a list shows.
 * @param pullRequests Whether the list shows pull requests rather than issues; a list of merged issues shows the open ones.
 * @param path The repository, `<owner>/<name>`.
 * @param query What the items match.
 * @returns The search.
 */
export function githubSearch (pullRequests: boolean, path: string, query: ForgeListQuery): string {
  const person = (qualifier: string, filter: ForgeListQuery['author']): string => (filter ? `${filter.exclude ? '-' : ''}${qualifier}:${qualifierValue(filter.username)}` : '')
  const words = query.search.split(/\s+/).filter(word => word && !SCOPE_QUALIFIER.test(word))
  const sort = { createdDesc: 'created-desc', createdAsc: 'created-asc', updatedDesc: 'updated-desc', updatedAsc: 'updated-asc' }[query.sort]
  const issueState = query.state === 'closed' ? 'is:closed' : query.state === 'all' ? '' : 'is:open'
  return [
    `repo:${path}`,
    pullRequests ? 'is:pr' : 'is:issue',
    pullRequests ? STATE_QUALIFIERS[query.state] : issueState,
    person('author', query.author),
    person('assignee', query.assignee),
    pullRequests ? person('review-requested', query.reviewer) : '',
    ...query.labels.map(label => `label:${qualifierValue(label)}`),
    query.milestone === null ? '' : `milestone:${qualifierValue(query.milestone)}`,
    pullRequests && query.draft !== null ? `draft:${query.draft}` : '',
    `sort:${sort}`,
    ...words
  ].filter(Boolean).join(' ')
}

/**
 * Writes the query reading a page of a list of GitHub through a search.
 * @param pullRequests Whether the list shows pull requests rather than issues.
 * @returns The query, taking `$search` and `$after`.
 */
export function githubListQuery (pullRequests: boolean): string {
  return `query ($search: String!, $after: String) {
  viewer { login }
  page: search(type: ISSUE, query: $search, first: ${LIST_PAGE_SIZE}, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on ${pullRequests ? 'PullRequest' : 'Issue'} { ${pullRequests ? GITHUB_PULL_REQUEST_FIELDS : GITHUB_ISSUE_FIELDS} } }
  }
}`
}

/** A page of a list of GitHub, as {@link githubListQuery} reads it. */
export interface GithubListAnswer<T> {
  viewer: { login: string }
  page: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: (T | Record<string, never>)[] }
}

/**
 * Reads a page of a list of GitHub.
 * @param answer The answer of {@link githubListQuery}.
 * @param read Turns an item of GitHub into an item of the devtool.
 * @returns The username of the token, the items and where the next page starts.
 */
export function githubList<T, R extends object> (answer: GithubListAnswer<R>, read: (node: R, viewer: string) => T): ForgeList<T> {
  const viewer = answer.viewer.login
  return {
    viewer,
    items: answer.page.nodes.filter((node): node is R => 'number' in node).map(node => read(node, viewer)),
    next: answer.page.pageInfo.hasNextPage ? answer.page.pageInfo.endCursor : null
  }
}

const PARTICIPANT_FIELDS = 'participants(first: 30) { nodes { login avatarUrl url name } }'

const PULL_REQUEST_DETAIL = `id bodyHTML ${REACTION_FIELDS} ${PARTICIPANT_FIELDS} viewerSubscription viewerCanSubscribe headRefOid locked mergeable mergeStateStatus viewerCanUpdate viewerCanReact viewerCanClose viewerCanReopen viewerDidAuthor
  reviewDecision baseRefName viewerCanUpdateBranch viewerCanEnableAutoMerge viewerCanMergeAsAdmin commitCount: commits { totalCount }
  viewerCanLabel viewerCanAssign viewerCanDeleteHeadRef viewerCanDisableAutoMerge
  mergeHeadline: viewerMergeHeadlineText(mergeType: MERGE) mergeBody: viewerMergeBodyText(mergeType: MERGE)
  squashHeadline: viewerMergeHeadlineText(mergeType: SQUASH) squashBody: viewerMergeBodyText(mergeType: SQUASH)
  autoMergeRequest { mergeMethod } viewerLatestReview { state }
  pendingReviews: reviews(states: PENDING, first: 5) { nodes { id author { ${USER_FIELDS} } comments(first: 100) { totalCount nodes { id body path line subjectType replyTo { id } } } } }
  latestOpinionatedReviews(first: 50) { nodes { state author { ${USER_FIELDS} } } }
  reviewThreads(first: 100) { totalCount nodes { isResolved } }
  mergedAt mergedBy { ${USER_FIELDS} } mergeCommit { oid } headRef { name } closingIssuesReferences(first: 20) { nodes { number title url state } }
  closedAt isCrossRepository closedEvents: timelineItems(itemTypes: CLOSED_EVENT, last: 1) { nodes { ... on ClosedEvent { actor { ${USER_FIELDS} } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { nodes { __typename
    ... on CheckRun { databaseId name status conclusion detailsUrl startedAt completedAt isRequired(pullRequestNumber: $number) checkSuite { workflowRun { workflow { name } } } }
    ... on StatusContext { context state targetUrl isRequired(pullRequestNumber: $number) } } } } } } }`

/** The fields of the merge queue of a pull request, which some tokens and some versions of GitHub refuse. */
const QUEUE_FIELDS = 'isMergeQueueEnabled mergeQueueEntry { position } mergeQueue { entries(first: 1) { totalCount } }'

/** The refusal of GitHub naming a field of {@link QUEUE_FIELDS}. */
export const REFUSED_QUEUE_FIELD = /Field '(?:isMergeQueueEnabled|mergeQueueEntry|mergeQueue)' doesn't exist/

/** The query of the projects a pull request belongs to, with its status in each. */
export const GITHUB_PROJECTS_QUERY = `query ($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) {
  projectItems(first: 10) { nodes { project { title url } status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } }`

/** The projects of a pull request, as GitHub gives them. */
export interface GithubProjectsAnswer {
  repository: { pullRequest: { projectItems: { nodes: { project: { title: string, url: string | null } | null, status: { name?: string | null } | null }[] } | null } | null } | null
}

/**
 * Reads the projects a pull request belongs to, with its status in each.
 * @param answer The answer of GitHub.
 * @returns The projects, none when GitHub gives none.
 */
export function githubProjects (answer: GithubProjectsAnswer): { title: string, url: string | null, status: string | null }[] {
  return (answer.repository?.pullRequest?.projectItems?.nodes ?? []).flatMap(item => (item.project ? [{ title: item.project.title, url: item.project.url, status: item.status?.name ?? null }] : []))
}

/**
 * Writes the query reading what the page of a pull request or an issue of GitHub shows besides its row.
 * @param pullRequests Whether the item is a pull request rather than an issue.
 * @param queue Whether it reads the merge queue of a pull request.
 * @returns The query, taking `$owner`, `$name` and `$number`.
 */
export function githubDetailQuery (pullRequests: boolean, queue: boolean): string {
  return `query ($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge viewerDefaultMergeMethod autoMergeAllowed viewerCanCreateIssues
    item: ${pullRequests ? `pullRequest(number: $number) { ${PULL_REQUEST_DETAIL} ${queue ? QUEUE_FIELDS : ''} }` : `issue(number: $number) { id bodyHTML ${REACTION_FIELDS} ${PARTICIPANT_FIELDS} viewerSubscription viewerCanSubscribe locked viewerCanUpdate viewerCanReact viewerCanClose viewerCanReopen viewerCanLabel viewerCanAssign }`}
  }
}`
}

/** A comment of the review of the person waiting to be submitted, as GitHub gives it. */
interface GithubPendingNode {
  id: string
  body: string
  path: string | null
  line: number | null
  subjectType: string | null
  replyTo: { id: string } | null
}

/** A check of GitHub: a check run or a commit status. */
interface GithubCheckNode {
  __typename: string
  databaseId?: number
  name?: string
  status?: string
  conclusion?: string | null
  detailsUrl?: string | null
  startedAt?: string | null
  completedAt?: string | null
  isRequired?: boolean
  checkSuite?: { workflowRun: { workflow: { name: string } } | null } | null
  context?: string
  state?: string
  targetUrl?: string | null
}

/** The roles of a repository of GitHub allowed to triage its items: milestones, reviewers, locks. */
const TRIAGE_ROLES = new Set(['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'])
/** The roles of a repository of GitHub allowed to push to it, merge into it and run its workflows. */
const WRITE_ROLES = new Set(['WRITE', 'MAINTAIN', 'ADMIN'])

/** What the page of a pull request or an issue of GitHub shows besides its row, as {@link githubDetailQuery} reads it. */
export interface GithubDetailAnswer {
  viewer: { login: string }
  repository: {
    viewerPermission: string | null
    mergeCommitAllowed: boolean
    squashMergeAllowed: boolean
    rebaseMergeAllowed: boolean
    deleteBranchOnMerge: boolean
    viewerDefaultMergeMethod?: string | null
    autoMergeAllowed?: boolean
    viewerCanCreateIssues?: boolean
    item: {
      id: string
      bodyHTML: string
      reactionGroups: GithubNoteNode['reactionGroups']
      viewerSubscription: string | null
      viewerCanSubscribe: boolean
      viewerCanLabel?: boolean
      viewerCanAssign?: boolean
      viewerCanDeleteHeadRef?: boolean
      viewerCanDisableAutoMerge?: boolean
      participants: { nodes: GithubActor[] }
      locked: boolean
      viewerCanUpdate: boolean
      viewerCanReact: boolean
      viewerCanClose: boolean
      viewerCanReopen: boolean
      headRefOid?: string
      mergeable?: string
      mergeStateStatus?: string
      viewerDidAuthor?: boolean
      reviewDecision?: string | null
      baseRefName?: string
      viewerCanUpdateBranch?: boolean
      viewerCanEnableAutoMerge?: boolean
      viewerCanMergeAsAdmin?: boolean
      isMergeQueueEnabled?: boolean
      mergeQueueEntry?: { position: number } | null
      mergeQueue?: { entries: { totalCount: number } } | null
      commitCount?: { totalCount: number }
      mergeHeadline?: string
      mergeBody?: string
      squashHeadline?: string
      squashBody?: string
      autoMergeRequest?: { mergeMethod: string } | null
      pendingReviews?: { nodes: { id?: string, author: GithubActor | null, comments: { totalCount: number, nodes?: GithubPendingNode[] } }[] }
      viewerLatestReview?: { state: string } | null
      latestOpinionatedReviews?: { nodes: { state: string, author: GithubActor | null }[] }
      reviewThreads?: { totalCount: number, nodes: { isResolved: boolean }[] }
      commits?: { nodes: { commit: { statusCheckRollup: { state: string, contexts: { nodes: GithubCheckNode[] } } | null } }[] }
      mergedAt?: string | null
      mergedBy?: GithubActor | null
      mergeCommit?: { oid: string } | null
      headRef?: { name: string } | null
      closingIssuesReferences?: { nodes: { number: number, title: string, url: string | null, state?: string | null }[] }
      closedAt?: string | null
      isCrossRepository?: boolean
      closedEvents?: { nodes: { actor?: GithubActor | null }[] }
    } | null
  } | null
}

/** The state of a check run of GitHub once completed, by its conclusion. */
const CONCLUSIONS: Record<string, ForgeCheckState> = {
  SUCCESS: 'success',
  FAILURE: 'failure',
  TIMED_OUT: 'failure',
  STARTUP_FAILURE: 'failure',
  CANCELLED: 'canceled',
  SKIPPED: 'skipped',
  NEUTRAL: 'neutral',
  STALE: 'neutral',
  ACTION_REQUIRED: 'manual'
}

/** The state of a commit status, or of all the checks of a commit, of GitHub. */
const STATUS_STATES: Record<string, ForgeCheckState> = { SUCCESS: 'success', FAILURE: 'failure', ERROR: 'failure', PENDING: 'pending', EXPECTED: 'pending' }

/** The merge states of GitHub in which a pull request cannot be merged now. */
const UNMERGEABLE_STATES = new Set(['BEHIND', 'BLOCKED', 'DIRTY', 'DRAFT', 'UNKNOWN'])

/** The order the conditions of a merge are shown in, by their state: those not met first. */
const MERGE_CHECK_ORDER: ForgeMergeCheckState[] = ['failure', 'pending', 'warning', 'success']

/**
 * Reads the conditions GitHub checks before merging a pull request, as its merge box lists them: reviews, checks,
 * conflicts, an out-of-date branch and the draft state.
 * @param item The pull request.
 * @param rollupState The state of the checks of its last commit, null when it has none.
 * @returns The conditions, those not met first.
 */
function mergeChecksOf (item: NonNullable<NonNullable<GithubDetailAnswer['repository']>['item']>, rollupState: string | null): ForgeMergeCheck[] {
  const checks: ForgeMergeCheck[] = []
  if (item.reviewDecision === 'APPROVED') {
    checks.push({ id: 'reviews', label: 'Changes approved', state: 'success', fix: null })
  } else if (item.reviewDecision === 'CHANGES_REQUESTED') {
    checks.push({ id: 'reviews', label: 'Changes requested', state: 'failure', fix: 'reviewers' })
  } else if (item.reviewDecision === 'REVIEW_REQUIRED') {
    checks.push({ id: 'reviews', label: 'Review required', state: 'failure', fix: 'reviewers' })
  }
  const rollup = rollupState === null ? null : STATUS_STATES[rollupState] ?? 'pending'
  if (rollup) {
    const label = rollup === 'success' ? 'All checks have passed' : rollup === 'failure' ? 'Some checks were not successful' : 'Some checks have not completed yet'
    checks.push({ id: 'checks', label, state: rollup === 'success' ? 'success' : rollup === 'failure' ? 'failure' : 'pending', fix: null })
  }
  if (item.mergeable === 'CONFLICTING') {
    checks.push({ id: 'conflicts', label: 'This branch has conflicts that must be resolved', state: 'failure', fix: 'conflicts' })
  } else if (item.mergeable === 'MERGEABLE') {
    checks.push({ id: 'conflicts', label: 'No conflicts with the base branch', state: 'success', fix: null })
  } else {
    checks.push({ id: 'conflicts', label: 'GitHub is checking whether it can be merged', state: 'pending', fix: null })
  }
  if (item.mergeStateStatus === 'BEHIND') {
    checks.push({ id: 'behind', label: 'This branch is out of date with the base branch', state: 'failure', fix: 'update' })
  }
  if (item.mergeStateStatus === 'DRAFT') {
    checks.push({ id: 'draft', label: 'It is still a draft', state: 'failure', fix: 'ready' })
  }
  if (item.mergeStateStatus === 'BLOCKED' && !checks.some(check => check.state === 'failure')) {
    checks.push({ id: 'blocked', label: 'Branch rules block merging', state: 'failure', fix: null })
  }
  return checks.sort((first, second) => MERGE_CHECK_ORDER.indexOf(first.state) - MERGE_CHECK_ORDER.indexOf(second.state))
}

/**
 * Joins the headline and the body of a commit message of GitHub.
 * @param headline The headline.
 * @param body The body.
 * @returns The message, null when GitHub gave none.
 */
function messageOf (headline: string | undefined, body: string | undefined): string | null {
  return headline ? (body ? `${headline}\n\n${body}` : headline) : null
}

/**
 * Reads a check of GitHub.
 * @param node The check run or the commit status.
 * @returns The check.
 */
function checkOf (node: GithubCheckNode): ForgeCheck {
  const required = node.isRequired ?? null
  if (node.__typename === 'StatusContext') {
    return { id: null, name: node.context ?? '', group: null, state: STATUS_STATES[node.state ?? ''] ?? 'pending', url: node.targetUrl ?? null, duration: null, required, allowFailure: false, job: false }
  }
  const state = node.status === 'COMPLETED' ? (CONCLUSIONS[node.conclusion ?? ''] ?? 'neutral') : node.status === 'IN_PROGRESS' ? 'running' : 'pending'
  const ran = node.startedAt && node.completedAt ? (Date.parse(node.completedAt) - Date.parse(node.startedAt)) / 1000 : Number.NaN
  return {
    id: node.databaseId === undefined ? null : String(node.databaseId),
    name: node.name ?? '',
    group: node.checkSuite?.workflowRun?.workflow.name ?? null,
    state,
    url: node.detailsUrl ?? null,
    duration: Number.isNaN(ran) ? null : Math.max(0, Math.round(ran)),
    required,
    allowFailure: false,
    job: node.databaseId !== undefined && Boolean(node.checkSuite?.workflowRun)
  }
}

/**
 * Reads what the page of a pull request or an issue of GitHub shows besides its row.
 * @param answer The answer of {@link githubDetailQuery}.
 * @param pullRequests Whether the item is a pull request rather than an issue.
 * @returns What its page shows, null when the repository holds no such item.
 */
export function githubDetail (answer: GithubDetailAnswer, pullRequests: boolean): Omit<ForgeItemDetail, 'media'> | null {
  const repository = answer.repository
  const item = repository?.item
  if (!repository || !item) {
    return null
  }
  const viewer = answer.viewer.login
  const rollup = item.commits?.nodes[0]?.commit.statusCheckRollup ?? null
  const approvedBy = (item.latestOpinionatedReviews?.nodes ?? []).flatMap(review => (review.state === 'APPROVED' && review.author ? [userOf(review.author)] : []))
  const threads = item.reviewThreads
  const closer = item.closedEvents?.nodes.at(-1)?.actor ?? null
  const triage = TRIAGE_ROLES.has(repository.viewerPermission ?? '')
  const write = WRITE_ROLES.has(repository.viewerPermission ?? '')
  const mergeState = item.mergeStateStatus ?? 'UNKNOWN'
  const mergeable = item.mergeable === 'MERGEABLE' && !UNMERGEABLE_STATES.has(mergeState)
  const allowed: ForgeMergeMethod[] = [
    ...(repository.mergeCommitAllowed ? ['merge' as const] : []),
    ...(repository.squashMergeAllowed ? ['squash' as const] : []),
    ...(repository.rebaseMergeAllowed ? ['rebase' as const] : [])
  ]
  const preferred = allowed.find(method => method === repository.viewerDefaultMergeMethod?.toLowerCase())
  const methods = preferred ? [preferred, ...allowed.filter(method => method !== preferred)] : allowed
  return {
    id: item.id,
    html: item.bodyHTML,
    reactions: reactionsOf(item.reactionGroups),
    subscribed: item.viewerCanSubscribe ? item.viewerSubscription === 'SUBSCRIBED' : null,
    locked: item.locked,
    participants: item.participants.nodes.map(userOf),
    time: null,
    permissions: {
      update: item.viewerCanUpdate,
      comment: !item.locked || triage,
      react: item.viewerCanReact,
      close: item.viewerCanClose || item.viewerCanReopen,
      approve: pullRequests && item.viewerDidAuthor === false,
      merge: write,
      cancelAutoMerge: item.viewerCanDisableAutoMerge === true,
      labels: item.viewerCanLabel === true,
      assign: item.viewerCanAssign === true,
      triage,
      // GitHub gives the lock of pull requests to Write and up, of issues to Moderate, a role viewerPermission never names.
      lock: write,
      internal: false,
      push: write || item.viewerCanUpdateBranch === true,
      createBranch: write,
      deleteBranch: item.viewerCanDeleteHeadRef === true,
      revert: write,
      cherryPick: write,
      pipelines: write,
      createIssue: repository.viewerCanCreateIssues === true
    },
    pullRequest: pullRequests
      ? {
          head: item.headRefOid ?? null,
          merge: {
            mergeable,
            checks: mergeChecksOf(item, rollup?.state ?? null),
            conflicts: item.mergeable === 'CONFLICTING',
            target: item.baseRefName ?? '',
            commits: item.commitCount?.totalCount ?? null,
            messages: { merge: messageOf(item.mergeHeadline, item.mergeBody), squash: messageOf(item.squashHeadline, item.squashBody) },
            update: mergeState === 'BEHIND' && item.viewerCanUpdateBranch ? { rebase: true, merge: true, inProgress: false } : null,
            autoMergeAvailable: repository.autoMergeAllowed === true && item.viewerCanEnableAutoMerge === true,
            immediate: item.viewerCanMergeAsAdmin === true && item.mergeable === 'MERGEABLE' && !mergeable && item.isMergeQueueEnabled !== true,
            queue: item.isMergeQueueEnabled ? { name: 'queue', position: item.mergeQueueEntry?.position ?? null, size: item.mergeQueue?.entries.totalCount ?? null } : null,
            methods,
            fastForward: false,
            squash: null,
            deleteBranch: repository.deleteBranchOnMerge,
            autoMerge: item.autoMergeRequest !== null && item.autoMergeRequest !== undefined
          },
          approved: item.viewerLatestReview?.state === 'APPROVED' || approvedBy.some(user => user.username === viewer),
          approvalRevocable: false,
          reviewing: (item.pendingReviews?.nodes ?? []).some(review => review.author?.login === viewer),
          pendingReviewId: (item.pendingReviews?.nodes ?? []).find(review => review.author?.login === viewer)?.id ?? null,
          pendingComments: (item.pendingReviews?.nodes ?? []).filter(review => review.author?.login === viewer).reduce((sum, review) => sum + review.comments.totalCount, 0),
          pending: (item.pendingReviews?.nodes ?? []).filter(review => review.author?.login === viewer).flatMap(review => (review.comments.nodes ?? []).map((comment): ForgePendingComment => ({
            id: comment.id,
            author: review.author ? userOf(review.author) : null,
            body: comment.body,
            path: comment.path,
            file: comment.subjectType === 'FILE',
            line: comment.line,
            side: null,
            reply: comment.replyTo !== null,
            discussionId: null
          }))),
          approvals: { approvedBy, rules: [] },
          checks: rollup
            ? {
                id: null,
                label: null,
                sha: item.headRefOid ?? null,
                createdAt: null,
                warnings: false,
                state: STATUS_STATES[rollup.state] ?? 'pending',
                url: null,
                checks: rollup.contexts.nodes.map(checkOf),
                reports: { tests: null, codeQuality: null, vulnerabilities: null }
              }
            : null,
          threads: threads?.totalCount ? { resolved: threads.nodes.filter(thread => thread.isResolved).length, resolvable: threads.totalCount } : null,
          merged: item.mergedAt
            ? {
                by: item.mergedBy ? userOf(item.mergedBy) : null,
                at: item.mergedAt,
                commit: item.mergeCommit?.oid ?? null,
                squashed: false,
                sourceBranchExists: Boolean(item.headRef),
                closedIssues: item.closingIssuesReferences?.nodes ?? [],
                cherryPickable: false
              }
            : null,
          closed: item.closedAt && !item.mergedAt
            ? {
                by: closer ? userOf(closer) : null,
                at: item.closedAt,
                sourceBranchExists: Boolean(item.headRef)
              }
            : null,
          fromFork: item.isCrossRepository === true,
          linkedItems: item.closingIssuesReferences
            ? item.closingIssuesReferences.nodes.map(issue => ({
                id: null,
                link: 'closes' as const,
                number: issue.number,
                title: issue.title,
                state: issue.state === 'OPEN' ? 'open' as const : issue.state === 'CLOSED' ? 'closed' as const : null,
                url: issue.url,
                type: null
              }))
            : null,
          projects: null
        }
      : null
  }
}

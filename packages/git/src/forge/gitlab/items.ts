import type { ForgeCheck, ForgeChecks, ForgeCheckState, ForgeItemDetail, ForgeLinkedItem, ForgeMergeCheck, ForgeMergeCheckState, ForgeItemState, ForgeKind, ForgeLabel, ForgeListQuery, ForgeListState, ForgeReaction, ForgeReviewer, ForgeReviewerState, ForgeSavedReply, ForgeUser, IssuePayload, PullRequestChecks, PullRequestPayload } from '@appsys-sas/devtool-shared'
import { absoluteUrl, ForgeError, type ForgeList, type ForgeOptions, labelColor, LIST_PAGE_SIZE, requestJson, SAVED_REPLIES, savedRepliesMatching } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'

export const USER_FIELDS = 'username name avatarUrl webUrl'

/** The fields of the emoji awarded to a note or an item. */
export const AWARD_FIELDS = 'awardEmoji { nodes { name emoji user { username } } }'

/** The emoji awarded to a note or an item of GitLab, as {@link AWARD_FIELDS} reads them. */
export interface GitlabAwarded {
  awardEmoji: { nodes: { name: string, emoji: string, user: { username: string } | null }[] } | null
}

/**
 * Gathers the emoji awarded to a note or an item, one reaction by emoji.
 * @param awarded The emoji awarded, as GitLab gives them.
 * @param viewer The username of the token, null without token.
 * @returns The reactions, in the order they were first given.
 */
export function reactionsOf (awarded: GitlabAwarded, viewer: string | null): ForgeReaction[] {
  const reactions = new Map<string, ForgeReaction>()
  for (const award of awarded.awardEmoji?.nodes ?? []) {
    const known = reactions.get(award.name) ?? { name: award.name, emoji: award.emoji, count: 0, mine: false }
    reactions.set(award.name, { ...known, count: known.count + 1, mine: known.mine || (viewer !== null && award.user?.username === viewer) })
  }
  return [...reactions.values()]
}

/** Fields some editions or versions of GitLab lack, by the name GitLab gives when it refuses them, with their text. */
const OPTIONAL_FIELDS: Record<string, string> = {
  reviewState: 'mergeRequestInteraction { reviewState }',
  approvedBy: `approvedBy { nodes { ${USER_FIELDS} } }`,
  approvalsRequired: 'approvalsRequired',
  approvalState: `approvalState { rules { name approvalsRequired approved approvedBy { nodes { ${USER_FIELDS} } } } }`,
  mergeabilityChecks: 'mergeabilityChecks { identifier status }',
  availableAutoMergeStrategies: 'availableAutoMergeStrategies',
  mergeTrainCar: 'mergeTrainCar { id index }',
  mergeTrains: 'mergeTrains(first: 20) { nodes { targetBranch cars { count } } }',
  autoMergeStrategy: 'autoMergeStrategy',
  maxAccessLevel: 'maxAccessLevel { integerValue }',
  mergeAfter: 'mergeRequests(first: 1) { nodes { mergeAfter } }',
  codeQualityReportSummary: 'codeQualityReportSummary { count }',
  securityReportSummary: `securityReportSummary { ${['sast', 'dast', 'dependencyScanning', 'containerScanning', 'secretDetection', 'coverageFuzzing', 'apiFuzzing', 'clusterImageScanning'].map(scanner => `${scanner} { vulnerabilitiesCount }`).join(' ')} }`,
  enabledSecurityScans: 'enabledSecurityScans { ready sast dast dependencyScanning containerScanning secretDetection coverageFuzzing apiFuzzing }',
  workItemRelations: 'workItemRelations(first: 50) { nodes { id fromMrDescription linkType workItem { iid title state webUrl workItemType { name } } } }',
  codequalityReportsComparer: `codequalityReportsComparer { status report { ${['newErrors', 'resolvedErrors'].map(list => `${list} { description engineName filePath line severity webUrl }`).join(' ')} } }`
}

/** The names GitLab gives for a field missing from its schema, each with the optional field it belongs to. */
const MISSING_NAMES: Record<string, string> = {
  mergeRequestInteraction: 'reviewState',
  reviewState: 'reviewState',
  approvedBy: 'approvedBy',
  approvalsRequired: 'approvalsRequired',
  approvalState: 'approvalState',
  rules: 'approvalState',
  mergeabilityChecks: 'mergeabilityChecks',
  availableAutoMergeStrategies: 'availableAutoMergeStrategies',
  mergeTrainCar: 'mergeTrainCar',
  mergeTrains: 'mergeTrains',
  cars: 'mergeTrains',
  autoMergeStrategy: 'autoMergeStrategy',
  maxAccessLevel: 'maxAccessLevel',
  integerValue: 'maxAccessLevel',
  mergeAfter: 'mergeAfter',
  codeQualityReportSummary: 'codeQualityReportSummary',
  securityReportSummary: 'securityReportSummary',
  workItems: 'workItems',
  enabledSecurityScans: 'enabledSecurityScans',
  ready: 'enabledSecurityScans',
  codequalityReportsComparer: 'codequalityReportsComparer',
  newErrors: 'codequalityReportsComparer',
  resolvedErrors: 'codequalityReportsComparer',
  engineName: 'codequalityReportsComparer',
  findingReportsComparer: 'findingReportsComparer',
  workItemRelations: 'workItemRelations',
  fromMrDescription: 'workItemRelations',
  linkType: 'workItemRelations',
  workItem: 'workItemRelations',
  workItemType: 'workItemRelations',
  ...Object.fromEntries(['sast', 'dast', 'dependencyScanning', 'containerScanning', 'secretDetection', 'coverageFuzzing', 'apiFuzzing', 'clusterImageScanning', 'vulnerabilitiesCount'].map(scanner => [scanner, 'securityReportSummary']))
}

/** The state of each status of a pipeline or a job of GitLab. */
const CHECK_STATES: Record<string, ForgeCheckState> = {
  SUCCESS: 'success',
  FAILED: 'failure',
  RUNNING: 'running',
  CANCELED: 'canceled',
  CANCELING: 'canceled',
  SKIPPED: 'skipped',
  MANUAL: 'manual',
  SCHEDULED: 'manual'
}

/** The optional fields each instance of GitLab refused, by origin, left out of the next queries. */
const refusedFields = new Map<string, Set<string>>()

/** The state of GitLab of each state of a list. */
const LIST_STATES: Record<ForgeListState, string> = { open: 'opened', merged: 'merged', closed: 'closed', all: 'all' }

const STATES: Record<string, ForgeItemState> = { opened: 'open', locked: 'open', closed: 'closed', merged: 'merged' }

const REVIEWER_STATES: Record<string, ForgeReviewerState> = { APPROVED: 'approved', REQUESTED_CHANGES: 'changesRequested', REVIEWED: 'commented' }

const CHECKS: Record<string, PullRequestChecks> = {
  SUCCESS: 'success',
  FAILED: 'failure',
  RUNNING: 'pending',
  PENDING: 'pending',
  CREATED: 'pending',
  PREPARING: 'pending',
  WAITING_FOR_RESOURCE: 'pending',
  WAITING_FOR_CALLBACK: 'pending',
  SCHEDULED: 'pending'
}

const SORTS: Record<ForgeListQuery['sort'], string> = { createdDesc: 'CREATED_DESC', createdAsc: 'CREATED_ASC', updatedDesc: 'UPDATED_DESC', updatedAsc: 'UPDATED_ASC' }

/** A file uploaded to a project of GitLab, `<secret>/<name>`: the secret of its folder, then its name. */
export const GITLAB_UPLOAD = /^([\da-f]{32})\/([^/]+)$/

/** The mark starting the title of a draft merge request and the spaces after it, as GitLab recognizes and removes them. */
export const DRAFT_TITLE = /^(?:\[draft\]|\(draft\)|draft:)[ \t\r\n\f\v]*/i

/** A person of GitLab, as the queries read it. */
export interface GitlabUserNode {
  username: string
  name: string | null
  avatarUrl: string | null
  webUrl: string | null
}

/** A merge request or an issue of GitLab, as the queries read it. */
export interface GitlabItemNode {
  iid: string
  title: string
  webUrl: string
  description: string | null
  createdAt: string
  updatedAt: string
  state: string
  author: GitlabUserNode | null
  assignees: { nodes: GitlabUserNode[] } | null
  labels: { nodes: { title: string, color: string | null }[] } | null
  milestone: { title: string } | null
  userNotesCount: number | null
}

/** A merge request of GitLab, as the queries read it, the optional fields absent where the instance lacks them. */
export interface GitlabMergeRequestNode extends GitlabItemNode {
  draft: boolean
  sourceBranch: string
  targetBranch: string
  detailedMergeStatus: string | null
  headPipeline: { status: string } | null
  reviewers: { nodes: (GitlabUserNode & { mergeRequestInteraction?: { reviewState: string | null } | null })[] } | null
  approvedBy?: { nodes: { username: string }[] } | null
  approvalsRequired?: number | null
}

/**
 * Writes an optional field of a query, unless the instance refused it.
 * @param refused The optional fields left out.
 * @param name The field, by the name GitLab gives when it refuses it.
 * @returns Its text, empty when left out.
 */
export function optionalField (refused: ReadonlySet<string>, name: string): string {
  return refused.has(name) ? '' : OPTIONAL_FIELDS[name]
}

/**
 * Writes the fields read of the items of a kind, without the optional fields an instance refused.
 * @param kind What is read.
 * @param refused The optional fields left out.
 * @returns The fields.
 */
function itemFields (kind: ForgeKind, refused: ReadonlySet<string>): string {
  const optional = (name: string): string => optionalField(refused, name)
  const base = `iid title webUrl description createdAt updatedAt state author { ${USER_FIELDS} } assignees { nodes { ${USER_FIELDS} } }
    labels { nodes { title color } } milestone { title } userNotesCount`
  if (kind === 'issues') {
    return base
  }
  return `${base} draft sourceBranch targetBranch detailedMergeStatus headPipeline { status }
    reviewers { nodes { ${USER_FIELDS} ${optional('reviewState')} } } ${optional('approvedBy')} ${optional('approvalsRequired')}`
}

/**
 * Sends a GraphQL query to GitLab; when the instance lacks optional fields, sends it again without them, and leaves them
 * out of the next queries to that instance.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param query Writes the query without the optional fields given.
 * @param variables Its variables.
 * @returns What the query reads.
 * @throws {ForgeError} When GitLab refuses the query for another reason, or fails.
 */
export async function queryGitlab<T> (repository: ForgeRepository, token: string | null, query: (refused: ReadonlySet<string>) => string, variables: Record<string, unknown>): Promise<T> {
  const origin = new URL(repository.webUrl).origin
  const refused = refusedFields.get(origin) ?? new Set<string>()
  for (;;) {
    const answer = await requestJson<{ data?: T | null, errors?: { message: string }[] }>('GitLab', `${origin}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'PRIVATE-TOKEN': token } : {}) },
      body: JSON.stringify({ query: query(refused), variables })
    })
    if (!answer.errors?.length && answer.data) {
      return answer.data
    }
    const missing = (answer.errors ?? []).map(error => MISSING_NAMES[/^Field '(\w+)' doesn't exist on type/.exec(error.message)?.[1] ?? ''])
    if (!missing.length || missing.some(name => !name || refused.has(name))) {
      throw new ForgeError(200, `GitLab: ${answer.errors?.map(error => error.message).join(', ') || 'no answer'}`)
    }
    missing.forEach(name => refused.add(name))
    refusedFields.set(origin, refused)
  }
}

/**
 * Reads a person of GitLab.
 * @param user The person as GitLab gives it.
 * @param origin The origin of the instance, from which its addresses are resolved.
 * @returns The person.
 */
export function userOf (user: GitlabUserNode, origin: string): ForgeUser {
  return { username: user.username, name: user.name || user.username, avatarUrl: absoluteUrl(user.avatarUrl, origin), url: absoluteUrl(user.webUrl, origin) }
}

/**
 * Reads what every item of GitLab has.
 * @param item The merge request or the issue.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @returns The item.
 */
function baseOf (item: GitlabItemNode, viewer: string | null, origin: string): IssuePayload {
  const assignees = (item.assignees?.nodes ?? []).map(user => userOf(user, origin))
  return {
    number: Number(item.iid),
    title: item.title,
    url: item.webUrl,
    author: item.author ? userOf(item.author, origin) : null,
    body: item.description ?? '',
    labels: (item.labels?.nodes ?? []).map((label): ForgeLabel => ({ name: label.title, color: labelColor(label.color) })),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    state: STATES[item.state] ?? 'open',
    milestone: item.milestone?.title ?? null,
    comments: item.userNotesCount ?? 0,
    mine: viewer !== null && item.author?.username === viewer,
    assignees,
    assigned: viewer !== null && assignees.some(assignee => assignee.username === viewer)
  }
}

/**
 * Reads a merge request of GitLab.
 * @param mergeRequest The merge request.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @returns The pull request.
 */
export function gitlabPullRequest (mergeRequest: GitlabMergeRequestNode, viewer: string | null, origin: string): PullRequestPayload {
  const base = baseOf(mergeRequest, viewer, origin)
  const reviewers = (mergeRequest.reviewers?.nodes ?? []).map((reviewer): ForgeReviewer => ({
    ...userOf(reviewer, origin),
    state: REVIEWER_STATES[reviewer.mergeRequestInteraction?.reviewState ?? ''] ?? 'pending'
  }))
  const given = mergeRequest.approvedBy ? mergeRequest.approvedBy.nodes.length : reviewers.filter(reviewer => reviewer.state === 'approved').length
  const status = mergeRequest.detailedMergeStatus
  return {
    ...base,
    title: mergeRequest.draft ? mergeRequest.title.replace(DRAFT_TITLE, '') : mergeRequest.title,
    branch: mergeRequest.sourceBranch,
    base: mergeRequest.targetBranch,
    draft: mergeRequest.draft,
    checks: CHECKS[mergeRequest.headPipeline?.status ?? ''] ?? null,
    review: status === 'REQUESTED_CHANGES' ? 'changesRequested' : status === 'NOT_APPROVED' ? 'required' : given ? 'approved' : null,
    reviewRequested: base.state === 'open' && viewer !== null && reviewers.some(reviewer => reviewer.username === viewer),
    reviewers,
    approvals: { given, required: mergeRequest.approvalsRequired ?? null }
  }
}

/**
 * Reads an issue of GitLab.
 * @param issue The issue.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @returns The issue.
 */
export function gitlabIssue (issue: GitlabItemNode, viewer: string | null, origin: string): IssuePayload {
  return baseOf(issue, viewer, origin)
}

/**
 * Writes the variables filtering a list of GitLab.
 * @param kind What the list shows.
 * @param query What the items match.
 * @returns The variables.
 */
function filterVariables (kind: ForgeKind, query: ForgeListQuery): Record<string, unknown> {
  const kept = (filter: ForgeListQuery['author']): string | null => (filter && !filter.exclude ? filter.username : null)
  const left = (filter: ForgeListQuery['author']): string | null => (filter?.exclude ? filter.username : null)
  const mergeRequests = kind === 'pullRequests'
  const not = Object.fromEntries(Object.entries({
    authorUsername: left(query.author) && (mergeRequests ? left(query.author) : [left(query.author)]),
    assigneeUsernames: left(query.assignee) && [left(query.assignee)],
    reviewerUsername: mergeRequests ? left(query.reviewer) : null
  }).filter(([, value]) => value))
  return {
    search: query.search.trim() || null,
    author: kept(query.author),
    assignee: kept(query.assignee),
    labels: query.labels.length ? query.labels : null,
    milestone: query.milestone === null ? null : (mergeRequests ? query.milestone : [query.milestone]),
    not: Object.keys(not).length ? not : null,
    ...(mergeRequests ? { reviewer: kept(query.reviewer), draft: query.draft } : {})
  }
}

/**
 * Writes the query reading a page of a list of GitLab.
 * @param kind What the list shows.
 * @param refused The optional fields left out.
 * @returns The query.
 */
function listQuery (kind: ForgeKind, refused: ReadonlySet<string>): string {
  const mergeRequests = kind === 'pullRequests'
  const list = mergeRequests ? 'mergeRequests' : 'issues'
  const filters = mergeRequests
    ? 'search: $search, authorUsername: $author, assigneeUsername: $assignee, reviewerUsername: $reviewer, labelName: $labels, milestoneTitle: $milestone, draft: $draft, not: $not'
    : 'search: $search, authorUsername: $author, assigneeUsername: $assignee, labelName: $labels, milestoneTitle: $milestone, not: $not'
  const variables = mergeRequests
    ? '$state: MergeRequestState!, $sort: MergeRequestSort, $reviewer: String, $milestone: String, $draft: Boolean, $not: MergeRequestsResolverNegatedParams'
    : '$state: IssuableState!, $sort: IssueSort, $milestone: [String], $not: NegatedIssueFilterInput'
  return `query ($path: ID!, $first: Int!, $after: String, $search: String, $author: String, $assignee: String, $labels: [String], ${variables}) {
  currentUser { username }
  project(fullPath: $path) {
    page: ${list}(state: $state, sort: $sort, ${filters}, first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ${itemFields(kind, refused)} }
    }
  }
}`
}

/** A page of a list of GitLab, as {@link listQuery} reads it. */
interface GitlabListAnswer<T> {
  currentUser: { username: string } | null
  project: { page: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: T[] } } | null
}

/**
 * Reads a page of a list of a project of GitLab.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind What the list shows.
 * @param query What the items match, and their order; a list of merged issues shows the open ones.
 * @param after Where the page starts, null for the first page.
 * @param read Turns an item of GitLab into an item of the devtool.
 * @param size How many items the page holds.
 * @returns The page.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function readGitlabList<T, R> (
  repository: ForgeRepository,
  token: string | null,
  kind: ForgeKind,
  query: ForgeListQuery,
  after: string | null,
  read: (node: R, viewer: string | null, origin: string) => T,
  size = LIST_PAGE_SIZE
): Promise<ForgeList<T>> {
  const state = kind === 'issues' && query.state === 'merged' ? 'open' : query.state
  const answer = await queryGitlab<GitlabListAnswer<R>>(repository, token, refused => listQuery(kind, refused), {
    path: repository.path,
    first: size,
    after,
    state: LIST_STATES[state],
    sort: SORTS[query.sort],
    ...filterVariables(kind, query)
  })
  const project = answer.project
  if (!project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const viewer = answer.currentUser?.username ?? null
  const origin = new URL(repository.webUrl).origin
  return {
    viewer,
    items: project.page.nodes.map(node => read(node, viewer, origin)),
    next: project.page.pageInfo.hasNextPage ? project.page.pageInfo.endCursor : null
  }
}

/** The argument of a list of GitLab each variable of {@link filterVariables} gives. */
const FILTER_ARGUMENTS: Record<string, string> = {
  search: 'search',
  author: 'authorUsername',
  assignee: 'assigneeUsername',
  reviewer: 'reviewerUsername',
  labels: 'labelName',
  milestone: 'milestoneTitle',
  draft: 'draft',
  not: 'not'
}

/**
 * Writes a value as a literal of GraphQL: strings quoted and escaped, lists and objects written out.
 * @param value The value: a string, a number, a boolean, a list or an object of these.
 * @returns The literal.
 */
function graphqlLiteral (value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(graphqlLiteral).join(', ')}]`
  }
  if (typeof value === 'object' && value !== null) {
    return `{ ${Object.entries(value).map(([name, entry]) => `${name}: ${graphqlLiteral(entry)}`).join(', ')} }`
  }
  return JSON.stringify(value)
}

/**
 * Counts the items of a kind of a project of GitLab each query keeps, in one query.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind What is counted.
 * @param queries What the items counted match; a query of merged issues counts the open ones.
 * @returns How many items each query keeps, in order.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function countGitlab (repository: ForgeRepository, token: string | null, kind: ForgeKind, queries: readonly ForgeListQuery[]): Promise<number[]> {
  if (!queries.length) {
    return []
  }
  const list = kind === 'pullRequests' ? 'mergeRequests' : 'issues'
  const counts = queries.map((query, index) => {
    const state = kind === 'issues' && query.state === 'merged' ? 'open' : query.state
    const filters = Object.entries(filterVariables(kind, query)).filter(([, value]) => value !== null).map(([name, value]) => `${FILTER_ARGUMENTS[name]}: ${graphqlLiteral(value)}`)
    return `c${index}: ${list}(${[`state: ${LIST_STATES[state]}`, ...filters].join(', ')}) { count }`
  })
  const answer = await queryGitlab<{ project: Record<string, { count: number }> | null }>(repository, token, () => `query ($path: ID!) { project(fullPath: $path) { ${counts.join(' ')} } }`, { path: repository.path })
  const project = answer.project
  if (!project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  return queries.map((_query, index) => project[`c${index}`]?.count ?? 0)
}

/**
 * Reads a merge request or an issue of a project of GitLab.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind What is read.
 * @param number The number of the item.
 * @param read Turns an item of GitLab into an item of the devtool.
 * @returns The username of the token and the item, null when the project holds none of that kind and number.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function readGitlabItem<T, R> (
  repository: ForgeRepository,
  token: string | null,
  kind: ForgeKind,
  number: number,
  read: (node: R, viewer: string | null, origin: string) => T
): Promise<{ viewer: string | null, item: T | null }> {
  const field = kind === 'pullRequests' ? 'mergeRequest' : 'issue'
  const answer = await queryGitlab<{ currentUser: { username: string } | null, project: { item: R | null } | null }>(
    repository,
    token,
    refused => `query ($path: ID!, $iid: String!) { currentUser { username } project(fullPath: $path) { item: ${field}(iid: $iid) { ${itemFields(kind, refused)} } } }`,
    { path: repository.path, iid: String(number) }
  )
  if (!answer.project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const viewer = answer.currentUser?.username ?? null
  return { viewer, item: answer.project.item ? read(answer.project.item, viewer, new URL(repository.webUrl).origin) : null }
}

/** Why GitLab would not merge a merge request now, by its detailed merge status. */
const MERGE_CHECKS: Record<string, { label: string, fix: ForgeMergeCheck['fix'] }> = {
  CI_MUST_PASS: { label: 'The pipeline must succeed', fix: null },
  CI_STILL_RUNNING: { label: 'The pipeline is still running', fix: null },
  DISCUSSIONS_NOT_RESOLVED: { label: 'Open threads must be resolved', fix: 'threads' },
  DRAFT_STATUS: { label: 'It must not be a draft', fix: 'ready' },
  NOT_APPROVED: { label: 'All required approvals must be given', fix: 'reviewers' },
  REQUESTED_CHANGES: { label: 'Change requests must be approved by the person who asked for them', fix: null },
  CONFLICT: { label: 'Merge conflicts must be resolved', fix: 'conflicts' },
  NEED_REBASE: { label: 'It must be rebased, a fast-forward merge being impossible', fix: 'update' },
  BLOCKED_STATUS: { label: 'The merge requests it depends on must be merged', fix: null },
  MERGE_REQUEST_BLOCKED: { label: 'The merge requests it depends on must be merged', fix: null },
  NOT_OPEN: { label: 'It must be open', fix: null },
  UNCHECKED: { label: 'GitLab is checking whether it can be merged', fix: null },
  CHECKING: { label: 'GitLab is checking whether it can be merged', fix: null },
  PREPARING: { label: 'GitLab is preparing it', fix: null },
  APPROVALS_SYNCING: { label: 'GitLab is reading its approvals', fix: null },
  EXTERNAL_STATUS_CHECKS: { label: 'External status checks must pass', fix: null },
  STATUS_CHECKS_MUST_PASS: { label: 'External status checks must pass', fix: null },
  JIRA_ASSOCIATION: { label: 'It must mention a Jira issue', fix: null },
  JIRA_ASSOCIATION_MISSING: { label: 'It must mention a Jira issue', fix: null },
  LOCKED_PATHS: { label: 'It must not change locked files', fix: null },
  LOCKED_LFS_FILES: { label: 'It must not change locked LFS files', fix: null },
  MERGE_TIME: { label: 'Its merge time must be reached', fix: null },
  SECURITY_POLICIES_VIOLATIONS: { label: 'All security policy rules must be satisfied', fix: null },
  SECURITY_POLICY_VIOLATIONS: { label: 'All security policy rules must be satisfied', fix: null },
  SECURITY_POLICY_PIPELINE_CHECK: { label: 'The security policy pipeline must succeed', fix: null },
  TITLE_NOT_MATCHING: { label: 'Its title must follow the rules of the project', fix: null },
  TITLE_REGEX: { label: 'Its title must follow the rules of the project', fix: null },
  COMMITS_STATUS: { label: 'Its source branch must exist and hold commits', fix: null }
}

/** The state of each status of a mergeability check of GitLab, a check not applying left out. */
const MERGE_CHECK_STATES: Record<string, ForgeMergeCheckState> = { SUCCESS: 'success', FAILED: 'failure', CHECKING: 'pending', WARNING: 'warning' }

/** The order the conditions of a merge are shown in, by their state: those not met first. */
const MERGE_CHECK_ORDER: ForgeMergeCheckState[] = ['failure', 'pending', 'warning', 'success']

/**
 * Reads the conditions GitLab checks before merging a merge request: each check when GitLab lists them, else the one
 * its merge status names.
 * @param checks The mergeability checks, null when this GitLab does not list them.
 * @param status The detailed merge status.
 * @returns The conditions, those not met first.
 */
function mergeChecksOf (checks: { identifier: string, status: string }[] | null | undefined, status: string): ForgeMergeCheck[] {
  const found = checks
    ? checks.flatMap(check => (MERGE_CHECK_STATES[check.status] ? [{ id: check.identifier, state: MERGE_CHECK_STATES[check.status] }] : []))
    : status && status !== 'MERGEABLE' ? [{ id: status, state: 'failure' as const }] : []
  return found
    .map(check => ({ ...check, label: MERGE_CHECKS[check.id]?.label ?? check.id.toLowerCase().replaceAll('_', ' '), fix: MERGE_CHECKS[check.id]?.fix ?? null }))
    .sort((first, second) => MERGE_CHECK_ORDER.indexOf(first.state) - MERGE_CHECK_ORDER.indexOf(second.state))
}

/** The fields telling whether the person follows an item, whether it is locked, and the to-do item the person has about it. */
const FOLLOW_FIELDS = `subscribed discussionLocked currentUserTodos(state: pending, first: 1) { nodes { id } }
  participants(first: 30) { nodes { ${USER_FIELDS} } } timeEstimate totalTimeSpent`

/** The scanners whose vulnerabilities the security report of a pipeline of GitLab counts. */
const SECURITY_SCANNERS = ['sast', 'dast', 'dependencyScanning', 'containerScanning', 'secretDetection', 'coverageFuzzing', 'apiFuzzing', 'clusterImageScanning'] as const

/** The detail of a merge request or an issue of GitLab, as {@link readGitlabDetail} reads it. */
interface GitlabDetailNode extends GitlabAwarded {
  id: string
  descriptionHtml: string | null
  diffHeadSha?: string | null
  detailedMergeStatus?: string | null
  conflicts?: boolean
  squash?: boolean
  squashOnMerge?: boolean
  squashReadOnly?: boolean
  shouldRemoveSourceBranch?: boolean | null
  forceRemoveSourceBranch?: boolean | null
  autoMergeEnabled?: boolean
  approvedBy?: { nodes: GitlabUserNode[] } | null
  approvalState?: { rules: { name: string, approvalsRequired: number, approved: boolean, approvedBy: { nodes: GitlabUserNode[] } | null }[] } | null
  resolvableDiscussionsCount?: number | null
  resolvedDiscussionsCount?: number | null
  mergeabilityChecks?: { identifier: string, status: string }[] | null
  defaultMergeCommitMessage?: string | null
  defaultSquashCommitMessage?: string | null
  commitCount?: number | null
  targetBranch?: string
  shouldBeRebased?: boolean
  rebaseInProgress?: boolean
  mergedAt?: string | null
  mergeUser?: GitlabUserNode | null
  author?: { username: string } | null
  mergeCommitSha?: string | null
  sourceBranchExists?: boolean
  state?: string
  closedAt?: string | null
  sourceProjectId?: number | null
  workItemRelations?: { nodes: { id: string, fromMrDescription: boolean, linkType: string, workItem: { iid: string, title: string, state: string | null, webUrl: string | null, workItemType: { name: string } | null } | null }[] } | null
  targetProjectId?: number | null
  availableAutoMergeStrategies?: string[] | null
  mergeTrainCar?: { id: string, index: number | null } | null
  autoMergeStrategy?: string | null
  headPipeline?: {
    id: string
    iid: string
    sha: string | null
    createdAt: string | null
    warnings: boolean
    status: string
    path: string | null
    userPermissions?: { updatePipeline: boolean } | null
    stages: { nodes: { name: string, jobs: { nodes: { id: string, name: string, status: string | null, duration: number | null, allowFailure: boolean | null, detailedStatus: { detailsPath: string | null } | null }[] } | null }[] } | null
    testReportSummary?: { total: { count: number | null, failed: number | null, skipped: number | null, error: number | null } } | null
    codeQualityReportSummary?: { count: number | null } | null
    securityReportSummary?: Partial<Record<typeof SECURITY_SCANNERS[number], { vulnerabilitiesCount: number | null } | null>> | null
  } | null
  subscribed: boolean | null
  discussionLocked: boolean
  currentUserTodos: { nodes: { id: string }[] } | null
  participants: { nodes: GitlabUserNode[] } | null
  timeEstimate: number
  totalTimeSpent: number
  userPermissions: {
    updateMergeRequest?: boolean
    adminMergeRequest?: boolean
    updateIssue?: boolean
    adminIssue?: boolean
    createNote: boolean
    canMerge?: boolean
    canApprove?: boolean
    reopenIssue?: boolean
    pushToSourceBranch?: boolean
    removeSourceBranch?: boolean
    revertOnCurrentMergeRequest?: boolean
    cherryPickOnCurrentMergeRequest?: boolean
  }
}

/**
 * Tells where a pipeline or a job of GitLab stands.
 * @param status Its status.
 * @returns Its state, pending for a status not started yet.
 */
export function checkState (status: string | null): ForgeCheckState {
  return CHECK_STATES[status ?? ''] ?? 'pending'
}

/**
 * Reads what the page of a merge request or an issue of GitLab shows besides its row.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind What the item is.
 * @param number Its number.
 * @returns What its page shows, null when the project holds no such item.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function readGitlabDetail (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number): Promise<Omit<ForgeItemDetail, 'media'> | null> {
  const mergeRequest = kind === 'pullRequests'
  const fields = (refused: ReadonlySet<string>): string => (mergeRequest
    ? `id descriptionHtml ${AWARD_FIELDS} diffHeadSha detailedMergeStatus conflicts squash squashOnMerge squashReadOnly shouldRemoveSourceBranch forceRemoveSourceBranch autoMergeEnabled
       resolvableDiscussionsCount resolvedDiscussionsCount defaultMergeCommitMessage defaultSquashCommitMessage commitCount targetBranch shouldBeRebased rebaseInProgress
       mergedAt mergeUser { ${USER_FIELDS} } author { username } mergeCommitSha sourceBranchExists state closedAt sourceProjectId targetProjectId ${optionalField(refused, 'workItemRelations')}
       ${optionalField(refused, 'approvedBy')} ${optionalField(refused, 'approvalState')} ${optionalField(refused, 'mergeabilityChecks')} ${optionalField(refused, 'availableAutoMergeStrategies')} ${optionalField(refused, 'mergeTrainCar')} ${optionalField(refused, 'autoMergeStrategy')}
       headPipeline { id iid sha createdAt warnings status path userPermissions { updatePipeline } stages { nodes { name jobs { nodes { id name status duration allowFailure detailedStatus { detailsPath } } } } }
         testReportSummary { total { count failed skipped error } } ${optionalField(refused, 'codeQualityReportSummary')} ${optionalField(refused, 'securityReportSummary')} }
       ${FOLLOW_FIELDS} userPermissions { updateMergeRequest adminMergeRequest createNote canMerge canApprove pushToSourceBranch removeSourceBranch revertOnCurrentMergeRequest cherryPickOnCurrentMergeRequest }`
    : `id descriptionHtml ${refused.has('workItems') ? AWARD_FIELDS : ''} ${FOLLOW_FIELDS} userPermissions { updateIssue adminIssue createNote reopenIssue }`)
  const answer = await queryGitlab<{ currentUser: { username: string } | null, project: { userPermissions?: { createIssue: boolean, adminIssue: boolean, pushCode: boolean } | null, onlyAllowMergeIfPipelineSucceeds?: boolean | null, mergeTrains?: { nodes: { targetBranch: string, cars: { count: number } | null }[] } | null, item: GitlabDetailNode | null, workItems?: { nodes: { widgets: Partial<GitlabAwarded>[] }[] } | null } | null }>(
    repository,
    token,
    refused => `query ($path: ID!, $iid: String!) {
  currentUser { username }
  project(fullPath: $path) {
    userPermissions { createIssue adminIssue pushCode }
    ${mergeRequest ? `onlyAllowMergeIfPipelineSucceeds ${optionalField(refused, 'mergeTrains')}` : ''}
    item: ${mergeRequest ? 'mergeRequest' : 'issue'}(iid: $iid) { ${fields(refused)} }
    ${mergeRequest || refused.has('workItems') ? '' : `workItems(iid: $iid, first: 1) { nodes { widgets { ... on WorkItemWidgetAwardEmoji { ${AWARD_FIELDS} } } } }`}
  }
}`,
    { path: repository.path, iid: String(number) }
  )
  if (!answer.project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const item = answer.project.item
  if (!item) {
    return null
  }
  const permissions = item.userPermissions
  const metadata = (permissions.adminMergeRequest ?? permissions.adminIssue) === true
  const viewer = answer.currentUser?.username ?? null
  const status = item.detailedMergeStatus ?? ''
  const strategies = new Set((item.availableAutoMergeStrategies ?? []).map(strategy => strategy.toLowerCase()))
  const train = strategies.has('merge_train') || strategies.has('add_to_merge_train_when_checks_pass') || Boolean(item.autoMergeStrategy?.toLowerCase().includes('merge_train')) || Boolean(item.mergeTrainCar)
  const trainSize = answer.project.mergeTrains?.nodes.find(node => node.targetBranch === item.targetBranch)?.cars?.count ?? null
  const origin = new URL(repository.webUrl).origin
  const approvedBy = (item.approvedBy?.nodes ?? []).map(user => userOf(user, origin))
  const pipeline = item.headPipeline
  const tests = pipeline?.testReportSummary?.total
  const security = pipeline?.securityReportSummary
  const vulnerabilities = security ? SECURITY_SCANNERS.reduce((sum, scanner) => sum + (security[scanner]?.vulnerabilitiesCount ?? 0), 0) : null
  const checks: ForgeChecks | null = pipeline
    ? {
        id: pipeline.id,
        label: `#${pipeline.iid}`,
        sha: pipeline.sha,
        createdAt: pipeline.createdAt,
        warnings: pipeline.warnings,
        state: checkState(pipeline.status),
        url: absoluteUrl(pipeline.path, origin),
        checks: (pipeline.stages?.nodes ?? []).flatMap(stage => (stage.jobs?.nodes ?? []).map((job): ForgeCheck => ({
          id: job.id,
          name: job.name,
          group: stage.name,
          state: checkState(job.status),
          url: absoluteUrl(job.detailedStatus?.detailsPath, origin),
          duration: job.duration ?? null,
          required: null,
          allowFailure: job.allowFailure === true,
          job: true
        }))),
        reports: {
          tests: tests?.count ? { total: tests.count, failed: tests.failed ?? 0, skipped: tests.skipped ?? 0, errors: tests.error ?? 0 } : null,
          codeQuality: pipeline.codeQualityReportSummary?.count ?? null,
          vulnerabilities: vulnerabilities === 0 ? null : vulnerabilities
        }
      }
    : null
  return {
    id: item.id,
    html: item.descriptionHtml ?? '',
    reactions: reactionsOf({ awardEmoji: answer.project.workItems?.nodes[0]?.widgets.find(widget => widget.awardEmoji)?.awardEmoji ?? item.awardEmoji }, viewer),
    subscribed: item.subscribed,
    locked: item.discussionLocked,
    todo: item.currentUserTodos?.nodes[0]?.id ?? null,
    participants: (item.participants?.nodes ?? []).map(user => userOf(user, origin)),
    time: { estimate: item.timeEstimate, spent: item.totalTimeSpent },
    permissions: {
      update: (permissions.updateMergeRequest ?? permissions.updateIssue) === true,
      comment: permissions.createNote,
      // GitLab takes award_emoji away exactly where it takes create_note away (IssuablePolicy, locked discussions).
      react: permissions.createNote,
      close: (permissions.updateMergeRequest ?? permissions.updateIssue ?? permissions.reopenIssue) === true,
      approve: permissions.canApprove === true,
      merge: permissions.canMerge === true,
      cancelAutoMerge: permissions.canMerge === true || (viewer !== null && item.author?.username === viewer),
      labels: metadata,
      assign: metadata,
      triage: metadata,
      lock: metadata,
      // GitLab gives mark_note_as_internal to the roles that have admin_issue on the project (Planner, Reporter and up).
      internal: answer.project.userPermissions?.adminIssue === true,
      push: permissions.pushToSourceBranch === true,
      createBranch: answer.project.userPermissions?.pushCode === true,
      deleteBranch: permissions.removeSourceBranch === true,
      revert: permissions.revertOnCurrentMergeRequest === true,
      cherryPick: permissions.cherryPickOnCurrentMergeRequest === true,
      pipelines: pipeline?.userPermissions ? pipeline.userPermissions.updatePipeline : answer.project.userPermissions?.pushCode === true,
      createIssue: answer.project.userPermissions?.createIssue === true
    },
    pullRequest: mergeRequest
      ? {
          head: item.diffHeadSha ?? null,
          merge: {
            mergeable: status === 'MERGEABLE',
            checks: mergeChecksOf(item.mergeabilityChecks, status),
            conflicts: item.conflicts === true,
            target: item.targetBranch ?? '',
            commits: item.commitCount ?? null,
            messages: { merge: item.defaultMergeCommitMessage ?? null, squash: item.defaultSquashCommitMessage ?? null },
            update: item.shouldBeRebased || item.rebaseInProgress ? { rebase: true, merge: false, inProgress: item.rebaseInProgress === true } : null,
            autoMergeAvailable: strategies.has('merge_when_checks_pass') || strategies.has('add_to_merge_train_when_checks_pass'),
            immediate: permissions.canMerge === true && ((train && status === 'MERGEABLE') || (status === 'CI_STILL_RUNNING' && answer.project.onlyAllowMergeIfPipelineSucceeds === false)),
            queue: train ? { name: 'train', position: typeof item.mergeTrainCar?.index === 'number' ? item.mergeTrainCar.index + 1 : null, size: trainSize } : null,
            methods: ['merge'],
            fastForward: false,
            squash: { value: item.squashOnMerge ?? item.squash === true, editable: item.squashReadOnly !== true },
            deleteBranch: item.forceRemoveSourceBranch ?? item.shouldRemoveSourceBranch ?? null,
            autoMerge: item.autoMergeEnabled === true
          },
          approved: viewer !== null && approvedBy.some(user => user.username === viewer),
          approvalRevocable: true,
          reviewing: false,
          pendingReviewId: null,
          pendingComments: 0,
          pending: [],
          approvals: {
            approvedBy,
            rules: (item.approvalState?.rules ?? []).filter(rule => rule.approvalsRequired > 0).map(rule => ({
              name: rule.name,
              required: rule.approvalsRequired,
              approved: rule.approved,
              approvedBy: (rule.approvedBy?.nodes ?? []).map(user => userOf(user, origin))
            }))
          },
          checks,
          threads: item.resolvableDiscussionsCount ? { resolved: item.resolvedDiscussionsCount ?? 0, resolvable: item.resolvableDiscussionsCount } : null,
          merged: item.mergedAt
            ? {
                by: item.mergeUser ? userOf(item.mergeUser, origin) : null,
                at: item.mergedAt,
                commit: item.mergeCommitSha ?? null,
                squashed: item.squashOnMerge ?? item.squash === true,
                sourceBranchExists: item.sourceBranchExists !== false,
                closedIssues: [],
                cherryPickable: true
              }
            : null,
          closed: item.state === 'closed'
            ? { by: null, at: item.closedAt ?? null, sourceBranchExists: item.sourceBranchExists !== false }
            : null,
          fromFork: item.targetProjectId != null && (item.sourceProjectId ?? null) !== item.targetProjectId,
          linkedItems: item.workItemRelations ? item.workItemRelations.nodes.flatMap(linkedItemOf) : null,
          projects: null
        }
      : null
  }
}

/**
 * Reads a work item linked to a merge request, the link removable from the devtool unless the description writes it.
 * @param relation The link as GitLab gives it.
 * @returns The item, none when GitLab gives no work item, such as one the person may not see.
 */
function linkedItemOf (relation: NonNullable<GitlabDetailNode['workItemRelations']>['nodes'][number]): ForgeLinkedItem[] {
  const item = relation.workItem
  if (!item) {
    return []
  }
  return [{
    id: relation.fromMrDescription ? null : relation.id,
    link: relation.linkType === 'CLOSES' ? 'closes' : relation.linkType === 'RELATED' ? 'related' : 'mentioned',
    number: Number(item.iid),
    title: item.title,
    state: item.state === 'OPEN' ? 'open' : item.state === 'CLOSED' ? 'closed' : null,
    url: item.webUrl,
    type: item.workItemType?.name ?? null
  }]
}

/** The query of each field the filters of a list suggest, under the name `found`. */
const OPTION_QUERIES = {
  users: `found: projectMembers(search: $search, first: 20, after: $after) { nodes { user { ${USER_FIELDS} } } pageInfo { hasNextPage endCursor } }`,
  labels: 'found: labels(searchTerm: $search, first: 30, after: $after, includeAncestorGroups: true) { nodes { title color } pageInfo { hasNextPage endCursor } }',
  milestones: 'found: milestones(searchTitle: $search, first: 30, after: $after, includeAncestors: true) { nodes { title } pageInfo { hasNextPage endCursor } }'
}

/** A member, a label or a milestone GitLab suggests, as {@link OPTION_QUERIES} read them. */
interface GitlabOptionNode {
  user?: GitlabUserNode | null
  title?: string
  color?: string | null
}

/**
 * Reads what GitLab suggests for a filter of the lists of a project.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param field What is suggested.
 * @param search Words the suggestions hold, empty for any.
 * @param after Where the page starts, as the page before it gave it, null for the first page.
 * @returns A page of the suggestions.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function readGitlabOptions (repository: ForgeRepository, token: string | null, field: keyof typeof OPTION_QUERIES, search: string, after: string | null): Promise<ForgeOptions> {
  const answer = await queryGitlab<{ project: { found: { nodes: GitlabOptionNode[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } } | null }>(
    repository,
    token,
    () => `query ($path: ID!, $search: String, $after: String) { project(fullPath: $path) { ${OPTION_QUERIES[field]} } }`,
    { path: repository.path, search: search || null, after }
  )
  if (!answer.project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const { nodes, pageInfo } = answer.project.found
  const next = pageInfo.hasNextPage ? pageInfo.endCursor : null
  const origin = new URL(repository.webUrl).origin
  if (field === 'users') {
    return { field, next, options: nodes.flatMap(node => (node.user ? [userOf(node.user, origin)] : [])) }
  }
  if (field === 'labels') {
    return { field, next, options: nodes.flatMap((node): ForgeLabel[] => (node.title ? [{ name: node.title, color: labelColor(node.color) }] : [])) }
  }
  return { field, next, options: nodes.flatMap(node => (node.title ? [node.title] : [])) }
}

/** The saved replies of a place of GitLab. */
interface GitlabSavedReplies {
  nodes: { id: string, name: string, content: string }[]
}

/**
 * Reads the saved replies of the owner of a token, then those of the project and of its group, which only some
 * editions of GitLab keep and which are left out when GitLab refuses them.
 * @param repository The repository.
 * @param token The token.
 * @param search The words their name holds, empty for all.
 * @returns The saved replies, by name.
 */
export async function readGitlabSavedReplies (repository: ForgeRepository, token: string | null, search: string): Promise<ForgeOptions> {
  const list = `savedReplies(first: ${SAVED_REPLIES}) { nodes { id name content } }`
  const [personal, project, group] = await Promise.all([
    queryGitlab<{ currentUser: { savedReplies: GitlabSavedReplies | null } | null }>(repository, token, () => `query { currentUser { ${list} } }`, {}),
    queryGitlab<{ project: { savedReplies: GitlabSavedReplies | null } | null }>(repository, token, () => `query ($path: ID!) { project(fullPath: $path) { ${list} } }`, { path: repository.path }).catch(() => null),
    queryGitlab<{ project: { group: { savedReplies: GitlabSavedReplies | null } | null } | null }>(repository, token, () => `query ($path: ID!) { project(fullPath: $path) { group { ${list} } } }`, { path: repository.path }).catch(() => null)
  ])
  const scoped = (found: GitlabSavedReplies | null | undefined, scope: ForgeSavedReply['scope']): ForgeSavedReply[] => (found?.nodes ?? []).map(node => ({ id: node.id, name: node.name, content: node.content, scope }))
  const replies = [
    ...scoped(personal.currentUser?.savedReplies, 'personal'),
    ...scoped(project?.project?.savedReplies, 'project'),
    ...scoped(group?.project?.group?.savedReplies, 'group')
  ]
  return { field: 'savedReplies', next: null, options: savedRepliesMatching(replies, search) }
}

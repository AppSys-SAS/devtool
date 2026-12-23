import type { ForgeCommit, ForgeFileChange, ForgeItemBase, ForgeItemState, ForgeKind, ForgeLabel, ForgeListQuery, ForgeSavedReply, ForgeTimelinePage, ForgeUser, GitAvatar, GitFileChange } from '@appsys-sas/devtool-shared'
import { BRANCH_PAGE, CHANGE_PAGE_SIZE, CHANGE_PAGES, commitBody, ForgeError, forgeFile, type ForgeList, type GitForge, joinStates, labelColor, LIST_SIZE, patchLines, readBodySide, readPages, REQUEST_STATE_RANK, requestFile, requestJson, SAVED_REPLIES, savedRepliesMatching } from '../forge.js'
import { type ChangeSide, MAX_CHANGE_BYTES } from '../../status.js'
import {
  GITHUB_ISSUE_FIELDS,
  GITHUB_PULL_REQUEST_FIELDS,
  githubDetail,
  GITHUB_PROJECTS_QUERY,
  type GithubProjectsAnswer,
  githubProjects,
  type GithubDetailAnswer,
  githubDetailQuery,
  REFUSED_QUEUE_FIELD,
  githubIssue,
  type GithubItemNode,
  githubList,
  type GithubListAnswer,
  githubListQuery,
  githubPullRequest,
  type GithubPullRequestNode,
  githubSearch,
  ROLLUP_STATES
} from './items.js'
import {
  GITHUB_REVIEW_THREADS_QUERY,
  githubReviewThread,
  type GithubReviewThreadNode,
  githubTimelineEvent,
  type GithubTimelineNode,
  type GithubTimelinePage,
  githubTimelineQuery
} from './timeline.js'
import type { ForgeRepository } from '../../repository.js'
import { githubAct, githubPipelineAct } from './actions.js'
import { createGithubIssue, readGithubChoices, readGithubIssueForm } from './creation.js'
import { createGithubIssueBranch, createGithubPullRequest, readGithubPullRequestForm } from './pull-request-creation.js'
import { openGithubArtifact, readGithubArtifacts, readGithubBranchPipelines, readGithubJobLog, readGithubPipelines, readGithubWorkflows } from './pipelines.js'
import { readGithubReferences } from './references.js'
import { queryGithub, restApi, restInit } from './api.js'

/** The fields read of the items of each kind. */
const KIND_FIELDS: Record<ForgeKind, string> = { pullRequests: GITHUB_PULL_REQUEST_FIELDS, issues: GITHUB_ISSUE_FIELDS }

/** The fields read of each field the filters of a list suggest, under the name `found`. */
const OPTION_QUERIES = {
  users: 'found: assignableUsers(query: $search, first: 20, after: $after) { nodes { login name avatarUrl url } pageInfo { hasNextPage endCursor } }',
  labels: 'found: labels(query: $search, first: 30, after: $after) { nodes { name color } pageInfo { hasNextPage endCursor } }',
  milestones: 'found: milestones(query: $search, first: 30, after: $after, orderBy: { field: DUE_DATE, direction: DESC }) { nodes { title } pageInfo { hasNextPage endCursor } }',
  branches: `found: refs(refPrefix: "refs/heads/", query: $search, first: ${BRANCH_PAGE}, after: $after, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { title: name } pageInfo { hasNextPage endCursor } }`
}

/**
 * Writes the query reading the last changed items of a kind in each state, each state under its own name.
 * @param kind What the query reads.
 * @param states The states read.
 * @returns The query, taking `$owner` and `$name`.
 */
function listQuery (kind: ForgeKind, states: readonly ForgeItemState[]): string {
  const lists = states.map(state => `${state}: ${kind}(states: ${state.toUpperCase()}, first: ${LIST_SIZE}, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${KIND_FIELDS[kind]} } }`)
  return `query ($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    ${lists.join('\n    ')}
  }
}`
}

/** The most pages of 100 nodes of a list of an item read. */
const ITEM_PAGES = 10

/** A page of a list of GitHub. */
interface GithubConnection<T> {
  pageInfo: { hasNextPage: boolean, endCursor: string | null }
  nodes: T[]
}

/**
 * Reads every page of a list of a pull request or an issue, up to {@link ITEM_PAGES}.
 * @param repository The repository.
 * @param token The access token.
 * @param query The query of a page, reading the item as `item`, taking `$number` and the cursor `$after`.
 * @param number The number of the item.
 * @param field The list of the item the query reads.
 * @returns The nodes of the list, in order.
 */
async function readItemList<T> (repository: ForgeRepository, token: string | null, query: string, number: number, field: string): Promise<T[]> {
  const nodes: T[] = []
  let after: string | null = null
  for (let page = 0; page < ITEM_PAGES; page += 1) {
    const read: { repository: { item: Record<string, GithubConnection<T> | undefined> | null } } = await queryRepository(repository, token, query, { number, after })
    const list: GithubConnection<T> | undefined = read.repository.item?.[field]
    nodes.push(...(list?.nodes ?? []))
    if (!list?.pageInfo.hasNextPage) {
      break
    }
    after = list.pageInfo.endCursor
  }
  return nodes
}

/**
 * Reads a part of the timeline of a pull request or an issue from its end: its last events, or every
 * event before a cursor, up to {@link ITEM_PAGES} pages.
 * @param repository The repository.
 * @param token The access token.
 * @param kind Whether the item is a pull request or an issue.
 * @param number The number of the item.
 * @param page The last events, or every event before a cursor.
 * @returns The items, the oldest first, the cursor of those before them and about how many they are.
 */
async function readTimeline (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, page: ForgeTimelinePage): Promise<{ nodes: GithubTimelineNode[], before: string | null, remaining: number }> {
  const query = githubTimelineQuery(kind)
  const last = 'last' in page ? page.last : 100
  let before = 'before' in page ? page.before : null
  let nodes: GithubTimelineNode[] = []
  let total = 0
  for (let read = 0; read < ITEM_PAGES; read += 1) {
    const answer: { repository: { item: { timelineItems?: GithubTimelinePage } | null } } = await queryRepository(repository, token, query, { number, last, before })
    const list: GithubTimelinePage | undefined = answer.repository.item?.timelineItems
    nodes = [...(list?.nodes ?? []), ...nodes]
    total = list?.totalCount ?? 0
    before = list?.pageInfo.hasPreviousPage ? list.pageInfo.startCursor : null
    if ('last' in page || !before) {
      break
    }
  }
  return { nodes, before, remaining: before ? Math.max(total - nodes.length, 1) : 0 }
}

/**
 * Sends a GraphQL query about a repository to GitHub, or to GitHub Enterprise Server.
 * @param repository The repository, `<owner>/<name>`.
 * @param token The access token.
 * @param query The query, taking `$owner` and `$name`.
 * @param variables Its other variables.
 * @param missing Whether an object of the repository GitHub cannot find is read as null rather than refused.
 * @returns The username of the token and the repository as the query reads it.
 * @throws {ForgeError} Without token, for a path GitHub does not hold, or when GitHub refuses or fails.
 */
async function queryRepository<T> (repository: ForgeRepository, token: string | null, query: string, variables: Record<string, unknown> = {}, missing = false): Promise<{ viewer: string, repository: T }> {
  const data = await queryGithub<{ viewer: { login: string }, repository: T | null }>(repository, token, query, variables, missing)
  if (!data.repository) {
    throw new ForgeError(200, `GitHub: no repository ${repository.path}`)
  }
  return { viewer: data.viewer.login, repository: data.repository }
}

/**
 * Reads the last changed items of a kind in each state asked for, in one query.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What is read.
 * @param states The states read.
 * @param read Turns an item of GitHub into an item of the devtool.
 * @returns The username of the token and the items, the last changed first.
 */
async function readItems<T extends ForgeItemBase, R> (
  repository: ForgeRepository,
  token: string | null,
  kind: ForgeKind,
  states: readonly ForgeItemState[],
  read: (item: R, viewer: string) => T
): Promise<{ viewer: string, items: T[] }> {
  const { viewer, repository: lists } = await queryRepository<Partial<Record<ForgeItemState, { nodes: R[] }>>>(repository, token, listQuery(kind, states))
  return { viewer, items: joinStates(states.map(state => (lists[state]?.nodes ?? []).map(item => read(item, viewer)))) }
}

/**
 * Reads a page of a list of a repository, through a search of GitHub.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What the list shows.
 * @param query What the items match, and their order.
 * @param after Where the page starts, null for the first page.
 * @param read Turns an item of GitHub into an item of the devtool.
 * @returns The page.
 */
async function readList<T, R extends object> (repository: ForgeRepository, token: string | null, kind: ForgeKind, query: ForgeListQuery, after: string | null, read: (node: R, viewer: string) => T): Promise<ForgeList<T>> {
  const pullRequests = kind === 'pullRequests'
  const answer = await queryGithub<GithubListAnswer<R>>(repository, token, githubListQuery(pullRequests), { search: githubSearch(pullRequests, repository.path, query), after })
  return githubList(answer, read)
}

/**
 * Reads a pull request or an issue of a repository.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What is read.
 * @param number The number of the item.
 * @param read Turns an item of GitHub into an item of the devtool.
 * @returns The username of the token and the item, null when the repository holds none of that kind and number.
 */
async function readItem<T, R> (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, read: (node: R, viewer: string) => T): Promise<{ viewer: string, item: T | null }> {
  const field = kind === 'pullRequests' ? 'pullRequest' : 'issue'
  const query = `query ($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) { item: ${field}(number: $number) { ${KIND_FIELDS[kind]} } }
}`
  const { viewer, repository: found } = await queryRepository<{ item: R | null }>(repository, token, query, { number }, true)
  return { viewer, item: found.item ? read(found.item, viewer) : null }
}

/** A person, a label or a milestone GitHub suggests, as {@link OPTION_QUERIES} read them. */
interface GithubOption {
  login?: string
  name?: string | null
  avatarUrl?: string
  url?: string
  color?: string
  title?: string
}

/** A file a pull request or a commit changes, as the REST API of GitHub gives it. */
export interface GithubDiffEntry {
  filename: string
  status: string
  additions: number
  deletions: number
  previous_filename?: string
  patch?: string
}

/** The query reading the pull requests holding a commit, the commit named by its hash or its start. */
const COMMIT_REQUESTS_QUERY = 'query ($owner: String!, $name: String!, $sha: String!) { repository(owner: $owner, name: $name) { object(expression: $sha) { ... on Commit { associatedPullRequests(first: 10) { nodes { number state } } } } } }'

/** The query reading the versions GitHub keeps of a comment. */
const NOTE_VERSIONS_QUERY = 'query ($id: ID!) { node(id: $id) { ... on Comment { userContentEdits(first: 100) { nodes { editedAt deletedAt diff editor { login avatarUrl url ... on User { name } } } } } } }'

/** A version of a comment, as {@link NOTE_VERSIONS_QUERY} reads it. */
interface GithubEditNode {
  editedAt: string
  deletedAt: string | null
  diff: string | null
  editor: { login: string, avatarUrl: string | null, url: string | null, name?: string | null } | null
}

/** The query reading what GitHub tells of a person. */
const USER_CARD_QUERY = 'query ($login: String!) { user(login: $login) { login name avatarUrl url bio company location pronouns status { message } } }'

/** What GitHub tells of a person, as {@link USER_CARD_QUERY} reads it. */
interface GithubUserCardNode {
  login: string
  name: string | null
  avatarUrl: string | null
  url: string | null
  bio: string | null
  company: string | null
  location: string | null
  pronouns: string | null
  status: { message: string | null } | null
}

/** The files of a pull request GitHub gives with whether the person viewed them. */
const FILE_STATES_QUERY = `query ($owner: String!, $name: String!, $number: Int!, $after: String) { viewer { login } repository(owner: $owner, name: $name) { item: pullRequest(number: $number) {
  files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } }
} } }`

/** Whether the person viewed a file, by the state GitHub tells. */
const VIEWED_STATES: Record<string, NonNullable<ForgeFileChange['viewed']>> = { VIEWED: 'viewed', DISMISSED: 'changed', UNVIEWED: 'unviewed' }

/** A file, a folder, a link or a submodule of a commit, as the contents API of GitHub gives it in its object form. */
export interface GithubContent {
  type: string
  size: number
  /** `base64` for a file of at most 1 MB, `none` beyond, the content then left out. */
  encoding?: string
  content?: string
  /** What a link leads to. */
  target?: string
}

/**
 * Reads a file of a commit as the contents API of GitHub gives it in its object form.
 * @param content The answer, null when the commit holds no such file.
 * @returns The file.
 */
export function githubContentSide (content: GithubContent | null): ChangeSide {
  if (!content) {
    return { kind: 'absent' }
  }
  if (content.type === 'symlink') {
    return { kind: 'bytes', bytes: Buffer.from(content.target ?? '') }
  }
  if (content.type !== 'file') {
    return { kind: 'folder' }
  }
  if (content.size > MAX_CHANGE_BYTES || content.encoding !== 'base64') {
    return { kind: 'tooLarge', size: content.size }
  }
  return { kind: 'bytes', bytes: Buffer.from(content.content ?? '', 'base64') }
}

/** The account of the author of a commit, as the REST API of GitHub gives it, empty or null when it knows none. */
interface GithubCommitAuthor {
  login?: string
  avatar_url?: string
  /** `User` for a person, `Bot` for a robot. */
  type?: string
}

/** A commit of a pull request, as the REST API of GitHub gives it. */
export interface GithubCommit {
  sha: string
  html_url?: string
  commit: { message: string, author: { name?: string, email?: string, date?: string } | null, verification?: { verified: boolean, reason?: string } | null }
  author: GithubCommitAuthor | null
  parents: { sha: string }[]
}

/** The commits of a pull request GitHub gives with where their checks stand. */
const COMMIT_CHECKS_QUERY = `query ($owner: String!, $name: String!, $number: Int!, $after: String) { viewer { login } repository(owner: $owner, name: $name) { item: pullRequest(number: $number) {
  commits(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { commit { oid statusCheckRollup { state } } } }
} } }`

/** A commit of a repository with the account of its author, as the REST API of GitHub lists it. */
interface GithubAuthoredCommit {
  commit: { author: { email?: string } | null }
  author: GithubCommitAuthor | null
}

/** How many pages of commits are read at most to find the pictures of authors. */
const AVATAR_PAGES = 5

/** The status letter of each status of a file GitHub gives. */
const FILE_STATUSES: Record<string, string> = { added: 'A', removed: 'D', modified: 'M', renamed: 'R', copied: 'C', changed: 'M', unchanged: 'M' }

/**
 * Reads a file a pull request or a commit changes as GitHub gives it.
 * @param entry The file.
 * @returns The file.
 */
export function githubFileChange (entry: GithubDiffEntry): GitFileChange {
  return {
    status: FILE_STATUSES[entry.status] ?? 'M',
    path: entry.filename,
    from: entry.previous_filename ?? null,
    additions: entry.additions,
    deletions: entry.deletions
  }
}

/**
 * Reads who the author of a commit is on GitHub.
 * @param author The account of the author, null for none.
 * @returns The picture and username, null when GitHub knows no account; a robot, which has no page of a person, without
 * its username.
 */
function commitAuthor (author: GithubCommitAuthor | null): GitAvatar | null {
  return author?.login ? { url: author.avatar_url ?? null, username: author.type === 'Bot' ? null : author.login } : null
}

/**
 * Reads a commit of a pull request as the REST API of GitHub lists it.
 * @param entry The commit.
 * @returns The commit, its checks unknown.
 */
export function githubCommit (entry: GithubCommit): ForgeCommit {
  const verification = entry.commit.verification
  return {
    hash: entry.sha,
    parents: entry.parents.map(parent => parent.sha),
    subject: entry.commit.message.split('\n')[0],
    author: entry.author?.login ?? entry.commit.author?.name ?? '',
    email: entry.commit.author?.email ?? '',
    date: Date.parse(entry.commit.author?.date ?? '') || 0,
    body: commitBody(entry.commit.message),
    avatarUrl: entry.author?.avatar_url ?? null,
    username: commitAuthor(entry.author)?.username ?? null,
    url: entry.html_url ?? null,
    verified: !verification || (!verification.verified && verification.reason === 'unsigned') ? null : verification.verified,
    checks: null
  }
}

/**
 * Reads a list of the REST API of GitHub, or of GitHub Enterprise Server, page by page.
 * @param repository The repository, `<owner>/<name>`.
 * @param token The access token, null to read as an anonymous person.
 * @param route The route of the list in the repository, such as `pulls/1/files`.
 * @param pages The most pages read.
 * @param pick Gives the entries of an answer.
 * @returns The entries, and whether the last page read was full.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readRestList<A, T> (repository: ForgeRepository, token: string | null, route: string, pages: number, pick: (answer: A) => T[]): Promise<{ entries: T[], full: boolean }> {
  return readPages(async page => pick(await requestJson<A>('GitHub', `${restApi(repository)}/${route}${route.includes('?') ? '&' : '?'}per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))), pages)
}

/** GitHub and GitHub Enterprise Server, read through their GraphQL API. */
export const github: GitForge = {
  name: 'github',
  label: 'GitHub',
  icon: 'simple-icons:github',

  matches (host) {
    return host === 'github.com' || host.startsWith('github.')
  },

  pullRequests (repository, token, states) {
    return readItems(repository, token, 'pullRequests', states, (node: GithubPullRequestNode, viewer) => githubPullRequest(node, viewer))
  },

  issues (repository, token, states) {
    return readItems(repository, token, 'issues', states, (node: GithubItemNode, viewer) => githubIssue(node, viewer))
  },

  pullRequestList (repository, token, query, after) {
    return readList(repository, token, 'pullRequests', query, after, (node: GithubPullRequestNode, viewer) => githubPullRequest(node, viewer))
  },

  issueList (repository, token, query, after) {
    return readList(repository, token, 'issues', query, after, (node: GithubItemNode, viewer) => githubIssue(node, viewer))
  },

  pullRequest (repository, token, number) {
    return readItem(repository, token, 'pullRequests', number, (node: GithubPullRequestNode, viewer) => githubPullRequest(node, viewer))
  },

  issue (repository, token, number) {
    return readItem(repository, token, 'issues', number, (node: GithubItemNode, viewer) => githubIssue(node, viewer))
  },

  async commit (repository, token, sha) {
    return githubCommit(await requestJson<GithubCommit>('GitHub', `${restApi(repository)}/commits/${encodeURIComponent(sha)}`, restInit(token)))
  },

  async detail (repository, token, kind, number) {
    const pullRequests = kind === 'pullRequests'
    const read = async (queue: boolean): Promise<GithubDetailAnswer> => queryGithub<GithubDetailAnswer>(repository, token, githubDetailQuery(pullRequests, queue), { number }, true)
    const [answer, projects] = await Promise.all([
      read(pullRequests).catch(async (error: unknown) => {
        if (!pullRequests || !(error instanceof ForgeError) || !REFUSED_QUEUE_FIELD.test(error.message)) {
          throw error
        }
        return read(false)
      }),
      pullRequests ? queryGithub<GithubProjectsAnswer>(repository, token, GITHUB_PROJECTS_QUERY, { number }).then(githubProjects, () => null) : Promise.resolve(null)
    ])
    const detail = githubDetail(answer, pullRequests)
    return detail?.pullRequest ? { ...detail, pullRequest: { ...detail.pullRequest, projects } } : detail
  },

  upload () {
    return Promise.resolve(null)
  },

  act (repository, token, kind, number, detail, action) {
    return githubAct(repository, token, kind, number, detail, action)
  },

  async renderMarkdown (repository, token, text) {
    const init = restInit(token)
    const api = restApi(repository).replace(/\/repos\/[^/]+\/[^/]+$/, '')
    const response = await requestFile('GitHub', `${api}/markdown`, {
      ...init,
      method: 'POST',
      headers: { ...init.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, mode: 'gfm', context: repository.path })
    })
    return response ? response.text() : ''
  },

  uploadFile () {
    return Promise.reject(new ForgeError(400, 'GitHub takes no attached files from its API: drop the file on its page'))
  },

  pipelines (repository, token, target, count) {
    return typeof target === 'number' ? readGithubPipelines(repository, token, target, count) : readGithubBranchPipelines(repository, token, target, count)
  },

  workflows (repository, token, branch) {
    return readGithubWorkflows(repository, token, branch)
  },

  actOnPipelines (repository, token, action) {
    return githubPipelineAct(repository, token, action)
  },

  pipelineArtifacts (repository, token, pipelineId) {
    return readGithubArtifacts(repository, token, pipelineId)
  },

  pullRequestReports () {
    return Promise.resolve(null)
  },

  testCases () {
    return Promise.reject(new ForgeError(400, 'GitHub keeps no results of tests'))
  },

  pipelineFindings () {
    return Promise.reject(new ForgeError(400, 'GitHub keeps no findings of security scans by workflow run'))
  },

  artifactFile (repository, token, artifact) {
    return openGithubArtifact(repository, token, artifact)
  },

  jobLog (repository, token, job) {
    return readGithubJobLog(repository, token, job)
  },

  async count (repository, token, kind, queries) {
    if (!queries.length) {
      return []
    }
    const pullRequests = kind === 'pullRequests'
    const variables = Object.fromEntries(queries.map((query, index) => [`c${index}`, githubSearch(pullRequests, repository.path, query)]))
    const query = `query (${Object.keys(variables).map(name => `$${name}: String!`).join(', ')}) { ${Object.keys(variables).map(name => `${name}: search(type: ISSUE, query: $${name}, first: 0) { issueCount }`).join(' ')} }`
    const counts = await queryGithub<Record<string, { issueCount: number } | undefined>>(repository, token, query, variables)
    return queries.map((_query, index) => counts[`c${index}`]?.issueCount ?? 0)
  },

  async options (repository, token, field, search, after) {
    if (field === 'iterations' || field === 'epics' || field === 'issues' || field === 'contacts' || field === 'projects') {
      return { field, ...(await readGithubChoices(repository, token, field, search, after)) }
    }
    if (field === 'savedReplies') {
      const { viewer } = await queryGithub<{ viewer: { savedReplies: { nodes: { id: string, title: string, body: string }[] } | null } }>(repository, token, `query { viewer { savedReplies(first: ${SAVED_REPLIES}) { nodes { id title body } } } }`)
      const replies = (viewer.savedReplies?.nodes ?? []).map((node): ForgeSavedReply => ({ id: node.id, name: node.title, content: node.body, scope: 'personal' }))
      return { field, next: null, options: savedRepliesMatching(replies, search) }
    }
    const query = `query ($owner: String!, $name: String!, $search: String, $after: String) { viewer { login } repository(owner: $owner, name: $name) { ${OPTION_QUERIES[field]} } }`
    const { repository: found } = await queryRepository<{ found: { nodes: GithubOption[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } }>(repository, token, query, { search: search || null, after })
    const { nodes, pageInfo } = found.found
    const next = pageInfo.hasNextPage ? pageInfo.endCursor : null
    if (field === 'users') {
      return { field, next, options: nodes.flatMap((node): ForgeUser[] => (node.login ? [{ username: node.login, name: node.name || node.login, avatarUrl: node.avatarUrl || null, url: node.url || null }] : [])) }
    }
    if (field === 'labels') {
      return { field, next, options: nodes.flatMap((node): ForgeLabel[] => (node.name ? [{ name: node.name, color: labelColor(node.color) }] : [])) }
    }
    return { field, next, options: nodes.flatMap(node => (node.title ? [node.title] : [])) }
  },

  references (repository, token, kinds, search, after) {
    return readGithubReferences(repository, token, kinds, search, after)
  },

  async timeline (repository, token, kind, number, page) {
    const [timeline, threadNodes] = await Promise.all([
      readTimeline(repository, token, kind, number, page),
      kind === 'pullRequests' ? readItemList<GithubReviewThreadNode>(repository, token, GITHUB_REVIEW_THREADS_QUERY, number, 'reviewThreads') : Promise.resolve([])
    ])
    const threads = new Map(threadNodes.flatMap(node => {
      const thread = githubReviewThread(node)
      return thread ? [thread] : []
    }))
    return { events: timeline.nodes.flatMap(node => githubTimelineEvent(node, threads) ?? []), before: timeline.before, remaining: timeline.remaining }
  },

  async pullRequestChanges (repository, token, number, target) {
    const [listed, checked] = await Promise.all([
      readRestList(repository, token, `pulls/${number}/commits`, CHANGE_PAGES.commits, (answer: GithubCommit[]) => answer),
      target === null && token ? readItemList<{ commit: { oid: string, statusCheckRollup: { state: string } | null } }>(repository, token, COMMIT_CHECKS_QUERY, number, 'commits') : []
    ])
    const checks = new Map(checked.map(node => [node.commit.oid, node.commit.statusCheckRollup ? (ROLLUP_STATES[node.commit.statusCheckRollup.state] ?? null) : null]))
    const commits = listed.entries.map(entry => ({ ...githubCommit(entry), checks: checks.get(entry.sha) ?? null }))
    if (target?.type === 'version') {
      throw new ForgeError(400, 'GitHub keeps no versions of a pull request')
    }
    if (target !== null) {
      const route = `compare/${encodeURIComponent(target.from)}...${encodeURIComponent(target.to)}`
      const compared = await requestJson<{ merge_base_commit: { sha: string } }>('GitHub', `${restApi(repository)}/${route}?per_page=1`, restInit(token))
      const files = await readRestList(repository, token, route, CHANGE_PAGES.files, (answer: { files?: GithubDiffEntry[] }) => answer.files ?? [])
      return { commits, base: compared.merge_base_commit.sha, head: target.to, files: files.entries.map(entry => forgeFile(githubFileChange(entry), entry.patch, null, patchLines(entry.patch))), truncated: files.full }
    }
    const [files, states] = await Promise.all([
      readRestList(repository, token, `pulls/${number}/files`, CHANGE_PAGES.files, (answer: GithubDiffEntry[]) => answer),
      token ? readItemList<{ path: string, viewerViewedState: string }>(repository, token, FILE_STATES_QUERY, number, 'files') : null
    ])
    const viewed = new Map(states?.map(node => [node.path, VIEWED_STATES[node.viewerViewedState] ?? null]))
    const pull = await requestJson<{ base: { sha: string }, head: { sha: string } }>('GitHub', `${restApi(repository)}/pulls/${number}`, restInit(token))
    const compared = await requestJson<{ merge_base_commit: { sha: string } }>('GitHub', `${restApi(repository)}/compare/${pull.base.sha}...${pull.head.sha}?per_page=1`, restInit(token))
    return { commits, base: compared.merge_base_commit.sha, head: pull.head.sha, files: files.entries.map(entry => forgeFile(githubFileChange(entry), entry.patch, viewed.get(entry.filename) ?? null, patchLines(entry.patch))), truncated: files.full }
  },

  async fileSide (repository, token, commit, file) {
    const route = file.split('/').map(encodeURIComponent).join('/')
    const url = `${restApi(repository)}/contents/${route}?ref=${encodeURIComponent(commit)}`
    const response = await requestFile('GitHub', url, restInit(token, 'application/vnd.github.object+json'))
    const content = response ? await response.json() as GithubContent : null
    if (content?.type === 'file' && content.encoding === 'none' && content.size <= MAX_CHANGE_BYTES) {
      const raw = await requestFile('GitHub', url, restInit(token, 'application/vnd.github.raw+json'))
      return raw ? readBodySide(raw) : { kind: 'absent' }
    }
    return githubContentSide(content)
  },

  async fileStream (repository, token, commit, file) {
    const route = file.split('/').map(encodeURIComponent).join('/')
    return requestFile('GitHub', `${restApi(repository)}/contents/${route}?ref=${encodeURIComponent(commit)}`, restInit(token, 'application/vnd.github.raw+json'))
  },

  async protectedBranches (repository, token) {
    return (await readRestList(repository, token, 'branches?protected=true', CHANGE_PAGES.commits, (answer: { name: string }[]) => answer)).entries.map(branch => branch.name)
  },

  async commitRequests (repository, token, sha) {
    const answer = await queryGithub<{ repository: { object: { associatedPullRequests?: { nodes: { number: number, state: string }[] } } | null } | null }>(repository, token, COMMIT_REQUESTS_QUERY, { sha }, true)
    return (answer.repository?.object?.associatedPullRequests?.nodes ?? [])
      .sort((first, second) => (REQUEST_STATE_RANK[first.state.toLowerCase()] ?? 3) - (REQUEST_STATE_RANK[second.state.toLowerCase()] ?? 3) || second.number - first.number)
      .map(request => request.number)
  },

  async noteVersions (repository, token, noteId) {
    const answer = await queryGithub<{ node: { userContentEdits?: { nodes: GithubEditNode[] } } | null }>(repository, token, NOTE_VERSIONS_QUERY, { id: noteId })
    return (answer.node?.userContentEdits?.nodes ?? [])
      .map(edit => ({
        editor: edit.editor ? { username: edit.editor.login, name: edit.editor.name || edit.editor.login, avatarUrl: edit.editor.avatarUrl || null, url: edit.editor.url || null } : null,
        at: edit.editedAt,
        body: edit.deletedAt ? null : edit.diff
      }))
      .sort((first, second) => second.at.localeCompare(first.at))
  },

  issueForm (repository, token) {
    return readGithubIssueForm(repository, token)
  },

  createIssue (repository, token, input) {
    return createGithubIssue(repository, token, input)
  },

  pullRequestForm (repository, token, source, target) {
    return readGithubPullRequestForm(repository, token, source, target)
  },

  createPullRequest (repository, token, input, number) {
    return createGithubPullRequest(repository, token, input, number)
  },

  createIssueBranch (repository, token, number) {
    return createGithubIssueBranch(repository, token, number)
  },

  async user (repository, token, username) {
    const answer = await queryGithub<{ user: GithubUserCardNode | null }>(repository, token, USER_CARD_QUERY, { login: username }, true)
    const user = answer.user
    if (!user) {
      return null
    }
    return {
      username: user.login,
      name: user.name || user.login,
      avatarUrl: user.avatarUrl || null,
      url: user.url || null,
      bio: user.bio || null,
      work: user.company || null,
      location: user.location || null,
      pronouns: user.pronouns || null,
      status: user.status?.message || null
    }
  },

  async avatars (repository, token, authors) {
    const found = new Map<string, GitAvatar | null>(authors.map(author => [author.email.toLowerCase(), null]))
    const wanted = new Set(found.keys())
    for (let page = 1; page <= AVATAR_PAGES && [...wanted].some(email => found.get(email) === null); page += 1) {
      const commits = await requestJson<GithubAuthoredCommit[]>('GitHub', `${restApi(repository)}/commits?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))
      for (const entry of commits) {
        const email = entry.commit.author?.email?.toLowerCase()
        if (email && !found.get(email)) {
          found.set(email, commitAuthor(entry.author))
        }
      }
      if (commits.length < CHANGE_PAGE_SIZE) {
        break
      }
    }
    return Object.fromEntries(found)
  }
}

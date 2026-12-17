import type { ForgeItemBase, ForgeItemState, ForgeKind, ForgeLabel, ForgeTimelinePage, GitCommit, GitFileChange, PullRequestChecks, PullRequestReview } from '@appsys-sas/devtool-shared'
import { CHANGE_PAGE_SIZE, CHANGE_PAGES, ForgeError, type GitForge, joinStates, LIST_SIZE, readBodySide, readPages, requestFile, requestJson } from './forge.js'
import { type ChangeSide, MAX_CHANGE_BYTES } from './status.js'
import {
  GITHUB_REVIEW_THREADS_QUERY,
  githubReviewThread,
  type GithubReviewThreadNode,
  githubTimelineEvent,
  type GithubTimelineNode,
  type GithubTimelinePage,
  githubTimelineQuery
} from './github-timeline.js'
import type { ForgeRepository } from './repository.js'

const ITEM_FIELDS = 'number title url body updatedAt author { login } labels(first: 20) { nodes { name color } } assignees(first: 20) { nodes { login } }'

/** The fields read of the items of each kind. */
const KIND_FIELDS: Record<ForgeKind, string> = {
  pullRequests: `${ITEM_FIELDS} isDraft headRefName baseRefName reviewDecision
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`,
  issues: `${ITEM_FIELDS} comments { totalCount }`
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

const CHECKS: Record<string, PullRequestChecks> = { SUCCESS: 'success', PENDING: 'pending', EXPECTED: 'pending', FAILURE: 'failure', ERROR: 'failure' }

const REVIEWS: Record<string, PullRequestReview> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changesRequested', REVIEW_REQUIRED: 'required' }

interface GithubItem {
  number: number
  title: string
  url: string
  body: string
  updatedAt: string
  author: { login: string } | null
  labels: { nodes: { name: string, color: string }[] } | null
  assignees: { nodes: { login: string }[] }
}

interface GithubPullRequest extends GithubItem {
  isDraft: boolean
  headRefName: string
  baseRefName: string
  reviewDecision: string | null
  reviewRequests: { nodes: { requestedReviewer: { login?: string } | null }[] }
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] }
}

interface GithubIssue extends GithubItem {
  comments: { totalCount: number }
}

/**
 * Sends a GraphQL query about a repository to GitHub, or to GitHub Enterprise Server.
 * @param repository The repository, `<owner>/<name>`.
 * @param token The access token.
 * @param query The query, taking `$owner` and `$name`.
 * @param variables Its other variables.
 * @returns The username of the token and the repository as the query reads it.
 * @throws {ForgeError} Without token, for a path GitHub does not hold, or when GitHub refuses or fails.
 */
async function queryRepository<T> (repository: ForgeRepository, token: string | null, query: string, variables: Record<string, unknown> = {}): Promise<{ viewer: string, repository: T }> {
  if (!token) {
    throw new ForgeError(401, 'GitHub needs a token')
  }
  const [owner, name, ...rest] = repository.path.split('/')
  if (rest.length) {
    throw new ForgeError(400, `GitHub repositories are <owner>/<name>, not ${repository.path}`)
  }

  const endpoint = repository.host === 'github.com' ? 'https://api.github.com/graphql' : `${new URL(repository.webUrl).origin}/api/graphql`
  const answer = await requestJson<{ data?: { viewer: { login: string }, repository: T | null }, errors?: { message: string }[] }>('GitHub', endpoint, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { owner, name, ...variables } })
  })
  if (answer.errors?.length || !answer.data?.repository) {
    throw new ForgeError(200, `GitHub: ${answer.errors?.map(error => error.message).join(', ') || `no repository ${repository.path}`}`)
  }
  return { viewer: answer.data.viewer.login, repository: answer.data.repository }
}

/**
 * Reads what every item of GitHub has.
 * @param item The pull request or the issue.
 * @param viewer The username of the token.
 * @param state The state it was read in.
 * @returns Its number, title, link, author, description, labels, last change, state, assignees and whether
 * the person wrote it or is assigned to it.
 */
function baseOf (item: GithubItem, viewer: string, state: ForgeItemState) {
  const assignees = item.assignees.nodes.map(assignee => assignee.login)
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    author: item.author?.login ?? null,
    body: item.body,
    labels: (item.labels?.nodes ?? []).map((label): ForgeLabel => ({ name: label.name, color: `#${label.color}` })),
    updatedAt: item.updatedAt,
    state,
    mine: item.author?.login === viewer,
    assignees,
    assigned: assignees.includes(viewer)
  }
}

/**
 * Reads the last changed items of a kind in each state asked for, in one query.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What is read.
 * @param states The states read.
 * @param read Turns an item of GitHub read in a state into an item of the devtool.
 * @returns The username of the token and the items, the last changed first.
 */
async function readItems<T extends ForgeItemBase, R extends GithubItem> (
  repository: ForgeRepository,
  token: string | null,
  kind: ForgeKind,
  states: readonly ForgeItemState[],
  read: (item: R, viewer: string, state: ForgeItemState) => T
): Promise<{ viewer: string, items: T[] }> {
  const { viewer, repository: lists } = await queryRepository<Partial<Record<ForgeItemState, { nodes: R[] }>>>(repository, token, listQuery(kind, states))
  return { viewer, items: joinStates(states.map(state => (lists[state]?.nodes ?? []).map(item => read(item, viewer, state)))) }
}

/** A file a pull request or a commit changes, as the REST API of GitHub gives it. */
export interface GithubDiffEntry {
  filename: string
  status: string
  additions: number
  deletions: number
  previous_filename?: string
}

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

/** A commit of a pull request, as the REST API of GitHub gives it. */
export interface GithubCommit {
  sha: string
  commit: { message: string, author: { name?: string, date?: string } | null }
  author: { login?: string } | null
  parents: { sha: string }[]
}

/** A commit of a repository with the account of its author, as the REST API of GitHub lists it. */
interface GithubAuthoredCommit {
  commit: { author: { email?: string } | null }
  author: { avatar_url?: string } | null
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
 * Reads a commit of a pull request as GitHub gives it.
 * @param entry The commit.
 * @returns The commit.
 */
export function githubCommit (entry: GithubCommit): GitCommit {
  return {
    hash: entry.sha,
    parents: entry.parents.map(parent => parent.sha),
    subject: entry.commit.message.split('\n')[0],
    author: entry.author?.login ?? entry.commit.author?.name ?? '',
    date: Date.parse(entry.commit.author?.date ?? '') || 0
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
async function readRestList<A, T> (repository: ForgeRepository, token: string | null, route: string, pages: number, pick: (answer: A) => T[]): Promise<{ entries: T[], full: boolean }> {
  return readPages(async page => pick(await requestJson<A>('GitHub', `${restApi(repository)}/${route}${route.includes('?') ? '&' : '?'}per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))), pages)
}

/**
 * Gives the address of a repository in the REST API of GitHub, or of GitHub Enterprise Server.
 * @param repository The repository, `<owner>/<name>`.
 * @returns The address.
 */
function restApi (repository: ForgeRepository): string {
  return `${repository.host === 'github.com' ? 'https://api.github.com' : `${new URL(repository.webUrl).origin}/api/v3`}/repos/${repository.path}`
}

/**
 * Gives the options of a request to the REST API of GitHub.
 * @param token The access token, null to read as an anonymous person.
 * @param accept The media type asked for.
 * @returns The options.
 */
function restInit (token: string | null, accept = 'application/vnd.github+json'): RequestInit {
  return { headers: token ? { Accept: accept, Authorization: `Bearer ${token}` } : { Accept: accept } }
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
    return readItems(repository, token, 'pullRequests', states, (pullRequest: GithubPullRequest, viewer, state) => {
      const checks = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.state
      return {
        ...baseOf(pullRequest, viewer, state),
        branch: pullRequest.headRefName,
        base: pullRequest.baseRefName,
        draft: pullRequest.isDraft,
        checks: checks ? (CHECKS[checks] ?? null) : null,
        review: pullRequest.reviewDecision ? (REVIEWS[pullRequest.reviewDecision] ?? null) : null,
        reviewRequested: pullRequest.reviewRequests.nodes.some(request => request.requestedReviewer?.login === viewer)
      }
    })
  },

  issues (repository, token, states) {
    return readItems(repository, token, 'issues', states, (issue: GithubIssue, viewer, state) => ({ ...baseOf(issue, viewer, state), comments: issue.comments.totalCount }))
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

  async pullRequestChanges (repository, token, number, commit) {
    const commits = (await readRestList(repository, token, `pulls/${number}/commits`, CHANGE_PAGES.commits, (answer: GithubCommit[]) => answer)).entries.map(githubCommit)
    if (commit !== null && !commits.some(entry => entry.hash === commit)) {
      throw new ForgeError(404, `GitHub: ${commit} is not a commit of #${number}`)
    }
    if (commit !== null) {
      const files = await readRestList(repository, token, `commits/${commit}`, CHANGE_PAGES.files, (answer: { files?: GithubDiffEntry[] }) => answer.files ?? [])
      const parent = commits.find(entry => entry.hash === commit)?.parents[0] ?? null
      return { commits, base: parent, head: commit, files: files.entries.map(githubFileChange), truncated: files.full }
    }
    const files = await readRestList(repository, token, `pulls/${number}/files`, CHANGE_PAGES.files, (answer: GithubDiffEntry[]) => answer)
    const pull = await requestJson<{ base: { sha: string }, head: { sha: string } }>('GitHub', `${restApi(repository)}/pulls/${number}`, restInit(token))
    const compared = await requestJson<{ merge_base_commit: { sha: string } }>('GitHub', `${restApi(repository)}/compare/${pull.base.sha}...${pull.head.sha}?per_page=1`, restInit(token))
    return { commits, base: compared.merge_base_commit.sha, head: pull.head.sha, files: files.entries.map(githubFileChange), truncated: files.full }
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

  async avatars (repository, token, authors) {
    const found = new Map<string, string | null>(authors.map(author => [author.email.toLowerCase(), null]))
    const wanted = new Set(found.keys())
    for (let page = 1; page <= AVATAR_PAGES && [...wanted].some(email => found.get(email) === null); page += 1) {
      const commits = await requestJson<GithubAuthoredCommit[]>('GitHub', `${restApi(repository)}/commits?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))
      for (const entry of commits) {
        const email = entry.commit.author?.email?.toLowerCase()
        if (email && !found.get(email)) {
          found.set(email, entry.author?.avatar_url ?? null)
        }
      }
      if (commits.length < CHANGE_PAGE_SIZE) {
        break
      }
    }
    return Object.fromEntries(found)
  }
}

import type { ForgeCommit, ForgeItemBase, ForgePendingComment, ForgeItemState, ForgeKind, ForgeUser, GitFileChange } from '@appsys-sas/devtool-shared'
import { DEFAULT_FORGE_LIST_QUERY } from '@appsys-sas/devtool-shared'
import { absoluteUrl, BRANCH_PAGE, CHANGE_PAGE_SIZE, CHANGE_PAGES, commitBody, countPatchLines, ForgeError, forgeFile, type ForgeItems, type GitForge, joinStates, LIST_SIZE, readBodySide, readPages, REQUEST_STATE_RANK, requestFile, requestJson } from '../forge.js'
import { checkState, countGitlab, GITLAB_UPLOAD, type GitlabItemNode, gitlabIssue, type GitlabUserNode, queryGitlab, readGitlabDetail, type GitlabMergeRequestNode, gitlabPullRequest, readGitlabItem, readGitlabList, readGitlabOptions, readGitlabSavedReplies, userOf } from './items.js'
import { gitlabAct, gitlabPipelineAct } from './actions.js'
import { createGitlabIssue, readGitlabChoices, readGitlabIssueForm } from './creation.js'
import { createGitlabIssueBranch, createGitlabMergeRequest, readGitlabPullRequestForm } from './merge-request-creation.js'
import { openGitlabArtifact, readGitlabArtifacts, readGitlabBranchPipelines, readGitlabJobLog, readGitlabPipelines } from './pipelines.js'
import { readGitlabFindings, readGitlabReports, readGitlabTestCases } from './reports.js'
import { readGitlabReferences } from './references.js'
import { readGitlabTimeline } from './timeline.js'
import { MAX_CHANGE_BYTES } from '../../status.js'
import type { ForgeRepository } from '../../repository.js'

/** How many pages of members of a project are read at most to find the pictures of authors. */
const AVATAR_MEMBER_PAGES = 10

/** A member of a project, as the REST API of GitLab lists it. */
interface GitlabMember {
  username: string
  name: string
  avatar_url: string | null
}

/**
 * Tells whether two names may be those of one person: every word of the shorter one is a word of the other, whatever
 * their accents and case.
 * @param name A name.
 * @param other Another name.
 * @returns Whether they may be.
 */
function namesMatch (name: string, other: string): boolean {
  const [shorter, longer] = [name, other].map(entry => plainName(entry).split(/[\s-]+/).filter(Boolean)).sort((first, second) => first.length - second.length)
  return shorter.length > 0 && shorter.every(word => longer.includes(word))
}

/**
 * Gives a name as people write it in different ways: without accents, in lower case, spaces joined.
 * @param name The name.
 * @returns The name made plain.
 */
function plainName (name: string): string {
  return name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Gives the REST API of the project of a repository and the headers carrying a token.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @returns The address of the project in the API and the request options.
 */
export function projectApi (repository: ForgeRepository, token: string | null): { api: string, project: string, init: RequestInit } {
  const api = `${new URL(repository.webUrl).origin}/api/v4`
  return { api, project: `${api}/projects/${encodeURIComponent(repository.path)}`, init: token ? { headers: { 'PRIVATE-TOKEN': token } } : {} }
}

/**
 * Reads the last changed items of a project in each state asked for, with the username the token belongs to.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind What is read.
 * @param states The states read.
 * @param read Turns an item of GitLab into an item of the devtool.
 * @returns The username and the items, the last changed first.
 */
async function readItems<T extends ForgeItemBase, R> (
  repository: ForgeRepository,
  token: string | null,
  kind: ForgeKind,
  states: readonly ForgeItemState[],
  read: (node: R, viewer: string | null, origin: string) => T
): Promise<ForgeItems<T>> {
  const lists = await Promise.all(states.map(state => readGitlabList(repository, token, kind, { ...DEFAULT_FORGE_LIST_QUERY, state, sort: 'updatedDesc' }, null, read, LIST_SIZE)))
  return { viewer: lists[0]?.viewer ?? null, items: joinStates(lists.map(list => list.items)) }
}

/** A file a merge request or a commit changes, as GitLab gives it. */
export interface GitlabDiff {
  old_path: string
  new_path: string
  diff: string
  new_file: boolean
  renamed_file: boolean
  deleted_file: boolean
  /** Whether the diff is left out, to be read on request. */
  collapsed?: boolean
  /** Whether the diff is left out for good. */
  too_large?: boolean
}

/** A commit of a merge request, as GitLab gives it. */
export interface GitlabCommit {
  id: string
  title: string
  message?: string
  author_name: string
  author_email?: string
  committed_date: string
  parent_ids?: string[]
  web_url?: string
}

/** The query reading what GitLab tells of a person. */
const USER_CARD_QUERY = 'query ($username: String!) { user(username: $username) { username name avatarUrl webUrl bio location jobTitle organization pronouns status { message } } }'

/** What GitLab tells of a person, as {@link USER_CARD_QUERY} reads it. */
interface GitlabUserCardNode extends GitlabUserNode {
  bio: string | null
  location: string | null
  jobTitle: string | null
  organization: string | null
  pronouns: string | null
  status: { message: string | null } | null
}

/** A comment of the review of the person waiting to be submitted, as the REST API of GitLab lists it. */
interface GitlabDraftNote {
  id: number
  note: string
  discussion_id: string | null
  position: { position_type: string | null, new_path: string | null, old_path: string | null, new_line: number | null, old_line: number | null } | null
}

/** A person, as the REST API of GitLab gives it. */
interface GitlabRestUser {
  username: string
  name: string | null
  avatar_url: string | null
  web_url: string | null
}

/**
 * Reads a person as the REST API of GitLab gives it.
 * @param user The person.
 * @returns The person.
 */
function restUserOf (user: GitlabRestUser): ForgeUser {
  return { username: user.username, name: user.name || user.username, avatarUrl: user.avatar_url, url: user.web_url }
}

/**
 * Reads a comment of the review of the person waiting to be submitted.
 * @param draft The comment, as GitLab gives it.
 * @param author The person writing it, null when unknown.
 * @returns The comment.
 */
function pendingOf (draft: GitlabDraftNote, author: ForgeUser | null): ForgePendingComment {
  const position = draft.position
  return {
    id: String(draft.id),
    author,
    body: draft.note,
    path: position?.new_path ?? position?.old_path ?? null,
    file: position?.position_type === 'file',
    line: position?.new_line ?? position?.old_line ?? null,
    side: position?.new_line === null && position.old_line !== null ? 'old' : 'new',
    reply: draft.discussion_id !== null,
    discussionId: draft.discussion_id === null ? null : `gid://gitlab/Discussion/${draft.discussion_id}`
  }
}

/** What GitLab tells of a commit of a merge request besides its REST list, as {@link readCommitStates} reads it. */
interface GitlabCommitStateNode {
  sha: string
  author: { username: string, avatarUrl: string | null } | null
  signature: { verificationStatus: string | null } | null
  pipelines: { nodes: { status: string }[] } | null
}

/** The commits of a merge request GitLab gives with the person who wrote them, their signature and their last pipeline. */
const COMMIT_STATES_QUERY = `query ($path: ID!, $iid: String!, $after: String) { project(fullPath: $path) { mergeRequest(iid: $iid) {
  commits(first: ${CHANGE_PAGE_SIZE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { sha author { username avatarUrl } signature { verificationStatus } pipelines(first: 1) { nodes { status } } } }
} } }`

/**
 * Reads the picture and username of the author, the signature and the last pipeline of each commit of a merge request
 * of GitLab.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param number The number of the merge request.
 * @returns What GitLab tells of each commit, by its hash.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such merge request.
 */
async function readCommitStates (repository: ForgeRepository, token: string | null, number: number): Promise<Map<string, Pick<ForgeCommit, 'avatarUrl' | 'username' | 'verified' | 'checks'>>> {
  const origin = new URL(repository.webUrl).origin
  const states = new Map<string, Pick<ForgeCommit, 'avatarUrl' | 'username' | 'verified' | 'checks'>>()
  let after: string | null = null
  for (let page = 0; page < CHANGE_PAGES.commits; page += 1) {
    const answer: { project: { mergeRequest: { commits: { pageInfo: { hasNextPage: boolean, endCursor: string | null }, nodes: GitlabCommitStateNode[] } } | null } | null } = await queryGitlab(repository, token, () => COMMIT_STATES_QUERY, { path: repository.path, iid: String(number), after })
    const commits = answer.project?.mergeRequest?.commits
    if (!commits) {
      throw new ForgeError(404, `GitLab: no merge request !${number} in ${repository.path}`)
    }
    for (const node of commits.nodes) {
      const status = node.signature?.verificationStatus ?? null
      const pipeline = node.pipelines?.nodes[0]?.status ?? null
      states.set(node.sha, {
        avatarUrl: absoluteUrl(node.author?.avatarUrl ?? null, origin),
        username: node.author?.username ?? null,
        verified: status === null ? null : status.startsWith('VERIFIED'),
        checks: pipeline === null ? null : checkState(pipeline)
      })
    }
    if (!commits.pageInfo.hasNextPage) {
      break
    }
    after = commits.pageInfo.endCursor
  }
  return states
}

/**
 * Reads a file a merge request or a commit changes as GitLab gives it, the lines added and removed counted from its
 * diff, unknown when GitLab left the diff out.
 * @param entry The file.
 * @returns The file.
 */
export function gitlabFileChange (entry: GitlabDiff): GitFileChange {
  const omitted = entry.too_large === true || entry.collapsed === true
  const counts = omitted ? { additions: null, deletions: null } : countPatchLines(entry.diff)
  const status = entry.new_file ? 'A' : entry.deleted_file ? 'D' : entry.renamed_file ? 'R' : 'M'
  return { status, path: entry.new_path, from: entry.renamed_file ? entry.old_path : null, ...counts }
}

/**
 * Reads a commit of a merge request as the REST API of GitLab lists it.
 * @param entry The commit.
 * @returns The commit, the picture and username of its author, its signature and its checks unknown.
 */
export function gitlabCommit (entry: GitlabCommit): ForgeCommit {
  return {
    hash: entry.id,
    parents: entry.parent_ids ?? [],
    subject: entry.title,
    author: entry.author_name,
    email: entry.author_email ?? '',
    date: Date.parse(entry.committed_date) || 0,
    body: commitBody(entry.message ?? ''),
    avatarUrl: null,
    username: null,
    url: entry.web_url ?? null,
    verified: null,
    checks: null
  }
}

/** GitLab, hosted or on gitlab.com, read through its REST API. */
export const gitlab: GitForge = {
  name: 'gitlab',
  label: 'GitLab',
  icon: 'simple-icons:gitlab',

  matches (host) {
    return host === 'gitlab.com' || host.startsWith('gitlab.')
  },

  pullRequests (repository, token, states) {
    return readItems(repository, token, 'pullRequests', states, (node: GitlabMergeRequestNode, viewer, origin) => gitlabPullRequest(node, viewer, origin))
  },

  issues (repository, token, states) {
    return readItems(repository, token, 'issues', states, (node: GitlabItemNode, viewer, origin) => gitlabIssue(node, viewer, origin))
  },

  pullRequestList (repository, token, query, after) {
    return readGitlabList(repository, token, 'pullRequests', query, after, (node: GitlabMergeRequestNode, viewer, origin) => gitlabPullRequest(node, viewer, origin))
  },

  issueList (repository, token, query, after) {
    return readGitlabList(repository, token, 'issues', query, after, (node: GitlabItemNode, viewer, origin) => gitlabIssue(node, viewer, origin))
  },

  pullRequest (repository, token, number) {
    return readGitlabItem(repository, token, 'pullRequests', number, (node: GitlabMergeRequestNode, viewer, origin) => gitlabPullRequest(node, viewer, origin))
  },

  issue (repository, token, number) {
    return readGitlabItem(repository, token, 'issues', number, (node: GitlabItemNode, viewer, origin) => gitlabIssue(node, viewer, origin))
  },

  async commit (repository, token, sha) {
    const { project, init } = projectApi(repository, token)
    return gitlabCommit(await requestJson<GitlabCommit>('GitLab', `${project}/repository/commits/${encodeURIComponent(sha)}`, init))
  },

  async options (repository, token, field, search, after) {
    if (field === 'iterations' || field === 'epics' || field === 'issues' || field === 'contacts' || field === 'projects') {
      return { field, ...(await readGitlabChoices(repository, token, field, search, after)) }
    }
    if (field === 'savedReplies') {
      return readGitlabSavedReplies(repository, token, search)
    }
    if (field !== 'branches') {
      return readGitlabOptions(repository, token, field, search, after)
    }
    const page = Number(after ?? '1')
    if (!Number.isInteger(page) || page < 1) {
      throw new ForgeError(400, 'Not the start of a page of branches')
    }
    const { project, init } = projectApi(repository, token)
    const query = new URLSearchParams({ sort: 'updated_desc', per_page: String(BRANCH_PAGE), page: String(page), ...(search ? { search } : {}) })
    const found = await requestJson<{ name: string }[]>('GitLab', `${project}/repository/branches?${query}`, init)
    return { field, next: found.length === BRANCH_PAGE ? String(page + 1) : null, options: found.map(branch => branch.name) }
  },

  references (repository, token, kinds, search, after) {
    return readGitlabReferences(repository, token, kinds, search, after)
  },

  count (repository, token, kind, queries) {
    return countGitlab(repository, token, kind, queries)
  },

  async detail (repository, token, kind, number) {
    const { api, project, init } = projectApi(repository, token)
    const kept = (error: unknown): never[] => {
      if (error instanceof ForgeError && (error.status === 403 || error.status === 404)) {
        return []
      }
      throw error
    }
    const drafts = kind === 'pullRequests' && token
      ? requestJson<GitlabDraftNote[]>('GitLab', `${project}/merge_requests/${number}/draft_notes?per_page=100`, init).catch(kept).then(async list => {
          const user = list.length
            ? await requestJson<GitlabRestUser>('GitLab', `${api}/user`, init).catch((error: unknown) => {
                kept(error)
                return null
              })
            : null
          const author = user ? restUserOf(user) : null
          return list.map(draft => pendingOf(draft, author))
        })
      : Promise.resolve([])
    const settings = kind === 'pullRequests'
      ? requestJson<{ merge_method?: string }>('GitLab', project, init).catch((error: unknown) => {
          kept(error)
          return null
        })
      : Promise.resolve(null)
    const [detail, pending, found] = await Promise.all([readGitlabDetail(repository, token, kind, number), drafts, settings])
    if (!detail?.pullRequest) {
      return detail
    }
    const merged = detail.pullRequest.merged
    const ended = detail.pullRequest.closed
    if (ended) {
      const request = await requestJson<{ closed_by: GitlabRestUser | null }>('GitLab', `${project}/merge_requests/${number}`, init).catch((error: unknown) => {
        kept(error)
        return null
      })
      return { ...detail, pullRequest: { ...detail.pullRequest, reviewing: pending.length > 0, pendingComments: pending.length, pending, closed: { ...ended, by: request?.closed_by ? restUserOf(request.closed_by) : null } } }
    }
    if (!merged) {
      const merge = detail.pullRequest.merge
      // GitLab lets a merge skip its merge train only with merge commits.
      const immediate = merge.immediate && (merge.queue === null || found?.merge_method === 'merge')
      return { ...detail, pullRequest: { ...detail.pullRequest, reviewing: pending.length > 0, pendingComments: pending.length, pending, merge: { ...merge, fastForward: found?.merge_method === 'ff', immediate } } }
    }
    const [request, closed] = await Promise.all([
      requestJson<{ merge_commit_sha: string | null, squash_commit_sha: string | null }>('GitLab', `${project}/merge_requests/${number}`, init),
      requestJson<{ iid: number, title: string, web_url: string | null }[]>('GitLab', `${project}/merge_requests/${number}/closes_issues?per_page=100`, init).catch(kept)
    ])
    const closedIssues = closed.map(issue => ({ number: issue.iid, title: issue.title, url: issue.web_url }))
    const commit = merged.commit ?? request.merge_commit_sha ?? request.squash_commit_sha
    return { ...detail, pullRequest: { ...detail.pullRequest, reviewing: pending.length > 0, pendingComments: pending.length, pending, merged: { ...merged, commit, closedIssues } } }
  },

  act (repository, token, kind, number, detail, action) {
    return gitlabAct(repository, token, kind, number, detail, action)
  },

  pipelines (repository, token, target, count) {
    return typeof target === 'number' ? readGitlabPipelines(repository, token, target, count) : readGitlabBranchPipelines(repository, token, target, count)
  },

  workflows () {
    return Promise.resolve(null)
  },

  actOnPipelines (repository, token, action) {
    return gitlabPipelineAct(repository, token, action)
  },

  pipelineArtifacts (repository, token, pipelineId) {
    return readGitlabArtifacts(repository, token, pipelineId)
  },

  pullRequestReports (repository, token, number, pipelineId) {
    return readGitlabReports(repository, token, number, pipelineId)
  },

  testCases (repository, token, pipelineId, jobs, after) {
    return readGitlabTestCases(repository, token, pipelineId, jobs, after)
  },

  pipelineFindings (repository, token, pipelineId, after) {
    return readGitlabFindings(repository, token, pipelineId, after)
  },

  artifactFile (repository, token, artifact) {
    return openGitlabArtifact(repository, token, artifact)
  },

  async renderMarkdown (repository, token, text) {
    const { api, init } = projectApi(repository, token)
    const answer = await requestJson<{ html: string }>('GitLab', `${api}/markdown`, {
      ...init,
      method: 'POST',
      headers: { ...init.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, gfm: true, project: repository.path })
    })
    return answer.html
  },

  async uploadFile (repository, token, name, mime, bytes) {
    const { project, init } = projectApi(repository, token)
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), name)
    const answer = await requestJson<{ markdown: string }>('GitLab', `${project}/uploads`, { ...init, method: 'POST', body: form })
    return answer.markdown
  },

  jobLog (repository, token, job) {
    return readGitlabJobLog(repository, token, job)
  },

  upload (repository, token, upload) {
    const found = GITLAB_UPLOAD.exec(upload)
    if (!found) {
      return Promise.resolve(null)
    }
    const { project, init } = projectApi(repository, token)
    return requestFile('GitLab', `${project}/uploads/${found[1]}/${encodeURIComponent(decodeURIComponent(found[2]))}`, init)
  },

  timeline (repository, token, kind, number, page) {
    return readGitlabTimeline(repository, token, kind, number, page)
  },

  async pullRequestChanges (repository, token, number, target) {
    const { project, init } = projectApi(repository, token)
    const [listed, states] = await Promise.all([
      readPages(async read => requestJson<GitlabCommit[]>('GitLab', `${project}/merge_requests/${number}/commits?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), CHANGE_PAGES.commits),
      target === null ? readCommitStates(repository, token, number) : null
    ])
    const commits = listed.entries.map(entry => ({ ...gitlabCommit(entry), ...states?.get(entry.id) })).reverse()
    if (target === null) {
      const files = await readPages(async read => requestJson<GitlabDiff[]>('GitLab', `${project}/merge_requests/${number}/diffs?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), CHANGE_PAGES.files)
      const range = (await requestJson<{ diff_refs: { base_sha: string | null, head_sha: string | null } | null }>('GitLab', `${project}/merge_requests/${number}`, init)).diff_refs
      return { commits, base: range?.base_sha ?? null, head: range?.head_sha ?? null, files: files.entries.map(entry => forgeFile(gitlabFileChange(entry), entry.diff, null, null)), truncated: files.full }
    }
    const version = target.type === 'version'
      ? await requestJson<{ head_commit_sha: string, base_commit_sha: string }>('GitLab', `${project}/merge_requests/${number}/versions/${encodeURIComponent(target.version)}`, init)
      : null
    const from = target.from ?? version?.base_commit_sha ?? ''
    const to = target.type === 'range' ? target.to : version?.head_commit_sha ?? ''
    const compared = await requestJson<{ diffs: GitlabDiff[] }>('GitLab', `${project}/repository/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&straight=true`, init)
    return { commits, base: from, head: to, files: compared.diffs.map(entry => forgeFile(gitlabFileChange(entry), entry.diff, null, null)), truncated: false }
  },

  async fileSide (repository, token, commit, file) {
    const { project, init } = projectApi(repository, token)
    const address = `${project}/repository/files/${encodeURIComponent(file)}`
    const head = await requestFile('GitLab', `${address}?ref=${encodeURIComponent(commit)}`, { ...init, method: 'HEAD' })
    if (!head) {
      return { kind: 'absent' }
    }
    const size = Number(head.headers.get('x-gitlab-size'))
    if (size > MAX_CHANGE_BYTES) {
      return { kind: 'tooLarge', size }
    }
    const raw = await requestFile('GitLab', `${address}/raw?ref=${encodeURIComponent(commit)}`, init)
    return raw ? readBodySide(raw) : { kind: 'absent' }
  },

  async fileStream (repository, token, commit, file) {
    const { project, init } = projectApi(repository, token)
    return requestFile('GitLab', `${project}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(commit)}`, init)
  },

  async protectedBranches (repository, token) {
    const { project, init } = projectApi(repository, token)
    const listed = await readPages(async read => requestJson<{ name: string }[]>('GitLab', `${project}/protected_branches?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), CHANGE_PAGES.commits)
    return listed.entries.map(branch => branch.name)
  },

  async user (repository, token, username) {
    const answer = await queryGitlab<{ user: GitlabUserCardNode | null }>(repository, token, () => USER_CARD_QUERY, { username })
    const user = answer.user
    if (!user) {
      return null
    }
    const origin = new URL(repository.webUrl).origin
    return {
      ...userOf(user, origin),
      bio: user.bio || null,
      work: [user.jobTitle, user.organization].filter(Boolean).join(' at ') || null,
      location: user.location || null,
      pronouns: user.pronouns || null,
      status: user.status?.message || null
    }
  },

  async commitRequests (repository, token, sha) {
    const { project, init } = projectApi(repository, token)
    const requests = await requestJson<{ iid: number, state: string }[]>('GitLab', `${project}/repository/commits/${encodeURIComponent(sha)}/merge_requests`, init)
    return requests
      .sort((first, second) => (REQUEST_STATE_RANK[first.state.toLowerCase()] ?? 3) - (REQUEST_STATE_RANK[second.state.toLowerCase()] ?? 3) || second.iid - first.iid)
      .map(request => request.iid)
  },

  noteVersions () {
    return Promise.reject(new ForgeError(400, 'GitLab keeps no versions of a comment'))
  },

  issueForm (repository, token) {
    return readGitlabIssueForm(repository, token)
  },

  createIssue (repository, token, input) {
    return createGitlabIssue(repository, token, input)
  },

  pullRequestForm (repository, token, source, target) {
    return readGitlabPullRequestForm(repository, token, source, target)
  },

  createPullRequest (repository, token, input, number) {
    return createGitlabMergeRequest(repository, token, input, number)
  },

  createIssueBranch (repository, token, number) {
    return createGitlabIssueBranch(repository, token, number)
  },

  async avatars (repository, token, authors) {
    const { project, init } = projectApi(repository, token)
    const members = (await readPages(async read => requestJson<GitlabMember[]>('GitLab', `${project}/members/all?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), AVATAR_MEMBER_PAGES)).entries
    const byUsername = new Map(members.map(member => [member.username.toLowerCase(), member]))
    const names = members.map(member => plainName(member.name))
    const byName = new Map(members.flatMap((member, index) => (names[index] && names.indexOf(names[index]) === names.lastIndexOf(names[index]) ? [[names[index], member] as const] : [])))
    const host = new URL(repository.webUrl).hostname.toLowerCase()
    const parent = host.split('.').slice(1).join('.')
    return Object.fromEntries(authors.map(author => {
      const [local, domain = ''] = author.email.toLowerCase().split('@')
      const noreply = domain === `users.noreply.${host}` ? /^(?:\d+-)?(.+)$/.exec(local) : null
      const onHost = domain === host || domain.endsWith(`.${host}`)
      const byLocal = noreply ? byUsername.get(noreply[1]) : onHost || (parent.includes('.') && domain === parent) ? byUsername.get(local) : undefined
      const member = noreply
        ? byLocal
        : (byLocal && (onHost || namesMatch(author.name, byLocal.name)) ? byLocal : undefined) ?? (plainName(author.name) ? byName.get(plainName(author.name)) : undefined)
      return [author.email.toLowerCase(), member ? { url: member.avatar_url, username: member.username } : null]
    }))
  }
}

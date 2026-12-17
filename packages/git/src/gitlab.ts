import type { ForgeEventKind, ForgeItemBase, ForgeItemState, ForgeLabel, ForgeTimelineEvent, GitCommit, GitFileChange, PullRequestReview } from '@appsys-sas/devtool-shared'
import { CHANGE_PAGE_SIZE, CHANGE_PAGES, countPatchLines, ForgeError, type ForgeItems, type GitForge, joinStates, LIST_SIZE, readBodySide, readPages, requestFile, requestJson } from './forge.js'
import { MAX_CHANGE_BYTES } from './status.js'
import type { ForgeRepository } from './repository.js'

const REVIEWS: Record<string, PullRequestReview> = { requested_changes: 'changesRequested', not_approved: 'required' }

/** The state of GitLab listing the items of each state. */
const STATES: Record<ForgeItemState, string> = { open: 'opened', closed: 'closed', merged: 'merged' }

const LIST_QUERY = `per_page=${LIST_SIZE}&order_by=updated_at&sort=desc&with_labels_details=true`

/** The header of a hunk of a unified diff, giving the first old and new line numbers it holds. */
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** The mark starting the title of a draft merge request and the spaces after it, as GitLab recognizes and removes them. */
const DRAFT_TITLE = /^(?:\[draft\]|\(draft\)|draft:)[ \t\r\n\f\v]*/i

/** A character reference of HTML: a named one, or a decimal or hexadecimal code point. */
const HTML_REFERENCE = /&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi

/** The characters of the named references of HTML a system note holds. */
const HTML_NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: String.fromCodePoint(0xa0) }

interface GitlabItem {
  iid: number
  title: string
  web_url: string
  description: string | null
  updated_at: string
  author: { username: string } | null
  labels: { name: string, color: string | null }[] | null
  assignees: { username: string }[] | null
}

interface GitlabMergeRequest extends GitlabItem {
  draft: boolean
  source_branch: string
  target_branch: string
  detailed_merge_status: string | null
  reviewers: { username: string }[] | null
}

interface GitlabIssue extends GitlabItem {
  user_notes_count: number
}

/** Where a note about the code points: the changes it was written on and its lines. */
interface GitlabPosition {
  base_sha: string | null
  start_sha: string | null
  head_sha: string | null
  new_path: string | null
  old_path: string | null
  new_line: number | null
  old_line: number | null
}

interface GitlabNote {
  author: { username: string } | null
  body: string
  created_at: string
  system: boolean
  /** `DiffNote` for a note about lines of the code. */
  type: string | null
  position?: GitlabPosition | null
  /** Whether the thread it opens is resolved, also told by its discussion. */
  resolved?: boolean
}

interface GitlabDiscussion {
  /** Whether it is a single note rather than a thread that can be answered. */
  individual_note?: boolean
  /** Whether a thread that can be resolved is. */
  resolved?: boolean
  notes: GitlabNote[]
}

/** A version of the changes of a merge request, one per push. */
interface GitlabVersion {
  id: number
  head_commit_sha: string
  base_commit_sha: string
  start_commit_sha: string
}

/** The changes of a version of a merge request, file by file, each diff empty when too large to show. */
interface GitlabVersionChanges {
  diffs: { old_path: string, new_path: string, diff: string }[]
}

/** An event of a timeline and, for a discussion about the code, where its first note points. */
interface PlacedEvent {
  event: ForgeTimelineEvent
  position: GitlabPosition | null
}

/** The most pages of 100 discussions of a timeline read. */
const TIMELINE_PAGES = 10

/** What a system note is about, by the start of its text. */
const SYSTEM_NOTE_KINDS: [RegExp, ForgeEventKind][] = [
  [/label/, 'label'],
  [/^(un)?assigned/, 'assign'],
  [/requested review/, 'reviewRequest'],
  [/^merged/, 'merge'],
  [/^closed/, 'close'],
  [/^reopened/, 'reopen'],
  [/^(added \d+ commits?|force-pushed)/, 'push'],
  [/^changed title/, 'rename'],
  [/^mentioned in/, 'reference'],
  [/draft|ready/, 'draft']
]

/**
 * Gives the text of HTML: its tags removed and its character references replaced by their characters.
 * @param html The HTML.
 * @returns The text, an unknown or invalid reference kept as written.
 */
function htmlText (html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(HTML_REFERENCE, (reference, decimal: string | undefined, hexadecimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) {
      return HTML_NAMED[name.toLowerCase()] ?? reference
    }
    const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hexadecimal ?? '', 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : reference
  })
}

/**
 * Turns a note of GitLab into an event of a timeline: a comment, or the change a system note tells.
 * @param note The note.
 * @returns The event.
 */
function noteEvent (note: GitlabNote): ForgeTimelineEvent {
  const author = note.author?.username ?? null
  if (!note.system) {
    return { type: 'comment', author, createdAt: note.created_at, body: note.body }
  }
  const text = htmlText(note.body.split('\n')[0] ?? '').replaceAll('**', '').trim()
  const kind = SYSTEM_NOTE_KINDS.find(([pattern]) => pattern.test(text))?.[1] ?? 'other'
  return { type: 'event', author, createdAt: note.created_at, kind, text, label: null }
}

/**
 * Turns a discussion of GitLab into events of a timeline: a discussion about the code becomes a review
 * holding its thread, placed where its first note points when it points to a line, any other thread one
 * thread event, single notes their own events.
 * @param discussion The discussion.
 * @returns The events, in order.
 */
function discussionEvents (discussion: GitlabDiscussion): PlacedEvent[] {
  const [first] = discussion.notes
  const comments = discussion.notes.map(note => ({ author: note.author?.username ?? null, body: note.body, createdAt: note.created_at }))
  const resolved = (discussion.resolved ?? first?.resolved) === true
  if (first?.type === 'DiffNote') {
    const position = first.position ?? null
    const line = position?.new_line ?? position?.old_line ?? null
    const thread = {
      path: position?.new_path ?? position?.old_path ?? '',
      line,
      diffHunk: null,
      resolved,
      outdated: false,
      comments
    }
    return [{ event: { type: 'review', author: first.author?.username ?? null, createdAt: first.created_at, state: 'commented', body: '', threads: [thread] }, position: line === null ? null : position }]
  }
  if (first && discussion.individual_note === false) {
    return [{ event: { type: 'thread', author: first.author?.username ?? null, createdAt: first.created_at, resolved, comments }, position: null }]
  }
  return discussion.notes.map(note => ({ event: noteEvent(note), position: null }))
}

/**
 * Cuts the lines of a unified diff from the start of the hunk holding a line to that line, the excerpt
 * a comment about that line is shown under.
 * @param diff The unified diff of a file, empty when too large to show.
 * @param oldLine The line in the old version, for a line removed or unchanged.
 * @param newLine The line in the new version, for a line added or unchanged, preferred over the old one.
 * @returns The header of the hunk and its lines up to the line, null when no hunk holds it.
 */
function diffExcerpt (diff: string, oldLine: number | null, newLine: number | null): string | null {
  let hunk: string[] = []
  let oldNumber = 0
  let newNumber = 0
  for (const line of diff.split('\n')) {
    const header = HUNK_HEADER.exec(line)
    if (header) {
      hunk = [line]
      oldNumber = Number(header[1])
      newNumber = Number(header[2])
      continue
    }
    const mark = line[0]
    if (!hunk.length || (mark !== ' ' && mark !== '+' && mark !== '-')) {
      continue
    }
    hunk.push(line)
    if (newLine !== null ? mark !== '-' && newNumber === newLine : mark !== '+' && oldNumber === oldLine) {
      return hunk.join('\n')
    }
    oldNumber += mark === '+' ? 0 : 1
    newNumber += mark === '-' ? 0 : 1
  }
  return null
}

/**
 * Finds the version of a merge request a note about the code was written on.
 * @param versions The versions of the merge request.
 * @param position Where the note points.
 * @returns The version, undefined when none holds the changes the note was written on.
 */
function versionOf (versions: GitlabVersion[], position: GitlabPosition): GitlabVersion | undefined {
  return versions.find(version => version.head_commit_sha === position.head_sha && version.base_commit_sha === position.base_sha && version.start_commit_sha === position.start_sha)
}

/**
 * Reads the changes discussions about the code point to: one read of the versions of the merge request, then
 * one read of each version they point to, at the same time.
 * @param item The address of the merge request in the API.
 * @param init The request options.
 * @param positions Where the discussions point.
 * @returns What gives the excerpt of a position, null when its version or its file is not read or not understood.
 * @throws {ForgeError} When the versions cannot be read.
 */
async function readExcerpts (item: string, init: RequestInit, positions: GitlabPosition[]): Promise<(position: GitlabPosition) => string | null> {
  const versions = await requestJson<GitlabVersion[]>('GitLab', `${item}/versions?per_page=100`, init)
  const ids = new Set(positions.flatMap(position => versionOf(versions, position)?.id ?? []))
  const changes = new Map(
    await Promise.all([...ids].map(async id => [id, await requestJson<GitlabVersionChanges>('GitLab', `${item}/versions/${id}`, init).catch(() => null)] as const))
  )
  return position => {
    try {
      const version = versionOf(versions, position)
      const file = version ? changes.get(version.id)?.diffs.find(entry => entry.new_path === position.new_path && entry.old_path === position.old_path) : undefined
      return file ? diffExcerpt(file.diff, position.old_line, position.new_line) : null
    } catch {
      return null
    }
  }
}

/**
 * Gives the discussions about the code among events the excerpt of the changes they are about. The excerpt
 * only completes a discussion: one that cannot be read, whatever the answer of the forge, stays null and never
 * fails the events.
 * @param item The address of the merge request in the API.
 * @param init The request options.
 * @param placed The events and where their discussions about the code point.
 * @returns The events, in order.
 */
async function withExcerpts (item: string, init: RequestInit, placed: PlacedEvent[]): Promise<ForgeTimelineEvent[]> {
  const positions = placed.flatMap(({ position }) => position ?? [])
  if (!positions.length) {
    return placed.map(({ event }) => event)
  }
  const excerpt = await readExcerpts(item, init, positions).catch(() => null)
  return placed.map(({ event, position }) => {
    if (!position || event.type !== 'review') {
      return event
    }
    const diffHunk = excerpt?.(position) ?? null
    return { ...event, threads: event.threads.map(thread => ({ ...thread, diffHunk })) }
  })
}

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
function projectApi (repository: ForgeRepository, token: string | null): { api: string, project: string, init: RequestInit } {
  const api = `${new URL(repository.webUrl).origin}/api/v4`
  return { api, project: `${api}/projects/${encodeURIComponent(repository.path)}`, init: token ? { headers: { 'PRIVATE-TOKEN': token } } : {} }
}

/**
 * Reads the last changed items of a project in each state asked for, with the username the token belongs to.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param list The list of the project, `merge_requests` or `issues`.
 * @param states The states read.
 * @param read Turns an item of GitLab read in a state into an item of the devtool.
 * @returns The username and the items, the last changed first.
 */
async function readItems<T extends ForgeItemBase, R extends GitlabItem> (
  repository: ForgeRepository,
  token: string | null,
  list: string,
  states: readonly ForgeItemState[],
  read: (item: R, viewer: string | null, state: ForgeItemState) => T
): Promise<ForgeItems<T>> {
  const { api, project, init } = projectApi(repository, token)
  const [user, lists] = await Promise.all([
    token ? requestJson<{ username: string }>('GitLab', `${api}/user`, init) : Promise.resolve(null),
    Promise.all(states.map(async state => ({ state, items: await requestJson<R[]>('GitLab', `${project}/${list}?state=${STATES[state]}&${LIST_QUERY}`, init) })))
  ])
  const viewer = user?.username ?? null
  return { viewer, items: joinStates(lists.map(({ state, items }) => items.map(item => read(item, viewer, state)))) }
}

/**
 * Reads what every item of GitLab has.
 * @param item The merge request or the issue.
 * @param viewer The username of the token, null without token.
 * @param state The state it was read in.
 * @returns Its number, title, link, author, description, labels, last change, state, assignees and whether
 * the person wrote it or is assigned to it.
 */
function baseOf (item: GitlabItem, viewer: string | null, state: ForgeItemState) {
  const assignees = (item.assignees ?? []).map(assignee => assignee.username)
  return {
    number: item.iid,
    title: item.title,
    url: item.web_url,
    author: item.author?.username ?? null,
    body: item.description ?? '',
    labels: (item.labels ?? []).map((label): ForgeLabel => ({ name: label.name, color: label.color })),
    updatedAt: item.updated_at,
    state,
    mine: viewer !== null && item.author?.username === viewer,
    assignees,
    assigned: viewer !== null && assignees.includes(viewer)
  }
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
  author_name: string
  committed_date: string
  parent_ids?: string[]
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
 * Reads a commit of a merge request as GitLab gives it.
 * @param entry The commit.
 * @returns The commit.
 */
export function gitlabCommit (entry: GitlabCommit): GitCommit {
  return { hash: entry.id, parents: entry.parent_ids ?? [], subject: entry.title, author: entry.author_name, date: Date.parse(entry.committed_date) || 0 }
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
    return readItems(repository, token, 'merge_requests', states, (mergeRequest: GitlabMergeRequest, viewer, state) => ({
      ...baseOf(mergeRequest, viewer, state),
      title: mergeRequest.draft ? mergeRequest.title.replace(DRAFT_TITLE, '') : mergeRequest.title,
      branch: mergeRequest.source_branch,
      base: mergeRequest.target_branch,
      draft: mergeRequest.draft,
      checks: mergeRequest.detailed_merge_status === 'ci_still_running' ? 'pending' : null,
      review: REVIEWS[mergeRequest.detailed_merge_status ?? ''] ?? null,
      reviewRequested: state === 'open' && viewer !== null && (mergeRequest.reviewers ?? []).some(reviewer => reviewer.username === viewer)
    }))
  },

  issues (repository, token, states) {
    return readItems(repository, token, 'issues', states, (issue: GitlabIssue, viewer, state) => ({ ...baseOf(issue, viewer, state), comments: issue.user_notes_count }))
  },

  async timeline (repository, token, kind, number, page) {
    const { project, init } = projectApi(repository, token)
    const item = `${project}/${kind === 'pullRequests' ? 'merge_requests' : 'issues'}/${number}`
    const discussions: GitlabDiscussion[] = []
    for (let read = 1; read <= TIMELINE_PAGES; read += 1) {
      const answer = await requestJson<GitlabDiscussion[]>('GitLab', `${item}/discussions?per_page=100&page=${read}`, init)
      discussions.push(...answer)
      if (answer.length < 100) {
        break
      }
    }
    const placed = discussions.flatMap(discussionEvents)
    const end = 'before' in page ? Math.min(Number(page.before) || 0, placed.length) : placed.length
    const start = 'last' in page ? Math.max(end - page.last, 0) : 0
    return { events: await withExcerpts(item, init, placed.slice(start, end)), before: start > 0 ? String(start) : null, remaining: start }
  },

  async pullRequestChanges (repository, token, number, commit) {
    const { project, init } = projectApi(repository, token)
    const page = (route: string) => async (read: number) => requestJson<GitlabDiff[]>('GitLab', `${project}/${route}?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init)
    const listed = await readPages(async read => requestJson<GitlabCommit[]>('GitLab', `${project}/merge_requests/${number}/commits?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), CHANGE_PAGES.commits)
    const commits = listed.entries.map(gitlabCommit).reverse()
    if (commit !== null && !commits.some(entry => entry.hash === commit)) {
      throw new ForgeError(404, `GitLab: ${commit} is not a commit of !${number}`)
    }
    const files = await readPages(page(commit === null ? `merge_requests/${number}/diffs` : `repository/commits/${commit}/diff`), CHANGE_PAGES.files)
    const range = commit === null
      ? (await requestJson<{ diff_refs: { base_sha: string | null, head_sha: string | null } | null }>('GitLab', `${project}/merge_requests/${number}`, init)).diff_refs
      : { base_sha: commits.find(entry => entry.hash === commit)?.parents[0] ?? null, head_sha: commit }
    return { commits, base: range?.base_sha ?? null, head: range?.head_sha ?? null, files: files.entries.map(gitlabFileChange), truncated: files.full }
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
      return [author.email.toLowerCase(), member?.avatar_url ?? null]
    }))
  }
}

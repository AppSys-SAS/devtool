import type { ForgeDiscussion, ForgeEventKind, ForgeKind, ForgeNote, ForgeSuggestion, ForgeTimelineEvent, ForgeTimelinePage, ForgeTimelinePart } from '@appsys-sas/devtool-shared'
import { CHANGE_PAGE_SIZE, escapeHtml, ForgeError, labelColor, readPages, requestJson } from '../forge.js'
import { AWARD_FIELDS, type GitlabAwarded, type GitlabUserNode, queryGitlab, reactionsOf, userOf } from './items.js'
import type { ForgeRepository } from '../../repository.js'

const USER_FIELDS = 'username name avatarUrl webUrl'

/**
 * The kind of the change a system note tells, by the icon GitLab shows next to it, then by the start of its text where
 * one icon stands for several changes; the first matching wins.
 */
const SYSTEM_NOTES: [RegExp, RegExp, ForgeEventKind][] = [
  [/^user$/, /^requested review|^removed review/, 'reviewRequest'],
  [/^user$/, /./, 'assign'],
  [/^pencil$/, /draft|ready/, 'draft'],
  [/^pencil$/, /title/, 'rename'],
  [/^pencil$|^todo-done$/, /./, 'description'],
  [/^commit$|^fork$/, /./, 'push'],
  [/^comment-dots$/, /./, 'reference'],
  [/approv|^check$|^error$/, /./, 'approve'],
  [/label/, /./, 'label'],
  [/milestone|clock|timer/, /./, 'milestone'],
  [/merge|mr-system-note-empty/, /./, 'merge'],
  [/close/, /./, 'close'],
  [/open/, /./, 'reopen']
]

/**
 * Tells what kind of change a system note of GitLab tells.
 * @param icon The icon GitLab shows next to it.
 * @param body Its text, in Markdown.
 * @returns The kind, `other` for a change the devtool does not tell apart.
 */
function systemNoteKind (icon: string | null, body: string): ForgeEventKind {
  return SYSTEM_NOTES.find(([iconPattern, text]) => iconPattern.test(icon ?? '') && text.test(body.trim()))?.[2] ?? 'other'
}

/** A note of GitLab, as the timeline reads it. */
interface GitlabNoteNode extends GitlabAwarded {
  id: string
  body: string
  bodyHtml: string | null
  system: boolean
  systemNoteIconName: string | null
  internal: boolean | null
  createdAt: string
  lastEditedAt: string | null
  lastEditedBy?: GitlabUserNode | null
  author: GitlabUserNode | null
  url: string | null
  maxAccessLevelOfAuthor: string | null
  authorIsContributor: boolean | null
  userPermissions: { adminNote: boolean, awardEmoji: boolean }
  position: { positionType?: string | null, filePath: string | null, newPath: string | null, oldPath: string | null, newLine: number | null, oldLine: number | null, diffRefs: { headSha: string } | null } | null
}

/** A discussion of GitLab, as the timeline reads it. */
interface GitlabDiscussionNode {
  id: string
  resolvable: boolean
  resolved: boolean
  resolvedBy: GitlabUserNode | null
  userPermissions: { resolveNote: boolean }
  truncatedDiffLines?: { text: string, oldLine?: number | null, newLine?: number | null }[] | null
  notes: { nodes: GitlabNoteNode[] }
}

/** A page of the discussions of an item of GitLab, read from its end. */
interface GitlabTimelineAnswer {
  currentUser: { username: string } | null
  project: {
    item: {
      diffHeadSha?: string | null
      userPermissions: { createNote: boolean }
      discussions: { pageInfo: { hasPreviousPage: boolean, startCursor: string | null }, nodes: GitlabDiscussionNode[] }
    } | null
  } | null
}

/**
 * Writes the query reading a page of the discussions of a merge request or an issue of GitLab, from the end.
 * @param kind Whether the item is a merge request or an issue.
 * @returns The query, taking `$path`, `$iid`, the size `$last` and the cursor `$before`.
 */
function timelineQuery (kind: ForgeKind): string {
  const mergeRequest = kind === 'pullRequests'
  return `query ($path: ID!, $iid: String!, $last: Int!, $before: String) {
  currentUser { username }
  project(fullPath: $path) {
    item: ${mergeRequest ? 'mergeRequest' : 'issue'}(iid: $iid) {
      ${mergeRequest ? 'diffHeadSha' : ''}
      userPermissions { createNote }
      discussions(last: $last, before: $before) {
        pageInfo { hasPreviousPage startCursor }
        nodes {
          id resolvable resolved resolvedBy { ${USER_FIELDS} } userPermissions { resolveNote }
          ${mergeRequest ? 'truncatedDiffLines { text oldLine newLine }' : ''}
          notes(first: 100) {
            nodes {
              id body bodyHtml system systemNoteIconName internal createdAt lastEditedAt lastEditedBy { ${USER_FIELDS} } author { ${USER_FIELDS} } url maxAccessLevelOfAuthor authorIsContributor
              ${AWARD_FIELDS}
              userPermissions { adminNote awardEmoji }
              position { positionType filePath newPath oldPath newLine oldLine diffRefs { headSha } }
            }
          }
        }
      }
    }
  }
}`
}

/**
 * Reads a note of GitLab.
 * @param note The note.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @param suggestions The changes of the code the note suggests.
 * @returns The note.
 */
function noteOf (note: GitlabNoteNode, viewer: string | null, origin: string, suggestions: ForgeSuggestion[]): ForgeNote {
  return {
    id: note.id,
    author: note.author ? userOf(note.author, origin) : null,
    html: note.bodyHtml ?? '',
    body: note.body,
    createdAt: note.createdAt,
    edited: note.lastEditedAt !== null && note.lastEditedAt !== note.createdAt
      ? { at: note.lastEditedAt, by: note.lastEditedBy ? userOf(note.lastEditedBy, origin) : null, versions: false }
      : null,
    internal: note.internal === true,
    reactions: reactionsOf(note, viewer),
    hidden: null,
    canHide: false,
    canUnhide: false,
    canEdit: note.userPermissions.adminNote,
    canDelete: note.userPermissions.adminNote,
    canReact: note.userPermissions.awardEmoji,
    role: note.maxAccessLevelOfAuthor ?? (note.authorIsContributor ? 'Contributor' : null),
    url: note.url,
    pending: false,
    suggestions
  }
}

/**
 * Writes the lines of the change a discussion about the code shows, in the unified diff format, under a header giving
 * the numbers of its first lines when GitLab numbers them and gives no header.
 * @param lines The lines GitLab gives, up to the line commented, each with the mark of its kind of the unified diff.
 * @returns The lines, null when GitLab gives none.
 */
function diffHunkOf (lines: GitlabDiscussionNode['truncatedDiffLines']): string | null {
  if (!lines?.length) {
    return null
  }
  const texts = lines.map(line => line.text)
  if (texts[0].startsWith('@@')) {
    return texts.join('\n')
  }
  const start = (side: 'oldLine' | 'newLine', skipped: string): number | null => {
    const index = lines.findIndex(line => line[side] !== null && line[side] !== undefined)
    return index < 0 ? null : (lines[index][side] ?? 0) - texts.slice(0, index).filter(text => !text.startsWith(skipped)).length
  }
  const oldStart = start('oldLine', '+')
  const newStart = start('newLine', '-')
  return oldStart === null && newStart === null ? texts.join('\n') : [`@@ -${oldStart ?? 0} +${newStart ?? 0} @@`, ...texts].join('\n')
}

/**
 * Turns a discussion of GitLab into events of a timeline: each system note becomes the change it tells, any other
 * discussion a discussion, placed in the code for a discussion about the code.
 * @param discussion The discussion.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @param head The last commit of the merge request, null for an issue or when unknown.
 * @param canReply Whether the person may comment on the item.
 * @param rest What only the REST API of GitLab tells of the discussions and their notes.
 * @returns The events.
 */
function discussionEvents (discussion: GitlabDiscussionNode, viewer: string | null, origin: string, head: string | null, canReply: boolean, rest: GitlabRestNotes): ForgeTimelineEvent[] {
  const notes = discussion.notes.nodes
  const [first] = notes
  if (!first) {
    return []
  }
  if (first.system) {
    return notes.map(note => ({
      type: 'event',
      actor: note.author ? userOf(note.author, origin) : null,
      createdAt: note.createdAt,
      kind: systemNoteKind(note.systemNoteIconName, note.body),
      html: note.bodyHtml ?? '',
      label: null
    }))
  }
  const position = first.position
  const path = position?.newPath ?? position?.oldPath ?? position?.filePath ?? null
  const result: ForgeDiscussion = {
    id: discussion.id,
    notes: notes.map(note => noteOf(note, viewer, origin, rest.suggestions.get(note.id) ?? [])),
    resolvable: discussion.resolvable,
    resolved: discussion.resolved,
    resolvedBy: discussion.resolvedBy ? userOf(discussion.resolvedBy, origin) : null,
    canReply,
    canResolve: discussion.resolvable && discussion.userPermissions.resolveNote,
    position: position && path
      ? {
          path,
          file: position.positionType?.toLowerCase() === 'file',
          line: position.newLine ?? position.oldLine,
          startLine: rest.startLines.get(discussion.id) ?? null,
          side: position.newLine === null && position.oldLine !== null ? 'old' : 'new',
          outdated: head !== null && position.diffRefs !== null && position.diffRefs.headSha !== head,
          diffHunk: diffHunkOf(discussion.truncatedDiffLines)
        }
      : null
  }
  return [{ type: 'discussion', actor: result.notes[0].author, createdAt: first.createdAt, discussion: result }]
}

/** A point of the code a discussion of GitLab is about, as its REST API gives the lines a discussion spans. */
interface GitlabRangePoint {
  old_line: number | null
  new_line: number | null
}

/** A discussion of a merge request, as the REST API of GitLab lists it, which alone tells the lines it spans and the suggestions of its notes. */
interface GitlabRestDiscussion {
  id: string
  notes: {
    id: number
    position?: { new_line: number | null, line_range?: { start: GitlabRangePoint, end: GitlabRangePoint } | null } | null
    suggestions?: { id: number, from_content: string, to_content: string, applied: boolean, appliable: boolean }[]
  }[]
}

/** What only the REST API of GitLab tells of the discussions of a merge request and their notes. */
interface GitlabRestNotes {
  /** The first line of each discussion about several lines of code, by the identifier of the discussion in GraphQL. */
  startLines: Map<string, number>
  /** The suggestions of each note suggesting changes of the code, by the identifier of the note in GraphQL. */
  suggestions: Map<string, ForgeSuggestion[]>
}

/** How many pages of discussions of a merge request are read at most to find what only the REST API tells. */
const REST_DISCUSSION_PAGES = 10

/**
 * Reads what the GraphQL API of GitLab does not tell of the discussions of a merge request: the first line of those
 * about several lines of code, and the suggestions of their notes.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param number The number of the merge request.
 * @returns The first lines, on the side of the line each discussion ends at, and the suggestions.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readRestNotes (repository: ForgeRepository, token: string | null, number: number): Promise<GitlabRestNotes> {
  const discussions = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}/merge_requests/${number}/discussions`
  const init = token ? { headers: { 'PRIVATE-TOKEN': token } } : {}
  const listed = await readPages(async read => requestJson<GitlabRestDiscussion[]>('GitLab', `${discussions}?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), REST_DISCUSSION_PAGES)
  const rest: GitlabRestNotes = { startLines: new Map(), suggestions: new Map() }
  for (const discussion of listed.entries) {
    for (const note of discussion.notes) {
      if (note.suggestions?.length) {
        rest.suggestions.set(`gid://gitlab/Note/${note.id}`, note.suggestions.map(suggestion => ({
          id: String(suggestion.id),
          from: suggestion.from_content,
          to: suggestion.to_content,
          applied: suggestion.applied,
          appliable: suggestion.appliable
        })))
      }
    }
    const position = discussion.notes[0]?.position
    const range = position?.line_range
    if (!position || !range) {
      continue
    }
    const side: keyof GitlabRangePoint = position.new_line === null ? 'old_line' : 'new_line'
    const start = range.start[side]
    if (start !== null && start !== range.end[side]) {
      rest.startLines.set(`gid://gitlab/Discussion/${discussion.id}`, start)
    }
  }
  return rest
}

/** A person as the REST API of GitLab gives it. */
interface GitlabRestUser {
  username: string
  name: string | null
  avatar_url: string | null
  web_url: string | null
}

/** A change of the labels, the milestone or the state of an item of GitLab, which its REST API lists apart from the notes. */
interface GitlabResourceEvent {
  created_at: string
  user: GitlabRestUser | null
  action?: string
  label?: { name: string, color: string | null } | null
  milestone?: { title: string } | null
  state?: string
  source_commit?: string | null
}

/** The changes of an item GitLab lists apart from its notes, by the name of their list. */
const RESOURCE_EVENTS = ['label', 'milestone', 'state'] as const

/** How many pages of each list of changes of an item are read at most. */
const RESOURCE_PAGES = 10

/** The kind and the words of each change of the state of an item of GitLab. */
const STATE_EVENTS: Record<string, { kind: ForgeEventKind, text: string }> = {
  closed: { kind: 'close', text: 'closed' },
  reopened: { kind: 'reopen', text: 'reopened' },
  merged: { kind: 'merge', text: 'merged' }
}

/**
 * Reads a change of the labels, the milestone or the state of an item of GitLab as an event of its timeline.
 * @param list The list the change comes from.
 * @param entry The change.
 * @param origin The origin of the instance.
 * @returns The event, null for a change the timeline does not show.
 */
function resourceEvent (list: typeof RESOURCE_EVENTS[number], entry: GitlabResourceEvent, origin: string): ForgeTimelineEvent | null {
  const actor = entry.user ? userOf({ username: entry.user.username, name: entry.user.name, avatarUrl: entry.user.avatar_url, webUrl: entry.user.web_url }, origin) : null
  const removed = entry.action === 'remove'
  if (list === 'label') {
    return entry.label
      ? { type: 'event', actor, createdAt: entry.created_at, kind: 'label', html: removed ? 'removed the label' : 'added the label', label: { name: entry.label.name, color: labelColor(entry.label.color) } }
      : null
  }
  if (list === 'milestone') {
    return entry.milestone
      ? { type: 'event', actor, createdAt: entry.created_at, kind: 'milestone', html: escapeHtml(removed ? `removed this from the ${entry.milestone.title} milestone` : `added this to the ${entry.milestone.title} milestone`), label: null }
      : null
  }
  const state = STATE_EVENTS[entry.state ?? '']
  return state
    ? { type: 'event', actor, createdAt: entry.created_at, kind: state.kind, html: escapeHtml(entry.source_commit ? `${state.text} via commit ${entry.source_commit.slice(0, 8)}` : state.text), label: null }
    : null
}

/**
 * Reads the changes of the labels, the milestone and the state of a merge request or an issue of GitLab, which its
 * GraphQL API leaves out of the notes.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind Whether the item is a merge request or an issue.
 * @param number The number of the item.
 * @returns The changes as events, in no particular order.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readResourceEvents (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number): Promise<ForgeTimelineEvent[]> {
  const origin = new URL(repository.webUrl).origin
  const item = `${origin}/api/v4/projects/${encodeURIComponent(repository.path)}/${kind === 'pullRequests' ? 'merge_requests' : 'issues'}/${number}`
  const init = token ? { headers: { 'PRIVATE-TOKEN': token } } : {}
  const lists = await Promise.all(RESOURCE_EVENTS.map(async list => ({
    list,
    read: await readPages(async page => requestJson<GitlabResourceEvent[]>('GitLab', `${item}/resource_${list}_events?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, init), RESOURCE_PAGES)
  })))
  return lists.flatMap(({ list, read }) => read.entries.flatMap(entry => resourceEvent(list, entry, origin) ?? []))
}

/**
 * Reads where a part of the timeline starts: the cursor of its discussions and the time its changes end at, the place
 * the part after it gave, or a bare cursor.
 * @param before The place, as the part after it gave it.
 * @returns The cursor of the discussions and the time, exclusive, the changes of the part end at, null for none.
 * @throws {ForgeError} For a place no part gave.
 */
function timelinePlace (before: string): { cursor: string, until: number | null } {
  if (!before.startsWith('{')) {
    return { cursor: before, until: null }
  }
  let place: { cursor?: unknown, until?: unknown } | null
  try {
    place = JSON.parse(before) as { cursor?: unknown, until?: unknown } | null
  } catch {
    place = null
  }
  if (typeof place?.cursor !== 'string' || (place.until !== null && typeof place.until !== 'number')) {
    throw new ForgeError(400, 'Not the start of a part of the timeline')
  }
  return { cursor: place.cursor, until: place.until }
}

/**
 * Reads a part of the timeline of a merge request or an issue of GitLab from its end: its discussions, its comments and
 * the changes its system notes tell, every system note its own event.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param kind Whether the item is a merge request or an issue.
 * @param number The number of the item.
 * @param page The last discussions, or every discussion before a place.
 * @returns The events, the oldest first, and where the discussions before them start.
 * @throws {ForgeError} When GitLab refuses or fails, or holds no such project or item.
 */
export async function readGitlabTimeline (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, page: ForgeTimelinePage): Promise<ForgeTimelinePart> {
  const place = 'before' in page ? timelinePlace(page.before) : { cursor: null, until: null }
  const [answer, rest, changes] = await Promise.all([
    queryGitlab<GitlabTimelineAnswer>(repository, token, () => timelineQuery(kind), {
      path: repository.path,
      iid: String(number),
      last: 'last' in page ? page.last : 100,
      before: place.cursor
    }),
    kind === 'pullRequests' ? readRestNotes(repository, token, number) : { startLines: new Map<string, number>(), suggestions: new Map<string, ForgeSuggestion[]>() },
    readResourceEvents(repository, token, kind, number)
  ])
  const item = answer.project?.item
  if (!item) {
    throw new ForgeError(404, `GitLab: no ${kind === 'pullRequests' ? 'merge request' : 'issue'} ${number} in ${repository.path}`)
  }
  const viewer = answer.currentUser?.username ?? null
  const origin = new URL(repository.webUrl).origin
  const discussions = item.discussions.nodes.flatMap(discussion => discussionEvents(discussion, viewer, origin, item.diffHeadSha ?? null, item.userPermissions.createNote, rest))
  const { hasPreviousPage, startCursor } = item.discussions.pageInfo
  const from = hasPreviousPage ? Math.min(...item.discussions.nodes.map(discussion => Date.parse(discussion.notes.nodes[0]?.createdAt ?? ''))) : null
  const within = changes.filter(change => {
    const at = Date.parse(change.createdAt)
    return (from === null || Number.isNaN(from) || at >= from) && (place.until === null || at < place.until)
  })
  const events = [...discussions, ...within].sort((first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt))
  const before = hasPreviousPage && startCursor ? JSON.stringify({ cursor: startCursor, until: from !== null && !Number.isNaN(from) ? from : null }) : null
  return { events, before, remaining: before ? 1 : 0 }
}

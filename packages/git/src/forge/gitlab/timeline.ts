import type { ForgeDiscussion, ForgeEventKind, ForgeKind, ForgeNote, ForgeTimelineEvent, ForgeTimelinePage, ForgeTimelinePart, ForgeUser } from '@appsys-sas/devtool-shared'
import { absoluteUrl, CHANGE_PAGE_SIZE, ForgeError, readPages, requestJson } from '../forge.js'
import { AWARD_FIELDS, type GitlabAwarded, queryGitlab, reactionsOf } from './items.js'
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

/** A person of GitLab, as the timeline reads it. */
interface GitlabUserNode {
  username: string
  name: string | null
  avatarUrl: string | null
  webUrl: string | null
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
  author: GitlabUserNode | null
  url: string | null
  maxAccessLevelOfAuthor: string | null
  authorIsContributor: boolean | null
  userPermissions: { adminNote: boolean, awardEmoji: boolean }
  position: { filePath: string | null, newPath: string | null, oldPath: string | null, newLine: number | null, oldLine: number | null, diffRefs: { headSha: string } | null } | null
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
              id body bodyHtml system systemNoteIconName internal createdAt lastEditedAt author { ${USER_FIELDS} } url maxAccessLevelOfAuthor authorIsContributor
              ${AWARD_FIELDS}
              userPermissions { adminNote awardEmoji }
              position { filePath newPath oldPath newLine oldLine diffRefs { headSha } }
            }
          }
        }
      }
    }
  }
}`
}

/**
 * Reads a person of GitLab.
 * @param user The person as GitLab gives it.
 * @param origin The origin of the instance.
 * @returns The person.
 */
function userOf (user: GitlabUserNode, origin: string): ForgeUser {
  return { username: user.username, name: user.name || user.username, avatarUrl: absoluteUrl(user.avatarUrl, origin), url: absoluteUrl(user.webUrl, origin) }
}

/**
 * Reads a note of GitLab.
 * @param note The note.
 * @param viewer The username of the token, null without token.
 * @param origin The origin of the instance.
 * @returns The note.
 */
function noteOf (note: GitlabNoteNode, viewer: string | null, origin: string): ForgeNote {
  return {
    id: note.id,
    author: note.author ? userOf(note.author, origin) : null,
    html: note.bodyHtml ?? '',
    body: note.body,
    createdAt: note.createdAt,
    edited: note.lastEditedAt !== null && note.lastEditedAt !== note.createdAt,
    internal: note.internal === true,
    reactions: reactionsOf(note, viewer),
    canEdit: note.userPermissions.adminNote,
    canReact: note.userPermissions.awardEmoji,
    role: note.maxAccessLevelOfAuthor ?? (note.authorIsContributor ? 'Contributor' : null),
    url: note.url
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
 * @param startLine The first line of the code the discussion is about when it spans several, null for one line.
 * @returns The events.
 */
function discussionEvents (discussion: GitlabDiscussionNode, viewer: string | null, origin: string, head: string | null, canReply: boolean, startLine: number | null): ForgeTimelineEvent[] {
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
    notes: notes.map(note => noteOf(note, viewer, origin)),
    resolvable: discussion.resolvable,
    resolved: discussion.resolved,
    resolvedBy: discussion.resolvedBy ? userOf(discussion.resolvedBy, origin) : null,
    canReply,
    canResolve: discussion.resolvable && discussion.userPermissions.resolveNote,
    position: position && path
      ? {
          path,
          line: position.newLine ?? position.oldLine,
          startLine,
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

/** A discussion of a merge request, as the REST API of GitLab lists it, which alone tells the lines it spans. */
interface GitlabRestDiscussion {
  id: string
  notes: { position?: { new_line: number | null, line_range?: { start: GitlabRangePoint, end: GitlabRangePoint } | null } | null }[]
}

/** How many pages of discussions of a merge request are read at most to find the lines they span. */
const RANGE_PAGES = 10

/**
 * Reads the first line of each discussion of a merge request of GitLab about several lines of code, which its GraphQL API
 * does not tell.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param number The number of the merge request.
 * @returns The first line, on the side of the line the discussion ends at, by the identifier of the discussion in GraphQL.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readStartLines (repository: ForgeRepository, token: string | null, number: number): Promise<Map<string, number>> {
  const discussions = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}/merge_requests/${number}/discussions`
  const init = token ? { headers: { 'PRIVATE-TOKEN': token } } : {}
  const listed = await readPages(async read => requestJson<GitlabRestDiscussion[]>('GitLab', `${discussions}?per_page=${CHANGE_PAGE_SIZE}&page=${read}`, init), RANGE_PAGES)
  const starts = new Map<string, number>()
  for (const discussion of listed.entries) {
    const position = discussion.notes[0]?.position
    const range = position?.line_range
    if (!position || !range) {
      continue
    }
    const side: keyof GitlabRangePoint = position.new_line === null ? 'old_line' : 'new_line'
    const start = range.start[side]
    if (start !== null && start !== range.end[side]) {
      starts.set(`gid://gitlab/Discussion/${discussion.id}`, start)
    }
  }
  return starts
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
  const [answer, startLines] = await Promise.all([
    queryGitlab<GitlabTimelineAnswer>(repository, token, () => timelineQuery(kind), {
      path: repository.path,
      iid: String(number),
      last: 'last' in page ? page.last : 100,
      before: 'before' in page ? page.before : null
    }),
    kind === 'pullRequests' ? readStartLines(repository, token, number) : new Map<string, number>()
  ])
  const item = answer.project?.item
  if (!item) {
    throw new ForgeError(404, `GitLab: no ${kind === 'pullRequests' ? 'merge request' : 'issue'} ${number} in ${repository.path}`)
  }
  const viewer = answer.currentUser?.username ?? null
  const origin = new URL(repository.webUrl).origin
  const events = item.discussions.nodes.flatMap(discussion => discussionEvents(discussion, viewer, origin, item.diffHeadSha ?? null, item.userPermissions.createNote, startLines.get(discussion.id) ?? null))
  const before = item.discussions.pageInfo.hasPreviousPage ? item.discussions.pageInfo.startCursor : null
  return { events, before, remaining: before ? 1 : 0 }
}

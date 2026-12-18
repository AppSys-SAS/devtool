import type { ForgeDiscussion, ForgeEventKind, ForgeHideReason, ForgeKind, ForgeNote, ForgeReaction, ForgeReviewState, ForgeTimelineEvent, ForgeUser } from '@appsys-sas/devtool-shared'
import { escapeHtml, labelColor } from '../forge.js'

const USER_FIELDS = 'login avatarUrl url ... on User { name }'

export const REACTION_FIELDS = 'reactionGroups { content viewerHasReacted reactors { totalCount } }'

const NOTE_FIELDS = `id author { ${USER_FIELDS} } body bodyHTML createdAt lastEditedAt editor { ${USER_FIELDS} } isMinimized minimizedReason viewerCanMinimize viewerCanUnminimize viewerCanUpdate viewerCanDelete viewerCanReact url authorAssociation ${REACTION_FIELDS}`

/** Why GitHub hid a comment, by the reason it gives in lower case without its separators. */
const HIDE_REASONS: Record<string, ForgeHideReason> = {
  spam: 'spam',
  abuse: 'abuse',
  offtopic: 'offTopic',
  outdated: 'outdated',
  duplicate: 'duplicate',
  resolved: 'resolved',
  lowquality: 'lowQuality'
}

/** What the author of a comment is to the repository, in words, by the association GitHub gives. */
const ROLES: Record<string, string> = {
  OWNER: 'Owner',
  MEMBER: 'Member',
  COLLABORATOR: 'Collaborator',
  CONTRIBUTOR: 'Contributor',
  FIRST_TIME_CONTRIBUTOR: 'First-time contributor',
  FIRST_TIMER: 'First-time contributor'
}

const SHARED_EVENTS = `
  ... on IssueComment { ${NOTE_FIELDS} }
  ... on LabeledEvent { actor { ${USER_FIELDS} } createdAt label { name color } }
  ... on UnlabeledEvent { actor { ${USER_FIELDS} } createdAt label { name color } }
  ... on AssignedEvent { actor { ${USER_FIELDS} } createdAt assignee { ... on User { login } } }
  ... on UnassignedEvent { actor { ${USER_FIELDS} } createdAt assignee { ... on User { login } } }
  ... on MilestonedEvent { actor { ${USER_FIELDS} } createdAt milestoneTitle }
  ... on DemilestonedEvent { actor { ${USER_FIELDS} } createdAt milestoneTitle }
  ... on ClosedEvent { actor { ${USER_FIELDS} } createdAt }
  ... on ReopenedEvent { actor { ${USER_FIELDS} } createdAt }
  ... on RenamedTitleEvent { actor { ${USER_FIELDS} } createdAt previousTitle currentTitle }
  ... on CrossReferencedEvent { actor { ${USER_FIELDS} } createdAt source { ... on Issue { number title url } ... on PullRequest { number title url } } }`

const PULL_REQUEST_EVENTS = `
  ... on PullRequestReview { ${NOTE_FIELDS} state comments(first: 100) { nodes { id } } }
  ... on PullRequestCommit { commit { abbreviatedOid messageHeadline committedDate author { name user { ${USER_FIELDS} } } } }
  ... on MergedEvent { actor { ${USER_FIELDS} } createdAt mergeRefName commit { abbreviatedOid } }
  ... on HeadRefForcePushedEvent { actor { ${USER_FIELDS} } createdAt beforeCommit { abbreviatedOid } afterCommit { abbreviatedOid } }
  ... on HeadRefDeletedEvent { actor { ${USER_FIELDS} } createdAt headRefName }
  ... on BaseRefChangedEvent { actor { ${USER_FIELDS} } createdAt previousRefName currentRefName }
  ... on ReviewRequestedEvent { actor { ${USER_FIELDS} } createdAt requestedReviewer { ... on User { login } ... on Team { name } } }
  ... on ReviewRequestRemovedEvent { actor { ${USER_FIELDS} } createdAt requestedReviewer { ... on User { login } ... on Team { name } } }
  ... on ReviewDismissedEvent { actor { ${USER_FIELDS} } createdAt }
  ... on ReadyForReviewEvent { actor { ${USER_FIELDS} } createdAt }
  ... on ConvertToDraftEvent { actor { ${USER_FIELDS} } createdAt }
  ... on AutoMergeEnabledEvent { actor { ${USER_FIELDS} } createdAt }
  ... on AutoMergeDisabledEvent { actor { ${USER_FIELDS} } createdAt }`

/** The emoji of each reaction of GitHub. */
const REACTIONS: Record<string, string> = {
  THUMBS_UP: String.fromCodePoint(0x1f44d),
  THUMBS_DOWN: String.fromCodePoint(0x1f44e),
  LAUGH: String.fromCodePoint(0x1f604),
  HOORAY: String.fromCodePoint(0x1f389),
  CONFUSED: String.fromCodePoint(0x1f615),
  HEART: String.fromCodePoint(0x2764, 0xfe0f),
  ROCKET: String.fromCodePoint(0x1f680),
  EYES: String.fromCodePoint(0x1f440)
}

const REVIEW_STATES: Record<string, ForgeReviewState> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changesRequested', COMMENTED: 'commented', DISMISSED: 'dismissed' }

/**
 * Writes the query reading one page of the timeline of a pull request or an issue, from its end.
 * @param kind Whether the item is a pull request or an issue.
 * @returns The query, taking `$owner`, `$name`, `$number`, the size `$last` and the cursor `$before`.
 */
export function githubTimelineQuery (kind: ForgeKind): string {
  const type = kind === 'pullRequests' ? 'PullRequest' : 'Issue'
  const events = kind === 'pullRequests' ? SHARED_EVENTS + PULL_REQUEST_EVENTS : SHARED_EVENTS
  return `query ($owner: String!, $name: String!, $number: Int!, $last: Int!, $before: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    item: issueOrPullRequest(number: $number) {
      ... on ${type} { timelineItems(last: $last, before: $before) { totalCount pageInfo { hasPreviousPage startCursor } nodes { __typename ${events} } } }
    }
  }
}`
}

/** A page of a timeline of GitHub, read from its end. */
export interface GithubTimelinePage {
  totalCount: number
  pageInfo: { hasPreviousPage: boolean, startCursor: string | null }
  nodes: GithubTimelineNode[]
}

/** The query reading one page of the discussions about the code of a pull request, taking `$owner`, `$name`, `$number` and the cursor `$after`. */
export const GITHUB_REVIEW_THREADS_QUERY = `query ($owner: String!, $name: String!, $number: Int!, $after: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    item: pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line startLine originalLine originalStartLine diffSide subjectType viewerCanResolve viewerCanUnresolve viewerCanReply
          resolvedBy { ${USER_FIELDS} }
          comments(first: 100) { nodes { ${NOTE_FIELDS} diffHunk state } }
        }
      }
    }
  }
}`

/** A person or a bot of GitHub, as the queries read it. */
interface GithubActor {
  login: string
  avatarUrl: string | null
  url: string | null
  name?: string | null
}

/** A comment of GitHub, as the queries read it. */
export interface GithubNoteNode {
  id: string
  author: GithubActor | null
  body: string
  bodyHTML: string
  createdAt: string
  lastEditedAt: string | null
  editor?: GithubActor | null
  isMinimized?: boolean
  minimizedReason?: string | null
  viewerCanMinimize?: boolean
  viewerCanUnminimize?: boolean
  viewerCanUpdate: boolean
  viewerCanDelete?: boolean
  viewerCanReact: boolean
  url?: string | null
  authorAssociation?: string | null
  /** The state of a comment of a review, `PENDING` while its review waits to be submitted. */
  state?: string
  reactionGroups: { content: string, viewerHasReacted: boolean, reactors: { totalCount: number } }[] | null
}

/** A discussion about the code of a pull request of GitHub. */
export interface GithubReviewThreadNode {
  id: string
  isResolved: boolean
  isOutdated: boolean
  path: string
  line: number | null
  startLine: number | null
  originalLine: number | null
  originalStartLine: number | null
  diffSide: string
  subjectType?: string
  viewerCanResolve: boolean
  viewerCanUnresolve: boolean
  viewerCanReply: boolean
  resolvedBy: GithubActor | null
  comments: { nodes: (GithubNoteNode & { diffHunk: string | null })[] }
}

/** An item of a timeline of GitHub, the fields of its type only. */
export interface GithubTimelineNode extends Partial<GithubNoteNode> {
  __typename: string
  actor?: GithubActor | null
  state?: string
  label?: { name: string, color: string }
  assignee?: { login?: string } | null
  milestoneTitle?: string
  previousTitle?: string
  currentTitle?: string
  source?: { number?: number, title?: string, url?: string } | null
  comments?: { nodes: { id: string }[] }
  commit?: { abbreviatedOid: string, messageHeadline?: string, committedDate?: string, author?: { name: string | null, user: GithubActor | null } | null }
  mergeRefName?: string
  headRefName?: string
  previousRefName?: string
  currentRefName?: string
  beforeCommit?: { abbreviatedOid: string } | null
  afterCommit?: { abbreviatedOid: string } | null
  requestedReviewer?: { login?: string, name?: string } | null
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
 * Reads a comment of GitHub.
 * @param note The comment.
 * @returns The comment.
 */
function noteOf (note: GithubNoteNode): ForgeNote {
  return {
    id: note.id,
    author: note.author ? userOf(note.author) : null,
    html: note.bodyHTML,
    body: note.body,
    createdAt: note.createdAt,
    edited: note.lastEditedAt ? { at: note.lastEditedAt, by: note.editor ? userOf(note.editor) : null, versions: true } : null,
    internal: false,
    reactions: reactionsOf(note.reactionGroups),
    hidden: note.isMinimized ? { reason: HIDE_REASONS[(note.minimizedReason ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? null } : null,
    canHide: note.isMinimized !== true && note.viewerCanMinimize === true,
    canUnhide: note.isMinimized === true && note.viewerCanUnminimize === true,
    canEdit: note.viewerCanUpdate,
    canDelete: note.viewerCanDelete === true,
    canReact: note.viewerCanReact,
    role: ROLES[note.authorAssociation ?? ''] ?? null,
    url: note.url ?? null,
    pending: note.state === 'PENDING',
    suggestions: []
  }
}

/**
 * Reads the reactions given to a comment or an item of GitHub, the reactions nobody gave left out.
 * @param groups The reactions, grouped by kind, as GitHub gives them.
 * @returns The reactions.
 */
export function reactionsOf (groups: GithubNoteNode['reactionGroups']): ForgeReaction[] {
  return (groups ?? []).flatMap((group): ForgeReaction[] => (group.reactors.totalCount && REACTIONS[group.content]
    ? [{ name: group.content, emoji: REACTIONS[group.content], count: group.reactors.totalCount, mine: group.viewerHasReacted }]
    : []))
}

/**
 * Turns a discussion about the code of GitHub into a discussion of the devtool, named by its first comment.
 * @param node The discussion.
 * @returns The identifier of its first comment and the discussion, null for a discussion without comment.
 */
export function githubReviewThread (node: GithubReviewThreadNode): [string, ForgeDiscussion] | null {
  const [first] = node.comments.nodes
  if (!first) {
    return null
  }
  const line = node.line ?? node.originalLine
  const startLine = node.line === null ? node.originalStartLine : node.startLine
  return [
    first.id,
    {
      id: node.id,
      notes: node.comments.nodes.map(noteOf),
      resolvable: true,
      resolved: node.isResolved,
      resolvedBy: node.resolvedBy ? userOf(node.resolvedBy) : null,
      canReply: node.viewerCanReply,
      canResolve: node.isResolved ? node.viewerCanUnresolve : node.viewerCanResolve,
      position: { path: node.path, file: node.subjectType === 'FILE', line, startLine: startLine !== line ? startLine : null, side: node.diffSide === 'LEFT' ? 'old' : 'new', outdated: node.isOutdated, diffHunk: first.diffHunk }
    }
  ]
}

/**
 * Turns an item of a timeline of GitHub into an event of the devtool.
 * @param node The item.
 * @param threads The discussions about the code, by the identifier of their first comment.
 * @returns The event, null for a type the devtool does not show or a review without content, such as
 * one only answering a discussion, shown in that discussion.
 */
export function githubTimelineEvent (node: GithubTimelineNode, threads: ReadonlyMap<string, ForgeDiscussion>): ForgeTimelineEvent | null {
  const actorNode = node.actor ?? node.author ?? null
  const actor = actorNode ? userOf(actorNode) : null
  const createdAt = node.createdAt ?? ''
  const event = (kind: ForgeEventKind, text: string): ForgeTimelineEvent => ({ type: 'event', actor, createdAt, kind, html: escapeHtml(text), label: null })
  const reviewer = node.requestedReviewer?.login ?? node.requestedReviewer?.name ?? 'someone'

  switch (node.__typename) {
    case 'IssueComment': {
      const note = noteOf(node as GithubNoteNode)
      return { type: 'discussion', actor, createdAt, discussion: { id: note.id, notes: [note], resolvable: false, resolved: false, resolvedBy: null, canReply: false, canResolve: false, position: null } }
    }
    case 'PullRequestReview': {
      const state = REVIEW_STATES[node.state ?? '']
      const discussions = (node.comments?.nodes ?? []).flatMap(comment => threads.get(comment.id) ?? [])
      const note = node.body ? noteOf(node as GithubNoteNode) : null
      return state && (state !== 'commented' || note || discussions.length) ? { type: 'review', actor, createdAt, state, note, discussions } : null
    }
    case 'PullRequestCommit': {
      const author = node.commit?.author?.user
      return node.commit
        ? { type: 'commit', actor: author ? userOf(author) : (node.commit.author?.name ? { username: node.commit.author.name, name: node.commit.author.name, avatarUrl: null, url: null } : null), createdAt: node.commit.committedDate ?? '', sha: node.commit.abbreviatedOid, message: node.commit.messageHeadline ?? '' }
        : null
    }
    case 'LabeledEvent':
    case 'UnlabeledEvent':
      return node.label
        ? { type: 'event', actor, createdAt, kind: 'label', html: node.__typename === 'LabeledEvent' ? 'added the label' : 'removed the label', label: { name: node.label.name, color: labelColor(node.label.color) } }
        : null
    case 'AssignedEvent':
      return event('assign', `assigned ${node.assignee?.login ?? 'someone'}`)
    case 'UnassignedEvent':
      return event('assign', `unassigned ${node.assignee?.login ?? 'someone'}`)
    case 'MilestonedEvent':
      return event('milestone', `added this to the ${node.milestoneTitle ?? ''} milestone`)
    case 'DemilestonedEvent':
      return event('milestone', `removed this from the ${node.milestoneTitle ?? ''} milestone`)
    case 'ReviewRequestedEvent':
      return event('reviewRequest', `requested a review from ${reviewer}`)
    case 'ReviewRequestRemovedEvent':
      return event('reviewRequest', `removed the review request for ${reviewer}`)
    case 'ReviewDismissedEvent':
      return event('reviewRequest', 'dismissed a review')
    case 'MergedEvent':
      return event('merge', `merged commit ${node.commit?.abbreviatedOid ?? ''} into ${node.mergeRefName ?? ''}`)
    case 'ClosedEvent':
      return event('close', 'closed this')
    case 'ReopenedEvent':
      return event('reopen', 'reopened this')
    case 'HeadRefForcePushedEvent':
      return event('push', `force-pushed from ${node.beforeCommit?.abbreviatedOid ?? '?'} to ${node.afterCommit?.abbreviatedOid ?? '?'}`)
    case 'HeadRefDeletedEvent':
      return event('push', `deleted the ${node.headRefName ?? ''} branch`)
    case 'BaseRefChangedEvent':
      return event('push', `changed the base branch from ${node.previousRefName ?? '?'} to ${node.currentRefName ?? '?'}`)
    case 'RenamedTitleEvent':
      return event('rename', `changed the title from "${node.previousTitle ?? ''}" to "${node.currentTitle ?? ''}"`)
    case 'CrossReferencedEvent':
      return event('reference', `mentioned this in #${node.source?.number ?? '?'} ${node.source?.title ?? ''}`.trim())
    case 'ReadyForReviewEvent':
      return event('draft', 'marked this as ready for review')
    case 'ConvertToDraftEvent':
      return event('draft', 'marked this as a draft')
    case 'AutoMergeEnabledEvent':
      return event('merge', 'enabled auto-merge')
    case 'AutoMergeDisabledEvent':
      return event('merge', 'disabled auto-merge')
    default:
      return null
  }
}

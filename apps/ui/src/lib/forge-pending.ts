import type { ForgeDiscussion, ForgeNote, ForgePendingComment } from '@appsys-sas/devtool-shared'

/**
 * Shows a comment waiting in the review of the person as a note.
 * @param comment The comment.
 * @returns The note, marked as pending.
 */
export function pendingNote (comment: ForgePendingComment): ForgeNote {
  return {
    id: comment.id,
    author: comment.author,
    html: '',
    body: comment.body,
    createdAt: '',
    edited: null,
    internal: false,
    reactions: [],
    hidden: null,
    canHide: false,
    canUnhide: false,
    canEdit: true,
    canDelete: true,
    canReact: false,
    role: null,
    url: null,
    pending: true,
    suggestions: []
  }
}

/**
 * Shows a comment waiting in the review of the person that starts a discussion as that discussion.
 * @param comment The comment.
 * @returns The discussion, about its file when it has one, which takes no reply until the review is submitted.
 */
export function pendingDiscussion (comment: ForgePendingComment): ForgeDiscussion {
  return {
    id: `pending:${comment.id}`,
    notes: [pendingNote(comment)],
    resolvable: false,
    resolved: false,
    resolvedBy: null,
    canReply: false,
    canResolve: false,
    position: comment.path === null
      ? null
      : { path: comment.path, file: comment.file, line: comment.line, startLine: null, side: comment.side ?? 'new', outdated: false, diffHunk: null }
  }
}

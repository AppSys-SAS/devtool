import { describe, expect, it } from 'vitest'
import type { ForgePendingComment } from '@appsys-sas/devtool-shared'
import { pendingDiscussion, pendingNote } from '@/lib/forge-pending'

const AUTHOR = { username: 'ada', name: 'Ada', avatarUrl: null, url: null }

/**
 * Builds a comment waiting in the review of the person.
 * @param fields What differs from a comment on line 4 of a file.
 * @returns The comment.
 */
function comment (fields: Partial<ForgePendingComment> = {}): ForgePendingComment {
  return { id: '5', author: AUTHOR, body: 'Later', path: 'src/a.ts', file: false, line: 4, side: null, reply: false, discussionId: null, ...fields }
}

describe('a comment waiting in the review of the person', () => {
  it('shows as a pending note the person may change but not react to', () => {
    expect(pendingNote(comment())).toMatchObject({ id: '5', author: AUTHOR, body: 'Later', html: '', pending: true, canEdit: true, canReact: false, url: null })
  })

  it('starts a discussion on its line of the new code, on its whole file, or about the item', () => {
    expect(pendingDiscussion(comment())).toMatchObject({
      id: 'pending:5',
      canReply: false,
      canResolve: false,
      position: { path: 'src/a.ts', file: false, line: 4, side: 'new', outdated: false }
    })
    expect(pendingDiscussion(comment({ file: true, line: null, side: 'old' })).position).toMatchObject({ file: true, line: null, side: 'old' })
    expect(pendingDiscussion(comment({ path: null, line: null })).position).toBeNull()
  })
})

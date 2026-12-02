import type { ForgeReviewThread, ForgeTimelineEvent } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gitlab } from '../../src/gitlab.js'
import type { ForgeRepository } from '../../src/repository.js'

const REPOSITORY: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const PROJECT = 'https://gitlab.example.dev/api/v4/projects/team%2Fapi'
const MERGE_REQUEST = `${PROJECT}/merge_requests/7`
const DISCUSSIONS = `${MERGE_REQUEST}/discussions?per_page=100&page=1`
const VERSIONS = `${MERGE_REQUEST}/versions?per_page=100`
const NO_BREAK_SPACE = String.fromCodePoint(0xa0)

const APP_DIFF = [
  '@@ -1,4 +1,5 @@',
  ' import a',
  '-const x = 1',
  '+const x = 2',
  '+const y = 3',
  ' export a',
  '@@ -20,3 +21,3 @@',
  ' line20',
  '-old21',
  '+new22',
  ' line22',
  ''
].join('\n')

/** The versions of the merge request, as GitLab lists them, the last pushed first. */
const VERSION_LIST = [
  { id: 13, head_commit_sha: 'head3', base_commit_sha: 'base', start_commit_sha: 'base', created_at: '2026-12-01T12:00:00.000+01:00', merge_request_id: 70, state: 'collected', real_size: '3' },
  { id: 12, head_commit_sha: 'head2', base_commit_sha: 'base', start_commit_sha: 'base', created_at: '2026-12-01T11:00:00.000+01:00', merge_request_id: 70, state: 'collected', real_size: '3' },
  { id: 11, head_commit_sha: 'head1', base_commit_sha: 'base', start_commit_sha: 'base', created_at: '2026-12-01T10:00:00.000+01:00', merge_request_id: 70, state: 'collected', real_size: '4' }
]

/**
 * Builds a file of the changes of a version, as GitLab gives it.
 * @param oldPath Its path before the changes.
 * @param newPath Its path after them.
 * @param diff Its unified diff, empty when too large.
 * @param flags What else GitLab tells about it.
 * @returns The file.
 */
function file (oldPath: string, newPath: string, diff: string, flags: Record<string, boolean> = {}): Record<string, unknown> {
  return { diff, old_path: oldPath, new_path: newPath, a_mode: '100644', b_mode: '100644', new_file: false, renamed_file: false, deleted_file: false, generated_file: false, too_large: false, collapsed: false, ...flags }
}

const VERSION_11 = {
  ...VERSION_LIST[2],
  commits: [],
  diffs: [
    file('src/app.ts', 'src/app.ts', APP_DIFF),
    file('src/new.ts', 'src/new.ts', '@@ -0,0 +1,3 @@\n+one\n+two\n+three\n', { new_file: true }),
    file('src/old-name.ts', 'src/new-name.ts', '@@ -3,2 +3,2 @@\n keep\n-before\n+after\n', { renamed_file: true }),
    file('src/gone.ts', 'src/gone.ts', '@@ -1,2 +0,0 @@\n-first\n-second\n', { deleted_file: true }),
    file('data/big.json', 'data/big.json', '', { too_large: true })
  ]
}

/**
 * Builds a note of GitLab.
 * @param body Its text.
 * @param fields What else it holds.
 * @returns The note.
 */
function note (body: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 1, type: null, body, author: { id: 1, username: 'ada', name: 'Ada' }, created_at: '2026-12-01T10:00:00.000+01:00', system: false, resolvable: false, ...fields }
}

/**
 * Builds a discussion about a line of the code.
 * @param position Where its first note points.
 * @param resolved Whether it is resolved.
 * @returns The discussion.
 */
function diffDiscussion (position: Record<string, unknown>, resolved = false): Record<string, unknown> {
  const full = { base_sha: 'base', start_sha: 'base', head_sha: 'head1', old_line: null, new_line: null, position_type: 'text', line_range: null, ...position }
  return { id: 'd', individual_note: false, resolvable: true, resolved, notes: [note('Why?', { type: 'DiffNote', position: full, resolvable: true, resolved }), note('Because.', { type: 'DiffNote', position: full, resolvable: true, resolved })] }
}

const CODE_DISCUSSIONS = [
  diffDiscussion({ old_path: 'src/app.ts', new_path: 'src/app.ts', new_line: 3 }),
  diffDiscussion({ old_path: 'src/app.ts', new_path: 'src/app.ts', old_line: 21 }),
  diffDiscussion({ old_path: 'src/new.ts', new_path: 'src/new.ts', new_line: 2 }, true),
  diffDiscussion({ old_path: 'src/old-name.ts', new_path: 'src/new-name.ts', old_line: 3, new_line: 3 }),
  diffDiscussion({ old_path: 'src/gone.ts', new_path: 'src/gone.ts', old_line: 2 }),
  diffDiscussion({ old_path: 'src/app.ts', new_path: 'src/app.ts', new_line: 100 }),
  diffDiscussion({ old_path: 'data/big.json', new_path: 'data/big.json', new_line: 1 }),
  diffDiscussion({ old_path: 'src/app.ts', new_path: 'src/app.ts', new_line: 3, head_sha: 'head2' }),
  diffDiscussion({ old_path: 'src/app.ts', new_path: 'src/app.ts', new_line: 3, head_sha: 'unknown' })
]

const OTHER_DISCUSSIONS = [
  { id: 's', individual_note: true, notes: [note('added 2 commits', { system: true })] },
  { id: 'r', individual_note: false, resolvable: true, resolved: true, notes: [note('Is the README up to date?', { type: 'DiscussionNote', resolvable: true, resolved: true }), note('It is now.', { type: 'DiscussionNote', author: { id: 2, username: 'grace' }, resolvable: true, resolved: true })] },
  { id: 'u', individual_note: false, resolvable: true, resolved: false, notes: [note('Can we ship it?', { type: 'DiscussionNote', resolvable: true, resolved: false })] },
  { id: 'c', individual_note: true, notes: [note('Looks good.')] }
]

/**
 * Answers the requests of the forge from fixed answers, a number answering that HTTP error.
 * @param answers The answer of each address.
 * @returns The addresses requested, in order.
 */
function answerRequests (answers: Record<string, unknown>): string[] {
  const requested: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requested.push(url)
    const answer = answers[url]
    if (answer === undefined || typeof answer === 'number') {
      return new Response(JSON.stringify({ message: 'failed' }), { status: typeof answer === 'number' ? answer : 404 })
    }
    return new Response(JSON.stringify(answer), { status: 200 })
  }))
  return requested
}

/**
 * Gives the excerpt of the code each discussion about the code holds.
 * @param events The events of a timeline.
 * @returns The excerpts, in order.
 */
function excerpts (events: ForgeTimelineEvent[]): (string | null)[] {
  return events.flatMap(event => (event.type === 'review' ? event.threads.map((thread: ForgeReviewThread) => thread.diffHunk) : []))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the timeline of a GitLab merge request', () => {
  it('gives each discussion about the code the lines of its hunk up to the line commented, reading each version once', async () => {
    const requested = answerRequests({ [DISCUSSIONS]: CODE_DISCUSSIONS, [VERSIONS]: VERSION_LIST, [`${MERGE_REQUEST}/versions/11`]: VERSION_11, [`${MERGE_REQUEST}/versions/12`]: 500 })

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(excerpts(events)).toEqual([
      '@@ -1,4 +1,5 @@\n import a\n-const x = 1\n+const x = 2\n+const y = 3',
      '@@ -20,3 +21,3 @@\n line20\n-old21',
      '@@ -0,0 +1,3 @@\n+one\n+two',
      '@@ -3,2 +3,2 @@\n keep',
      '@@ -1,2 +0,0 @@\n-first\n-second',
      null,
      null,
      null,
      null
    ])
    expect(events[2]).toMatchObject({ type: 'review', threads: [{ path: 'src/new.ts', line: 2, resolved: true, comments: [{ body: 'Why?' }, { body: 'Because.' }] }] })
    expect(events[3]).toMatchObject({ threads: [{ path: 'src/new-name.ts', line: 3 }] })
    expect(events[4]).toMatchObject({ threads: [{ path: 'src/gone.ts', line: 2 }] })
    expect(requested).toEqual([DISCUSSIONS, VERSIONS, `${MERGE_REQUEST}/versions/11`, `${MERGE_REQUEST}/versions/12`])
  })

  it('keeps the timeline when the versions cannot be read, the discussions without excerpt', async () => {
    const requested = answerRequests({ [DISCUSSIONS]: CODE_DISCUSSIONS.slice(0, 2), [VERSIONS]: 503 })

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events).toHaveLength(2)
    expect(excerpts(events)).toEqual([null, null])
    expect(requested).toEqual([DISCUSSIONS, VERSIONS])
  })

  it('reads no change for a discussion about a whole file or an image, which points to no line', async () => {
    const requested = answerRequests({ [DISCUSSIONS]: [diffDiscussion({ old_path: 'logo.png', new_path: 'logo.png', position_type: 'image' })] })

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events).toMatchObject([{ type: 'review', threads: [{ path: 'logo.png', line: null, diffHunk: null }] }])
    expect(requested).toEqual([DISCUSSIONS])
  })

  it('keeps the timeline when the forge answers changes it does not understand', async () => {
    const discussions = [CODE_DISCUSSIONS[0], CODE_DISCUSSIONS[7]]
    const first = answerRequests({ [DISCUSSIONS]: discussions, [VERSIONS]: { message: 'moved' } })
    expect(excerpts((await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })).events)).toEqual([null, null])
    expect(first).toEqual([DISCUSSIONS, VERSIONS])

    const second = answerRequests({ [DISCUSSIONS]: discussions, [VERSIONS]: VERSION_LIST, [`${MERGE_REQUEST}/versions/11`]: { ...VERSION_11, diffs: null }, [`${MERGE_REQUEST}/versions/12`]: { diffs: [null, { old_path: 'src/app.ts', new_path: 'src/app.ts', diff: null }] } })
    expect(excerpts((await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })).events)).toEqual([null, null])
    expect(second).toEqual([DISCUSSIONS, VERSIONS, `${MERGE_REQUEST}/versions/11`, `${MERGE_REQUEST}/versions/12`])
  })

  it('reads the changes of the discussions of the part read only', async () => {
    const requested = answerRequests({ [DISCUSSIONS]: [...CODE_DISCUSSIONS, ...OTHER_DISCUSSIONS], [VERSIONS]: VERSION_LIST, [`${MERGE_REQUEST}/versions/11`]: VERSION_11 })

    const last = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 4 })
    expect(last.events.map(event => event.type)).toEqual(['event', 'thread', 'thread', 'comment'])
    expect(requested).toEqual([DISCUSSIONS])

    const before = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { before: '1' })
    expect(excerpts(before.events)).toEqual(['@@ -1,4 +1,5 @@\n import a\n-const x = 1\n+const x = 2\n+const y = 3'])
    expect(requested).toEqual([DISCUSSIONS, DISCUSSIONS, VERSIONS, `${MERGE_REQUEST}/versions/11`])
  })

  it('gives the text of a system note, its tags removed and its character references replaced', async () => {
    const body = '<p>changed title from <code class="idiff">l&#39;envoi &amp; &lt;b&gt; &#x41;&QUOT; &amp;lt; &unknown; &#0; &#x110000; &#99999999999999999999;</code></p>'
    answerRequests({ [DISCUSSIONS]: [{ id: 't', individual_note: true, notes: [note(body, { system: true })] }] })

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events).toMatchObject([{ type: 'event', kind: 'rename', text: 'changed title from l\'envoi & <b> A" &lt; &unknown; &#0; &#x110000; &#99999999999999999999;' }])
  })

  it('groups the notes of a thread that is not about the code, its replies and whether it is resolved', async () => {
    const noteResolved = { id: 'n', individual_note: false, notes: [note('Done?', { type: 'DiscussionNote', resolvable: true, resolved: true })] }
    answerRequests({ [`${PROJECT}/issues/7/discussions?per_page=100&page=1`]: [...OTHER_DISCUSSIONS, noteResolved] })

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'issues', 7, { last: 30 })

    expect(events).toEqual([
      { type: 'event', author: 'ada', createdAt: '2026-12-01T10:00:00.000+01:00', kind: 'push', text: 'added 2 commits', label: null },
      {
        type: 'thread',
        author: 'ada',
        createdAt: '2026-12-01T10:00:00.000+01:00',
        resolved: true,
        comments: [
          { author: 'ada', body: 'Is the README up to date?', createdAt: '2026-12-01T10:00:00.000+01:00' },
          { author: 'grace', body: 'It is now.', createdAt: '2026-12-01T10:00:00.000+01:00' }
        ]
      },
      { type: 'thread', author: 'ada', createdAt: '2026-12-01T10:00:00.000+01:00', resolved: false, comments: [{ author: 'ada', body: 'Can we ship it?', createdAt: '2026-12-01T10:00:00.000+01:00' }] },
      { type: 'comment', author: 'ada', createdAt: '2026-12-01T10:00:00.000+01:00', body: 'Looks good.' },
      { type: 'thread', author: 'ada', createdAt: '2026-12-01T10:00:00.000+01:00', resolved: true, comments: [{ author: 'ada', body: 'Done?', createdAt: '2026-12-01T10:00:00.000+01:00' }] }
    ])
  })
})

describe('the merge requests and issues of a GitLab project', () => {
  /**
   * Builds a merge request as GitLab lists it.
   * @param iid Its number.
   * @param updatedAt Its last change.
   * @param fields What else it holds.
   * @returns The merge request.
   */
  function mergeRequest (iid: number, updatedAt: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      iid,
      title: `!${iid}`,
      web_url: `https://gitlab.example.dev/team/api/-/merge_requests/${iid}`,
      description: null,
      updated_at: updatedAt,
      author: { username: 'ada' },
      labels: [],
      assignees: [],
      reviewers: [],
      draft: false,
      source_branch: 'feature',
      target_branch: 'main',
      detailed_merge_status: 'mergeable',
      ...fields
    }
  }

  const QUERY = 'per_page=50&order_by=updated_at&sort=desc&with_labels_details=true'

  it('reads each state asked for, the last changed first, each merge request once, with its state, assignees and the reviews still awaited', async () => {
    const reviewer = { reviewers: [{ username: 'grace' }] }
    const requested = answerRequests({
      [`https://gitlab.example.dev/api/v4/user`]: { username: 'grace' },
      [`${PROJECT}/merge_requests?state=opened&${QUERY}`]: [mergeRequest(3, '2026-12-01T12:00:00.000+01:00', { assignees: [{ username: 'grace' }], ...reviewer }), mergeRequest(1, '2026-12-01T09:00:00.000+01:00')],
      [`${PROJECT}/merge_requests?state=merged&${QUERY}`]: [mergeRequest(2, '2026-12-01T10:30:00.000+01:00', reviewer), mergeRequest(1, '2026-12-01T10:00:00.000+01:00')]
    })

    const { viewer, items } = await gitlab.pullRequests(REPOSITORY, 'token', ['open', 'merged'])

    expect(viewer).toBe('grace')
    expect(items.map(item => [item.number, item.state, item.assignees, item.assigned, item.reviewRequested])).toEqual([
      [3, 'open', ['grace'], true, true],
      [2, 'merged', [], false, false],
      [1, 'merged', [], false, false]
    ])
    expect([...requested].sort()).toEqual([`${PROJECT}/merge_requests?state=merged&${QUERY}`, `${PROJECT}/merge_requests?state=opened&${QUERY}`, `https://gitlab.example.dev/api/v4/user`])
  })

  it('removes from the title of a draft the marks GitLab recognizes, keeping the title of any other merge request', async () => {
    answerRequests({
      [`${PROJECT}/merge_requests?state=opened&${QUERY}`]: [
        mergeRequest(5, '2026-12-01T12:00:00.000+01:00', { draft: true, title: 'Draft: fix(app): invitations' }),
        mergeRequest(4, '2026-12-01T11:00:00.000+01:00', { draft: true, title: '[Draft](draft)DRAFT:  feat: drafts' }),
        mergeRequest(3, '2026-12-01T10:00:00.000+01:00', { draft: true, title: 'Draft: [Draft] chore: tidy' }),
        mergeRequest(6, '2026-12-01T09:30:00.000+01:00', { draft: true, title: `(Draft)${NO_BREAK_SPACE}docs: guide` }),
        mergeRequest(2, '2026-12-01T09:00:00.000+01:00', { draft: false, title: 'Draft: notes about drafts' })
      ]
    })

    const { items } = await gitlab.pullRequests(REPOSITORY, null, ['open'])

    expect(items.map(item => [item.title, item.draft])).toEqual([
      ['fix(app): invitations', true],
      ['(draft)DRAFT:  feat: drafts', true],
      ['[Draft] chore: tidy', true],
      [`${NO_BREAK_SPACE}docs: guide`, true],
      ['Draft: notes about drafts', false]
    ])
  })

  it('reads the open issues alone in one request without token', async () => {
    const requested = answerRequests({ [`${PROJECT}/issues?state=opened&${QUERY}`]: [{ ...mergeRequest(4, '2026-12-01T12:00:00.000+01:00'), user_notes_count: 2 }] })

    const { viewer, items } = await gitlab.issues(REPOSITORY, null, ['open'])

    expect(viewer).toBeNull()
    expect(items).toMatchObject([{ number: 4, state: 'open', comments: 2, assigned: false }])
    expect(requested).toEqual([`${PROJECT}/issues?state=opened&${QUERY}`])
  })
})

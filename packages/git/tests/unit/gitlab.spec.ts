import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgeIssueInput } from '@appsys-sas/devtool-shared'
import { gitlab } from '../../src/forge/gitlab/gitlab.js'
import { readGitlabDetail } from '../../src/forge/gitlab/items.js'
import type { ForgeRepository } from '../../src/repository.js'

const REPOSITORY: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const NO_BREAK_SPACE = String.fromCodePoint(0xa0)

/**
 * Answers every GraphQL query sent to GitLab with one answer, and the REST list of the discussions with the discussions
 * given, keeping the variables of the queries sent.
 * @param data The data of the answer.
 * @param discussions The discussions the REST API lists, none by default.
 * @param changes The changes the REST API lists apart from the notes, by the name of their list, none by default.
 * @returns The variables of the queries sent, in order.
 */
function answerTimeline (data: unknown, discussions: unknown[] = [], changes: Record<string, unknown[]> = {}): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const first = new URL(url).searchParams.get('page') === '1'
    if (url.includes('/discussions?')) {
      return Response.json(first ? discussions : [])
    }
    const list = /\/resource_(\w+)_events\?/.exec(url)?.[1]
    if (list) {
      return Response.json(first ? changes[list] ?? [] : [])
    }
    sent.push((JSON.parse(init.body as string) as { variables: Record<string, unknown> }).variables)
    return new Response(JSON.stringify({ data }), { status: 200 })
  }))
  return sent
}

/**
 * Builds a note as the GraphQL API of GitLab gives it.
 * @param id Its identifier.
 * @param fields What else it holds.
 * @returns The note.
 */
function gitlabNote (id: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    body: 'Why?',
    bodyHtml: '<p>Why?</p>',
    system: false,
    systemNoteIconName: null,
    internal: false,
    createdAt: '2026-12-01T10:00:00Z',
    lastEditedAt: null,
    author: { username: 'ada', name: 'Ada', avatarUrl: '/uploads/ada.png', webUrl: 'https://gitlab.example.dev/ada' },
    awardEmoji: { nodes: [] },
    userPermissions: { adminNote: false, awardEmoji: false },
    position: null,
    ...fields
  }
}

/**
 * Builds the answer of GitLab to a page of the discussions of a merge request.
 * @param discussions The discussions.
 * @param before Where the discussions before them start, null when there is none.
 * @returns The answer.
 */
function timelineAnswer (discussions: unknown[], before: string | null = null): unknown {
  return {
    currentUser: { username: 'grace' },
    project: { item: { diffHeadSha: 'head2', userPermissions: { createNote: true }, discussions: { pageInfo: { hasPreviousPage: before !== null, startCursor: before }, nodes: discussions } } }
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the timeline of a GitLab merge request', () => {
  it('turns each system note into the change it tells, by its icon and its text', async () => {
    const system = (id: string, icon: string, body: string): unknown => ({ id, resolvable: false, resolved: false, resolvedBy: null, userPermissions: { resolveNote: false }, truncatedDiffLines: [], notes: { nodes: [gitlabNote(id, { system: true, systemNoteIconName: icon, body, bodyHtml: `<p>${body}</p>` })] } })
    answerTimeline(timelineAnswer([
      system('a', 'user', 'requested review from @grace'),
      system('b', 'user', 'assigned to @ada'),
      system('c', 'pencil', 'marked this merge request as **draft**'),
      system('d', 'pencil', 'changed title from **a** to **b**'),
      system('e', 'pencil', 'changed the description'),
      system('f', 'commit', 'added 2 commits'),
      system('g', 'comment-dots', 'mentioned in issue #3'),
      system('h', 'check', 'approved this merge request'),
      system('i', 'unknown', 'did something')
    ]))

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events.map(event => (event.type === 'event' ? event.kind : event.type))).toEqual(['reviewRequest', 'assign', 'draft', 'rename', 'description', 'push', 'reference', 'approve', 'other'])
    expect(events[5]).toMatchObject({ actor: { username: 'ada', avatarUrl: 'https://gitlab.example.dev/uploads/ada.png' }, html: '<p>added 2 commits</p>', label: null })
  })

  it('reads a discussion about the code with its excerpt, whether it is outdated, and what the person may do', async () => {
    const position = { filePath: 'src/app.ts', newPath: 'src/app.ts', oldPath: 'src/app.ts', newLine: 3, oldLine: null, diffRefs: { headSha: 'head1' } }
    answerTimeline(timelineAnswer([{
      id: 'gid://gitlab/Discussion/1',
      resolvable: true,
      resolved: true,
      resolvedBy: { username: 'grace', name: 'Grace', avatarUrl: null, webUrl: null },
      userPermissions: { resolveNote: true },
      truncatedDiffLines: [{ text: '@@ -1,2 +1,3 @@' }, { text: ' import a' }, { text: '+const y = 3' }],
      notes: {
        nodes: [
          gitlabNote('n1', { position, userPermissions: { adminNote: true, awardEmoji: true }, awardEmoji: { nodes: [{ name: 'thumbsup', emoji: 'x', user: { username: 'grace' } }, { name: 'thumbsup', emoji: 'x', user: { username: 'bob' } }] } }),
          gitlabNote('n2', { internal: true, lastEditedAt: '2026-12-02T10:00:00Z', lastEditedBy: { username: 'ada', name: 'Ada', avatarUrl: null, webUrl: null }, position })
        ]
      }
    }]))

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events).toMatchObject([{
      type: 'discussion',
      discussion: {
        id: 'gid://gitlab/Discussion/1',
        resolvable: true,
        resolved: true,
        resolvedBy: { username: 'grace' },
        canReply: true,
        canResolve: true,
        position: { path: 'src/app.ts', line: 3, startLine: null, side: 'new', outdated: true, diffHunk: '@@ -1,2 +1,3 @@\n import a\n+const y = 3' },
        notes: [
          { id: 'n1', canEdit: true, canDelete: true, canReact: true, internal: false, edited: null, hidden: null, canHide: false, canUnhide: false, reactions: [{ name: 'thumbsup', count: 2, mine: true }] },
          { id: 'n2', canEdit: false, canDelete: false, canReact: false, internal: true, edited: { at: '2026-12-02T10:00:00Z', by: { username: 'ada', name: 'Ada' }, versions: false }, reactions: [] }
        ]
      }
    }])
  })

  it('reads the first line of a discussion about several lines from the REST API, which alone tells it', async () => {
    const thread = (id: string, newLine: number | null, oldLine: number | null): unknown => ({
      id: `gid://gitlab/Discussion/${id}`,
      resolvable: true,
      resolved: false,
      resolvedBy: null,
      userPermissions: { resolveNote: true },
      notes: { nodes: [gitlabNote(`n${id}`, { position: { filePath: 'src/app.ts', newPath: 'src/app.ts', oldPath: 'src/app.ts', newLine, oldLine, diffRefs: null } })] }
    })
    const range = (start: [number | null, number | null], end: [number | null, number | null]): unknown => ({
      start: { old_line: start[0], new_line: start[1] },
      end: { old_line: end[0], new_line: end[1] }
    })
    answerTimeline(timelineAnswer([thread('a', 3, null), thread('b', null, 9), thread('c', 5, null), thread('d', 6, null)]), [
      { id: 'a', notes: [{ id: 41, position: { new_line: 3, line_range: range([null, 1], [null, 3]) }, suggestions: [{ id: 5, from_content: 'const a = 1\n', to_content: 'const a = 2\n', applied: false, appliable: true }] }] },
      { id: 'b', notes: [{ position: { new_line: null, line_range: range([7, null], [9, null]) } }] },
      { id: 'c', notes: [{ position: { new_line: 5, line_range: range([null, 5], [null, 5]) } }] },
      { id: 'd', notes: [{ position: { new_line: 6, line_range: null } }] }
    ])

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events.map(event => (event.type === 'discussion' ? [event.discussion.position?.startLine, event.discussion.position?.line, event.discussion.position?.side] : null))).toEqual([
      [1, 3, 'new'],
      [7, 9, 'old'],
      [null, 5, 'new'],
      [null, 6, 'new']
    ])
  })

  it('tells a discussion about a whole file from one about lines', async () => {
    const thread = (id: string, position: Record<string, unknown>): unknown => ({ id, resolvable: true, resolved: false, resolvedBy: null, userPermissions: { resolveNote: true }, notes: { nodes: [gitlabNote(`n${id}`, { position: { filePath: 'src/a.ts', newPath: 'src/a.ts', oldPath: 'src/a.ts', newLine: null, oldLine: null, diffRefs: null, ...position } })] } })
    answerTimeline(timelineAnswer([thread('f', { positionType: 'file' }), thread('l', { positionType: 'text', newLine: 4 })]))

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events.map(event => (event.type === 'discussion' ? [event.discussion.position?.file, event.discussion.position?.line] : null))).toEqual([[true, null], [false, 4]])
  })

  it('gives each note the code suggestions only the REST API of GitLab tells', async () => {
    const note = (id: string): unknown => ({ id: `gid://gitlab/Discussion/${id}`, resolvable: true, resolved: false, resolvedBy: null, userPermissions: { resolveNote: true }, notes: { nodes: [gitlabNote(`gid://gitlab/Note/${id}`)] } })
    answerTimeline(timelineAnswer([note('41'), note('42')]), [
      { id: 'd41', notes: [{ id: 41, position: null, suggestions: [{ id: 5, from_content: 'a\n', to_content: 'b\n', applied: false, appliable: true }, { id: 6, from_content: 'c\n', to_content: '', applied: true, appliable: false }] }] },
      { id: 'd42', notes: [{ id: 42, position: null }] }
    ])

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events.map(event => (event.type === 'discussion' ? event.discussion.notes[0].suggestions : null))).toEqual([
      [{ id: '5', from: 'a\n', to: 'b\n', applied: false, appliable: true }, { id: '6', from: 'c\n', to: '', applied: true, appliable: false }],
      []
    ])
  })

  it('heads the lines of a discussion about the code with the numbers of their first lines when GitLab gives no header', async () => {
    const lines = [{ text: ' import a', oldLine: 10, newLine: 12 }, { text: '-const x = 1', oldLine: 11, newLine: null }, { text: '+const x = 2', oldLine: null, newLine: 13 }]
    const added = [{ text: '+one', oldLine: null, newLine: 1 }, { text: '+two', oldLine: null, newLine: 2 }]
    const discussion = (id: string, diffLines: unknown[]): unknown => ({ id, resolvable: true, resolved: false, resolvedBy: null, userPermissions: { resolveNote: false }, truncatedDiffLines: diffLines, notes: { nodes: [gitlabNote(id, { position: { filePath: 'a.ts', newPath: 'a.ts', oldPath: 'a.ts', newLine: 13, oldLine: null, diffRefs: null } })] } })
    answerTimeline(timelineAnswer([discussion('a', lines), discussion('b', added)]))

    const { events } = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })

    expect(events.map(event => (event.type === 'discussion' ? event.discussion.position?.diffHunk : null))).toEqual(['@@ -10 +12 @@\n import a\n-const x = 1\n+const x = 2', '@@ -0 +1 @@\n+one\n+two'])
  })

  it('reads the part before a place, telling where the part before it starts', async () => {
    const sent = answerTimeline(timelineAnswer([{ id: 'd', resolvable: false, resolved: false, resolvedBy: null, userPermissions: { resolveNote: false }, notes: { nodes: [gitlabNote('n')] } }], 'cursor-0'))

    const part = await gitlab.timeline(REPOSITORY, null, 'issues', 7, { before: 'cursor-1' })

    expect(part).toMatchObject({ remaining: 1, events: [{ type: 'discussion', discussion: { position: null, canResolve: false } }] })
    expect(JSON.parse(part.before ?? '')).toEqual({ cursor: 'cursor-0', until: Date.parse('2026-12-01T10:00:00Z') })
    expect(sent).toEqual([{ path: 'team/api', iid: '7', last: 100, before: 'cursor-1' }])
  })

  it('puts the changes of labels, milestone and state GitLab lists apart into the part of the timeline of their time', async () => {
    const discussion = (id: string, createdAt: string): unknown => ({ id: `gid://gitlab/Discussion/${id}`, resolvable: false, resolved: false, resolvedBy: null, userPermissions: { resolveNote: false }, notes: { nodes: [gitlabNote(id, { createdAt })] } })
    const ada = { username: 'ada', name: 'Ada', avatar_url: '/uploads/ada.png', web_url: null }
    const changes = {
      label: [
        { created_at: '2026-12-06T10:00:00+01:00', user: ada, action: 'add', label: { name: 'bug', color: '#DC143C' } },
        { created_at: '2026-12-02T10:00:00Z', user: ada, action: 'remove', label: { name: 'wip', color: '#00FF00' } }
      ],
      milestone: [{ created_at: '2026-12-06T12:00:00Z', user: null, action: 'add', milestone: { title: 'v2 <next>' } }],
      state: [{ created_at: '2026-12-07T10:00:00Z', user: ada, state: 'merged', source_commit: null }, { created_at: '2026-12-07T11:00:00Z', user: ada, state: 'closed', source_commit: 'abcdef0123456789' }]
    }

    answerTimeline(timelineAnswer([discussion('late', '2026-12-05T10:00:00Z')], 'cursor-0'), [], changes)
    const last = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { last: 30 })
    const sent = answerTimeline(timelineAnswer([discussion('early', '2026-12-01T10:00:00Z')]), [], changes)
    const earlier = await gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { before: last.before ?? '' })

    const shown = (part: typeof last): unknown[] => part.events.map(event => (event.type === 'event' ? [event.kind, event.html, event.label?.name ?? null, event.actor?.username ?? null] : event.type))
    expect(shown(last)).toEqual([
      'discussion',
      ['label', 'added the label', 'bug', 'ada'],
      ['milestone', 'added this to the v2 &lt;next&gt; milestone', null, null],
      ['merge', 'merged', null, 'ada'],
      ['close', 'closed via commit abcdef01', null, 'ada']
    ])
    expect(last.events[1]).toMatchObject({ label: { color: '#dc143c' }, actor: { avatarUrl: 'https://gitlab.example.dev/uploads/ada.png' } })
    expect(shown(earlier)).toEqual(['discussion', ['label', 'removed the label', 'wip', 'ada']])
    expect(earlier.before).toBeNull()
    expect(sent).toEqual([{ path: 'team/api', iid: '7', last: 100, before: 'cursor-0' }])
    await expect(gitlab.timeline(REPOSITORY, 'token', 'pullRequests', 7, { before: '{"until":1}' })).rejects.toThrow('Not the start of a part of the timeline')
  })

  it('refuses the timeline of an item the project does not hold', async () => {
    answerTimeline({ currentUser: null, project: { item: null } })

    await expect(gitlab.timeline(REPOSITORY, null, 'issues', 7, { last: 30 })).rejects.toThrow('GitLab: no issue 7 in team/api')
  })
})

describe('the merge requests and issues of a GitLab project', () => {
  const GRAPHQL = 'https://gitlab.example.dev/api/graphql'

  /** A GraphQL query sent to GitLab. */
  interface GraphqlCall {
    url: string
    query: string
    variables: Record<string, unknown>
    token: string | null
  }

  /**
   * Answers the GraphQL queries sent to GitLab and keeps them.
   * @param answer Gives the answer of a query.
   * @returns The queries sent, in order.
   */
  function answerGraphql (answer: (call: GraphqlCall) => unknown): GraphqlCall[] {
    const calls: GraphqlCall[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { query: string, variables: Record<string, unknown> }
      const call = { url, query: body.query, variables: body.variables, token: (init.headers as Record<string, string>)['PRIVATE-TOKEN'] ?? null }
      calls.push(call)
      return new Response(JSON.stringify(answer(call)), { status: 200 })
    }))
    return calls
  }

  /**
   * Builds a person as GitLab gives it, the avatar from the root of the instance.
   * @param username The username.
   * @returns The person.
   */
  function user (username: string): Record<string, unknown> {
    return { username, name: `${username[0].toUpperCase()}${username.slice(1)}`, avatarUrl: `/uploads/-/system/user/avatar/${username}.png`, webUrl: `https://gitlab.example.dev/${username}` }
  }

  /**
   * Builds a merge request as the GraphQL API of GitLab gives it.
   * @param iid Its number.
   * @param updatedAt Its last change.
   * @param fields What else it holds.
   * @returns The merge request.
   */
  function mergeRequest (iid: number, updatedAt: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      iid: String(iid),
      title: `!${iid}`,
      webUrl: `https://gitlab.example.dev/team/api/-/merge_requests/${iid}`,
      description: null,
      createdAt: '2026-11-30T10:00:00.000+01:00',
      updatedAt,
      state: 'opened',
      author: user('ada'),
      assignees: { nodes: [] },
      labels: { nodes: [] },
      milestone: null,
      userNotesCount: 0,
      draft: false,
      sourceBranch: 'feature',
      targetBranch: 'main',
      detailedMergeStatus: 'MERGEABLE',
      headPipeline: null,
      reviewers: { nodes: [] },
      approvedBy: { nodes: [] },
      approvalsRequired: 0,
      ...fields
    }
  }

  /**
   * Builds the answer of GitLab to a query of a list.
   * @param nodes The items of the page.
   * @param more What else the project holds, such as the counts of the states.
   * @param next Where the next page starts, null after the last page.
   * @returns The answer.
   */
  function page (nodes: unknown[], more: Record<string, unknown> = {}, next: string | null = null): Record<string, unknown> {
    return { data: { currentUser: { username: 'grace' }, project: { page: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes }, ...more } } }
  }

  it('reads each state asked for, the last changed first, each merge request once, with its state, people and the reviews still awaited', async () => {
    const grace = { ...user('grace'), mergeRequestInteraction: { reviewState: 'UNREVIEWED' } }
    const calls = answerGraphql(({ variables }) => (variables.state === 'opened'
      ? page([mergeRequest(3, '2026-12-01T12:00:00.000+01:00', { assignees: { nodes: [user('grace')] }, reviewers: { nodes: [grace] } })])
      : page([mergeRequest(2, '2026-12-01T10:30:00.000+01:00', { state: 'merged', reviewers: { nodes: [grace] } }), mergeRequest(1, '2026-12-01T10:00:00.000+01:00', { state: 'merged' })])))

    const { viewer, items } = await gitlab.pullRequests(REPOSITORY, 'token', ['open', 'merged'])

    expect(viewer).toBe('grace')
    expect(items.map(item => [item.number, item.state, item.assignees.map(assignee => assignee.username), item.assigned, item.reviewRequested])).toEqual([
      [3, 'open', ['grace'], true, true],
      [2, 'merged', [], false, false],
      [1, 'merged', [], false, false]
    ])
    expect(items[0].assignees[0]).toEqual({ username: 'grace', name: 'Grace', avatarUrl: 'https://gitlab.example.dev/uploads/-/system/user/avatar/grace.png', url: 'https://gitlab.example.dev/grace' })
    expect(calls.map(call => [call.url, call.token, call.variables.state, call.variables.sort, call.variables.first])).toEqual([
      [GRAPHQL, 'token', 'opened', 'UPDATED_DESC', 50],
      [GRAPHQL, 'token', 'merged', 'UPDATED_DESC', 50]
    ])
    expect(calls[0].query).not.toContain('count')
  })

  it('removes from the title of a draft the marks GitLab recognizes, keeping the title of any other merge request', async () => {
    answerGraphql(() => page([
      mergeRequest(5, '2026-12-01T12:00:00.000+01:00', { draft: true, title: 'Draft: fix(app): invitations' }),
      mergeRequest(4, '2026-12-01T11:00:00.000+01:00', { draft: true, title: '[Draft](draft)DRAFT:  feat: drafts' }),
      mergeRequest(3, '2026-12-01T10:00:00.000+01:00', { draft: true, title: 'Draft: [Draft] chore: tidy' }),
      mergeRequest(6, '2026-12-01T09:30:00.000+01:00', { draft: true, title: `(Draft)${NO_BREAK_SPACE}docs: guide` }),
      mergeRequest(2, '2026-12-01T09:00:00.000+01:00', { draft: false, title: 'Draft: notes about drafts' })
    ]))

    const { items } = await gitlab.pullRequests(REPOSITORY, null, ['open'])

    expect(items.map(item => [item.title, item.draft])).toEqual([
      ['fix(app): invitations', true],
      ['(draft)DRAFT:  feat: drafts', true],
      ['[Draft] chore: tidy', true],
      [`${NO_BREAK_SPACE}docs: guide`, true],
      ['Draft: notes about drafts', false]
    ])
  })

  it('reads the open issues alone in one query without token', async () => {
    const calls = answerGraphql(() => ({ data: { currentUser: null, project: { page: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ ...mergeRequest(4, '2026-12-01T12:00:00.000+01:00'), userNotesCount: 2 }] } } } }))

    const { viewer, items } = await gitlab.issues(REPOSITORY, null, ['open'])

    expect(viewer).toBeNull()
    expect(items).toMatchObject([{ number: 4, state: 'open', comments: 2, assigned: false }])
    expect(calls.map(call => [call.token, call.variables.state])).toEqual([[null, 'opened']])
    expect(calls[0].query).toContain('issues(state: $state')
  })

  it('reads a page of merge requests matching a query, then the next page', async () => {
    const reviewers = {
      nodes: [
        { ...user('grace'), mergeRequestInteraction: { reviewState: 'APPROVED' } },
        { ...user('bob'), mergeRequestInteraction: { reviewState: 'REQUESTED_CHANGES' } },
        { ...user('eve'), mergeRequestInteraction: { reviewState: 'REVIEWED' } },
        { ...user('dan'), mergeRequestInteraction: { reviewState: 'REVIEW_STARTED' } }
      ]
    }
    const calls = answerGraphql(({ variables }) => (variables.after === null
      ? page([mergeRequest(9, '2026-12-01T12:00:00.000+01:00', { reviewers, approvedBy: { nodes: [{ username: 'grace' }] }, approvalsRequired: 2, detailedMergeStatus: 'NOT_APPROVED', headPipeline: { status: 'RUNNING' }, labels: { nodes: [{ title: 'type::bug', color: '#DC143C' }] }, milestone: { title: 'v2' } })], {}, 'cursor-1')
      : page([mergeRequest(8, '2026-12-01T11:00:00.000+01:00', { headPipeline: { status: 'CANCELED' } })])))
    const query = { state: 'merged' as const, search: 'login', author: { username: 'ada', exclude: true }, assignee: { username: 'grace', exclude: false }, reviewer: null, labels: ['bug'], milestone: 'v2', draft: false, sort: 'updatedAsc' as const }

    const first = await gitlab.pullRequestList(REPOSITORY, 'token', query, null)
    const second = await gitlab.pullRequestList(REPOSITORY, 'token', query, first.next)

    expect(first.next).toBe('cursor-1')
    expect(first.items[0]).toMatchObject({
      number: 9,
      checks: 'pending',
      review: 'required',
      approvals: { given: 1, required: 2 },
      labels: [{ name: 'type::bug', color: '#dc143c' }],
      milestone: 'v2',
      reviewers: [{ username: 'grace', state: 'approved' }, { username: 'bob', state: 'changesRequested' }, { username: 'eve', state: 'commented' }, { username: 'dan', state: 'pending' }]
    })
    expect(second).toMatchObject({ next: null, items: [{ number: 8, checks: null }] })
    expect(calls[0].variables).toEqual({
      path: 'team/api',
      first: 30,
      after: null,
      state: 'merged',
      sort: 'UPDATED_ASC',
      search: 'login',
      author: null,
      assignee: 'grace',
      labels: ['bug'],
      milestone: 'v2',
      not: { authorUsername: 'ada' },
      reviewer: null,
      draft: false
    })
    expect(calls[1].variables.after).toBe('cursor-1')
  })

  it('filters issues with the forms their arguments take, without reviewer nor draft', async () => {
    const calls = answerGraphql(() => page([]))

    const list = await gitlab.issueList(REPOSITORY, 'token', { state: 'closed', search: '', author: { username: 'ada', exclude: true }, assignee: null, reviewer: null, labels: [], milestone: 'v2', draft: null, sort: 'createdDesc' }, null)

    expect(list).toEqual({ viewer: 'grace', items: [], next: null })
    expect(calls[0].variables).toEqual({ path: 'team/api', first: 30, after: null, state: 'closed', sort: 'CREATED_DESC', search: null, author: null, assignee: null, labels: null, milestone: ['v2'], not: { authorUsername: ['ada'] } })
    expect(calls[0].query).toContain('$milestone: [String]')
    expect(calls[0].query).not.toContain('reviewer')
  })

  it('sends a query again without the optional fields an instance lacks, and leaves them out of its next queries', async () => {
    const other: ForgeRepository = { host: 'gitlab.other.example.dev', path: 'team/api', webUrl: 'https://gitlab.other.example.dev/team/api' }
    const calls = answerGraphql(({ query }) => (query.includes('approvalsRequired') || query.includes('reviewState')
      ? { errors: [{ message: 'Field \'approvalsRequired\' doesn\'t exist on type \'MergeRequest\'' }, { message: 'Field \'mergeRequestInteraction\' doesn\'t exist on type \'MergeRequestReviewer\'' }] }
      : page([mergeRequest(1, '2026-12-01T12:00:00.000+01:00', { approvalsRequired: undefined, reviewers: { nodes: [user('grace')] } })])))

    const first = await gitlab.pullRequests(other, 'token', ['open'])
    const next = await gitlab.pullRequests(other, 'token', ['open'])

    expect(first.items[0]).toMatchObject({ approvals: { given: 0, required: null }, reviewers: [{ username: 'grace', state: 'pending' }] })
    expect(next.items).toHaveLength(1)
    expect(calls).toHaveLength(3)
    expect(calls[1].query).not.toMatch(/approvalsRequired|reviewState/)
    expect(calls[1].query).toContain('approvedBy')
  })

  it('refuses an answer telling another error, and an answer of an instance missing a field it cannot leave out', async () => {
    answerGraphql(() => ({ errors: [{ message: 'Field \'draft\' doesn\'t exist on type \'MergeRequest\'' }] }))
    await expect(gitlab.pullRequests(REPOSITORY, 'token', ['open'])).rejects.toThrow('GitLab: Field \'draft\' doesn\'t exist on type \'MergeRequest\'')

    answerGraphql(() => ({ data: { currentUser: null, project: null } }))
    await expect(gitlab.pullRequestList(REPOSITORY, 'token', { state: 'open', search: '', author: null, assignee: null, reviewer: null, labels: [], milestone: null, draft: null, sort: 'createdDesc' }, null)).rejects.toThrow('GitLab: no project team/api')
  })

  it('reads a merge request alone, none when the project holds no such number', async () => {
    const calls = answerGraphql(({ variables }) => ({ data: { currentUser: { username: 'grace' }, project: { item: variables.iid === '7' ? mergeRequest(7, '2026-12-01T12:00:00.000+01:00') : null } } }))

    expect((await gitlab.pullRequest(REPOSITORY, 'token', 7)).item).toMatchObject({ number: 7, state: 'open' })
    expect(await gitlab.pullRequest(REPOSITORY, 'token', 8)).toEqual({ viewer: 'grace', item: null })
    expect(calls[0].query).toContain('item: mergeRequest(iid: $iid)')
  })

  it('counts the items each query keeps in one query, its values written out as literals', async () => {
    const calls = answerGraphql(() => ({ data: { project: { c0: { count: 45 }, c1: { count: 3065 }, c2: { count: 1 } } } }))
    const query = { state: 'open' as const, search: '', author: null, assignee: null, reviewer: null, labels: [], milestone: null, draft: null, sort: 'createdDesc' as const }

    const counts = await gitlab.count(REPOSITORY, 'token', 'pullRequests', [
      query,
      { ...query, state: 'merged' },
      { ...query, search: 'say "hi"\n', labels: ['code::to-review'], author: { username: 'ada', exclude: true }, reviewer: { username: 'grace', exclude: false }, draft: false }
    ])

    expect(counts).toEqual([45, 3065, 1])
    expect(calls).toHaveLength(1)
    expect(calls[0].variables).toEqual({ path: 'team/api' })
    expect(calls[0].query).toContain('c0: mergeRequests(state: opened) { count }')
    expect(calls[0].query).toContain('c1: mergeRequests(state: merged) { count }')
    expect(calls[0].query).toContain('c2: mergeRequests(state: opened, search: "say \\"hi\\"", labelName: ["code::to-review"], not: { authorUsername: "ada" }, reviewerUsername: "grace", draft: false) { count }')
  })

  it('counts issues with the forms their arguments take, and sends nothing for no query', async () => {
    const calls = answerGraphql(() => ({ data: { project: { c0: { count: 2 } } } }))
    const query = { state: 'merged' as const, search: '', author: null, assignee: null, reviewer: null, labels: [], milestone: 'v2', draft: null, sort: 'createdDesc' as const }

    expect(await gitlab.count(REPOSITORY, null, 'issues', [query])).toEqual([2])
    expect(calls[0].query).toContain('c0: issues(state: opened, milestoneTitle: ["v2"]) { count }')
    expect(await gitlab.count(REPOSITORY, null, 'issues', [])).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('suggests the members, labels and milestones of the project, page by page', async () => {
    const calls = answerGraphql(({ query, variables }) => ({
      data: {
        project: {
          found: {
            nodes: query.includes('projectMembers') ? [{ user: user('grace') }, { user: null }] : query.includes('labels') ? [{ title: 'bug', color: '#00FF00' }] : [{ title: 'v2' }],
            pageInfo: variables.after ? { hasNextPage: false, endCursor: 'end' } : { hasNextPage: true, endCursor: 'page-2' }
          }
        }
      }
    }))

    expect(await gitlab.options(REPOSITORY, 'token', 'users', 'gr', null)).toEqual({ field: 'users', next: 'page-2', options: [{ username: 'grace', name: 'Grace', avatarUrl: 'https://gitlab.example.dev/uploads/-/system/user/avatar/grace.png', url: 'https://gitlab.example.dev/grace' }] })
    expect(await gitlab.options(REPOSITORY, 'token', 'labels', '', 'page-2')).toEqual({ field: 'labels', next: null, options: [{ name: 'bug', color: '#00ff00' }] })
    expect(await gitlab.options(REPOSITORY, 'token', 'milestones', '', null)).toEqual({ field: 'milestones', next: 'page-2', options: ['v2'] })
    expect(calls.map(call => [call.variables.search, call.variables.after])).toEqual([['gr', null], [null, 'page-2'], [null, null]])
  })

  it('lists the saved replies of the person, the project and its group by name, those of the project left out when refused', async () => {
    let shared = true
    const replies = (...names: string[]): { nodes: { id: string, name: string, content: string }[] } => ({ nodes: names.map(name => ({ id: `gid://${name}`, name, content: `Text of ${name}` })) })
    answerGraphql(({ query }) => (query.includes('currentUser')
      ? { data: { currentUser: { savedReplies: replies('Thanks', 'Ask logs') } } }
      : query.includes('group')
        ? { data: { project: { group: { savedReplies: replies('Ask screenshot') } } } }
        : shared
          ? { data: { project: { savedReplies: replies('Release notes') } } }
          : { errors: [{ message: 'Field \'savedReplies\' doesn\'t exist on type \'Project\'' }] }))

    expect(await gitlab.options(REPOSITORY, 'token', 'savedReplies', 'ask', null)).toEqual({
      field: 'savedReplies',
      next: null,
      options: [
        { id: 'gid://Ask logs', name: 'Ask logs', content: 'Text of Ask logs', scope: 'personal' },
        { id: 'gid://Ask screenshot', name: 'Ask screenshot', content: 'Text of Ask screenshot', scope: 'group' }
      ]
    })
    shared = false
    expect(await gitlab.options(REPOSITORY, 'token', 'savedReplies', '', null)).toMatchObject({ options: [{ name: 'Ask logs' }, { name: 'Ask screenshot' }, { name: 'Thanks' }] })
  })

  it('suggests the branches of the project, the last updated first, page by page', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      const page = Number(new URL(url).searchParams.get('page'))
      return Response.json(page === 1 ? Array.from({ length: 30 }, (_, index) => ({ name: `branch-${index}` })) : [{ name: 'main' }])
    }))

    const first = await gitlab.options(REPOSITORY, 'token', 'branches', 'feat', null)
    const last = await gitlab.options(REPOSITORY, 'token', 'branches', '', first.next)

    expect(first).toMatchObject({ field: 'branches', next: '2' })
    expect(first.options).toHaveLength(30)
    expect(last).toEqual({ field: 'branches', next: null, options: ['main'] })
    expect(urls.map(url => Object.fromEntries(new URL(url).searchParams))).toEqual([
      { sort: 'updated_desc', per_page: '30', page: '1', search: 'feat' },
      { sort: 'updated_desc', per_page: '30', page: '2' }
    ])
    await expect(gitlab.options(REPOSITORY, 'token', 'branches', '', 'cursor')).rejects.toThrow('Not the start of a page of branches')
  })
})

describe('the detail of a GitLab merge request', () => {
  it('tells whether the project fast-forwards its target rather than adding a merge commit', async () => {
    const answerFor = (method: string): void => {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.endsWith('/graphql')) {
          return Response.json({
            data: {
              currentUser: { username: 'ada' },
              project: {
                item: {
                  id: 'gid://gitlab/MergeRequest/7',
                  descriptionHtml: '',
                  targetBranch: 'main',
                  commitCount: 2,
                  subscribed: false,
                  discussionLocked: false,
                  timeEstimate: 0,
                  totalTimeSpent: 0,
                  userPermissions: { updateMergeRequest: true, createNote: true },
                  headPipeline: {
                    id: 'p1',
                    iid: '4',
                    status: 'FAILED',
                    stages: {
                      nodes: [
                        { name: 'test', jobs: { nodes: [{ id: 'j1', name: 'lint', status: 'FAILED', duration: 111, allowFailure: true, detailedStatus: { detailsPath: '/team/api/-/jobs/1' } }] } },
                        { name: 'deploy', jobs: { nodes: [{ id: 'j2', name: 'deploy', status: 'MANUAL', duration: null, allowFailure: false, detailedStatus: null }] } }
                      ]
                    }
                  }
                }
              }
            }
          })
        }
        return Response.json(url.includes('/draft_notes') ? [] : { merge_method: method })
      }))
    }

    answerFor('ff')
    const fast = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://fast.example.dev/team/api' }, 'token', 'pullRequests', 7)
    expect(fast?.pullRequest?.merge).toMatchObject({ fastForward: true, target: 'main', commits: 2 })
    expect(fast?.pullRequest?.checks?.checks).toEqual([
      { id: 'j1', name: 'lint', group: 'test', state: 'failure', url: 'https://fast.example.dev/team/api/-/jobs/1', duration: 111, required: null, allowFailure: true, job: true },
      { id: 'j2', name: 'deploy', group: 'deploy', state: 'manual', url: null, duration: null, required: null, allowFailure: false, job: true }
    ])
    answerFor('rebase_merge')
    expect((await gitlab.detail({ ...REPOSITORY, webUrl: 'https://semi.example.dev/team/api' }, 'token', 'pullRequests', 7))?.pullRequest?.merge).toMatchObject({ fastForward: false })
  })

  it('offers to merge once the checks pass when GitLab lists that strategy, in the lower case it gives', async () => {
    const answerWith = (strategies: string[]): void => {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/graphql')
        ? Response.json({ data: { currentUser: { username: 'ada' }, project: { item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateMergeRequest: true, createNote: true }, headPipeline: null, availableAutoMergeStrategies: strategies } } } })
        : Response.json(url.includes('/draft_notes') ? [] : { merge_method: 'merge' }))))
    }

    answerWith(['merge_when_checks_pass'])
    expect((await gitlab.detail(REPOSITORY, 'token', 'pullRequests', 7))?.pullRequest?.merge).toMatchObject({ autoMergeAvailable: true })
    answerWith([])
    expect((await gitlab.detail(REPOSITORY, 'token', 'pullRequests', 7))?.pullRequest?.merge).toMatchObject({ autoMergeAvailable: false })
  })

  describe('the rights of the person', () => {
    /** Every right read from GitLab, all false. */
    const NONE = { update: false, merge: false, cancelAutoMerge: false, labels: false, assign: false, triage: false, lock: false, internal: false, push: false, createBranch: false, deleteBranch: false, revert: false, cherryPick: false, pipelines: false, createIssue: false }

    /**
     * Reads the rights of the person on a merge request whose GitLab answer holds the permissions given.
     * @param item What the merge request tells besides, its permissions included.
     * @param project The permissions of the person on the project.
     * @returns The rights.
     */
    const rightsOf = async (item: Record<string, unknown>, project: Record<string, boolean> = {}): Promise<unknown> => {
      const pipeline = { id: 'p', iid: '1', sha: null, createdAt: null, warnings: false, status: 'SUCCESS', path: null, userPermissions: { updatePipeline: false }, stages: null }
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/graphql')
        ? Response.json({ data: { currentUser: { username: 'ada' }, project: { userPermissions: { createIssue: false, adminIssue: false, pushCode: false, ...project }, item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, headPipeline: pipeline, author: { username: 'bob' }, ...item, userPermissions: { createNote: false, ...(item.userPermissions as object | undefined) } } } } })
        : Response.json(url.includes('/draft_notes') ? [] : { merge_method: 'merge' }))))
      return (await gitlab.detail(REPOSITORY, 'token', 'pullRequests', 7))?.permissions
    }

    it.each([
      [{ userPermissions: { updateMergeRequest: true } }, {}, { update: true, close: true }],
      [{ userPermissions: { canMerge: true } }, {}, { merge: true, cancelAutoMerge: true }],
      [{ author: { username: 'ada' } }, {}, { cancelAutoMerge: true }],
      [{ userPermissions: { adminMergeRequest: true } }, {}, { labels: true, assign: true, triage: true, lock: true }],
      [{}, { adminIssue: true }, { internal: true }],
      [{ userPermissions: { pushToSourceBranch: true } }, {}, { push: true }],
      [{}, { pushCode: true }, { createBranch: true }],
      [{ userPermissions: { removeSourceBranch: true } }, {}, { deleteBranch: true }],
      [{ userPermissions: { revertOnCurrentMergeRequest: true } }, {}, { revert: true }],
      [{ userPermissions: { cherryPickOnCurrentMergeRequest: true } }, {}, { cherryPick: true }],
      [{ headPipeline: { id: 'p', iid: '1', sha: null, createdAt: null, warnings: false, status: 'SUCCESS', path: null, userPermissions: { updatePipeline: true }, stages: null } }, {}, { pipelines: true }],
      [{ headPipeline: null }, { pushCode: true }, { pipelines: true, createBranch: true }],
      [{}, { createIssue: true }, { createIssue: true }]
    ])('gives the right GitLab tells, and that one alone (%#)', async (item, project, given) => {
      expect(await rightsOf(item, project)).toMatchObject({ ...NONE, ...given })
    })
  })

  it('tells the place of the merge request in the merge train, and when it may be merged immediately', async () => {
    const answerWith = (item: Record<string, unknown>, required: boolean, method = 'merge'): void => {
      const trains = { nodes: [{ targetBranch: 'other', cars: { count: 9 } }, { targetBranch: 'main', cars: { count: 3 } }] }
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/graphql')
        ? Response.json({ data: { currentUser: { username: 'ada' }, project: { onlyAllowMergeIfPipelineSucceeds: required, mergeTrains: trains, item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateMergeRequest: true, createNote: true, canMerge: true }, headPipeline: null, ...item } } } })
        : Response.json(url.includes('/draft_notes') ? [] : { merge_method: method }))))
    }
    const mergeOf = async (): Promise<unknown> => (await gitlab.detail(REPOSITORY, 'token', 'pullRequests', 7))?.pullRequest?.merge

    answerWith({ detailedMergeStatus: 'MERGEABLE', availableAutoMergeStrategies: ['merge_train', 'add_to_merge_train_when_checks_pass'], mergeTrainCar: null }, true)
    expect(await mergeOf()).toMatchObject({ autoMergeAvailable: true, immediate: true, queue: { name: 'train', position: null, size: 3 } })
    answerWith({ detailedMergeStatus: 'MERGEABLE', availableAutoMergeStrategies: ['merge_train'], mergeTrainCar: null }, true, 'rebase_merge')
    expect(await mergeOf()).toMatchObject({ immediate: false, queue: { name: 'train' } })
    answerWith({ detailedMergeStatus: 'MERGEABLE', availableAutoMergeStrategies: [], mergeTrainCar: { id: 'car', index: 0 } }, true)
    expect(await mergeOf()).toMatchObject({ queue: { name: 'train', position: 1, size: 3 } })
    answerWith({ detailedMergeStatus: 'CI_STILL_RUNNING', availableAutoMergeStrategies: [], autoMergeEnabled: true, autoMergeStrategy: 'add_to_merge_train_when_checks_pass', mergeTrainCar: null }, true)
    expect(await mergeOf()).toMatchObject({ autoMerge: true, queue: { name: 'train', position: null } })
    answerWith({ detailedMergeStatus: 'CI_STILL_RUNNING', availableAutoMergeStrategies: ['merge_when_checks_pass'] }, false)
    expect(await mergeOf()).toMatchObject({ immediate: true, queue: null })
    answerWith({ detailedMergeStatus: 'CI_STILL_RUNNING', availableAutoMergeStrategies: ['merge_when_checks_pass'] }, true)
    expect(await mergeOf()).toMatchObject({ immediate: false })
  })

  /**
   * Answers the reads of the detail of a merge request with the draft notes given, and keeps the addresses read.
   * @param drafts The draft notes of the person.
   * @returns The addresses read, in order.
   */
  function answerDrafts (drafts: unknown[]): string[] {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      if (url.endsWith('/graphql')) {
        return Response.json({
          data: {
            currentUser: { username: 'ada' },
            project: { item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateMergeRequest: true, createNote: true } } }
          }
        })
      }
      if (url.includes('/draft_notes')) {
        return Response.json(drafts)
      }
      if (url.endsWith('/api/v4/user')) {
        return Response.json({ username: 'ada', name: 'Ada', avatar_url: 'https://drafts.example.dev/ada.png', web_url: 'https://drafts.example.dev/ada' })
      }
      return Response.json({ merge_method: 'merge' })
    }))
    return urls
  }

  it('lists the comments waiting in the review of the person, written by the person the token belongs to', async () => {
    answerDrafts([
      { id: 5, note: 'On a removed line', discussion_id: null, position: { position_type: 'text', new_path: 'src/a.ts', old_path: 'src/a.ts', new_line: null, old_line: 4 } },
      { id: 6, note: 'On the file', discussion_id: null, position: { position_type: 'file', new_path: 'src/b.ts', old_path: 'src/b.ts', new_line: null, old_line: null } },
      { id: 7, note: 'A reply', discussion_id: 'ca9e0ed2', position: null }
    ])

    const detail = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://drafts.example.dev/team/api' }, 'token', 'pullRequests', 7)

    const ada = { username: 'ada', name: 'Ada', avatarUrl: 'https://drafts.example.dev/ada.png', url: 'https://drafts.example.dev/ada' }
    expect(detail?.pullRequest?.reviewing).toBe(true)
    expect(detail?.pullRequest?.pendingComments).toBe(3)
    expect(detail?.pullRequest?.pending).toEqual([
      { id: '5', author: ada, body: 'On a removed line', path: 'src/a.ts', file: false, line: 4, side: 'old', reply: false, discussionId: null },
      { id: '6', author: ada, body: 'On the file', path: 'src/b.ts', file: true, line: null, side: 'new', reply: false, discussionId: null },
      { id: '7', author: ada, body: 'A reply', path: null, file: false, line: null, side: 'new', reply: true, discussionId: 'gid://gitlab/Discussion/ca9e0ed2' }
    ])
  })

  it('lists the comments without their author when GitLab refuses to tell who the token belongs to', async () => {
    answerDrafts([{ id: 5, note: 'Later', discussion_id: null, position: null }])
    const answered = vi.mocked(fetch).getMockImplementation()
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => (url.endsWith('/api/v4/user') ? new Response('{}', { status: 403 }) : answered!(url, init))))

    const detail = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://refused-user.example.dev/team/api' }, 'token', 'pullRequests', 7)

    expect(detail?.pullRequest?.pending).toEqual([{ id: '5', author: null, body: 'Later', path: null, file: false, line: null, side: 'new', reply: false, discussionId: null }])
  })

  it('tells who closed a merge request not merged, when, whether its branch still exists, and whether it comes from a fork', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/graphql')) {
        return Response.json({
          data: {
            currentUser: { username: 'ada' },
            project: { item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateMergeRequest: true, createNote: true }, state: 'closed', closedAt: '2026-12-16T11:54:01+01:00', sourceBranchExists: false, sourceProjectId: 9, targetProjectId: 7 } }
          }
        })
      }
      if (url.endsWith('/merge_requests/7')) {
        return Response.json({ closed_by: { username: 'grace', name: 'Grace', avatar_url: 'https://closed.example.dev/grace.png', web_url: 'https://closed.example.dev/grace' } })
      }
      return Response.json(url.includes('/draft_notes') ? [] : { merge_method: 'merge' })
    }))

    const detail = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://closed.example.dev/team/api' }, 'token', 'pullRequests', 7)

    expect(detail?.pullRequest?.closed).toEqual({ by: { username: 'grace', name: 'Grace', avatarUrl: 'https://closed.example.dev/grace.png', url: 'https://closed.example.dev/grace' }, at: '2026-12-16T11:54:01+01:00', sourceBranchExists: false })
    expect(detail?.pullRequest?.fromFork).toBe(true)
  })

  it('takes a merge request whose fork was deleted for one from a fork, and tells no closer GitLab refuses to give', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/graphql')) {
        return Response.json({
          data: {
            currentUser: { username: 'ada' },
            project: { item: { id: 'gid://gitlab/MergeRequest/7', descriptionHtml: '', targetBranch: 'main', commitCount: 1, subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateMergeRequest: true, createNote: true }, state: 'closed', closedAt: null, sourceBranchExists: false, sourceProjectId: null, targetProjectId: 7 } }
          }
        })
      }
      if (url.endsWith('/merge_requests/7')) {
        return new Response('{}', { status: 403 })
      }
      return Response.json(url.includes('/draft_notes') ? [] : { merge_method: 'merge' })
    }))

    const detail = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://deleted-fork.example.dev/team/api' }, 'token', 'pullRequests', 7)

    expect(detail?.pullRequest).toMatchObject({ closed: { by: null, at: null, sourceBranchExists: false }, fromFork: true })
  })

  it('reads no person when no comment waits in the review', async () => {
    const urls = answerDrafts([])

    const detail = await gitlab.detail({ ...REPOSITORY, webUrl: 'https://no-drafts.example.dev/team/api' }, 'token', 'pullRequests', 7)

    expect(detail?.pullRequest?.pending).toEqual([])
    expect(urls.filter(url => url.endsWith('/user'))).toEqual([])
  })
})

describe('the detail of a GitLab issue', () => {
  const issue = { id: 'gid://gitlab/Issue/7', descriptionHtml: '<p>Hi</p>', subscribed: false, discussionLocked: false, timeEstimate: 0, totalTimeSpent: 0, userPermissions: { updateIssue: true, createNote: true } }
  const thumbs = { nodes: [{ name: 'thumbsup', emoji: '👍', user: { username: 'grace' } }, { name: 'thumbsup', emoji: '👍', user: { username: 'bob' } }] }

  /**
   * Answers each GraphQL query sent to GitLab with the next answer and keeps the queries sent.
   * @param answers The bodies of the answers, in order.
   * @returns The queries sent, in order.
   */
  function answerInTurn (answers: unknown[]): string[] {
    const queries: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      queries.push((JSON.parse(init.body as string) as { query: string }).query)
      return new Response(JSON.stringify(answers[queries.length - 1]), { status: 200 })
    }))
    return queries
  }

  it('reads its reactions from its work item, never from the issue type', async () => {
    const queries = answerInTurn([{ data: { currentUser: { username: 'grace' }, project: { item: issue, workItems: { nodes: [{ widgets: [{}, { awardEmoji: thumbs }, {}] }] } } } }])
    const detail = await readGitlabDetail({ ...REPOSITORY, webUrl: 'https://work-items.example.dev/team/api' }, 'token', 'issues', 7)
    expect(detail?.reactions).toEqual([{ name: 'thumbsup', emoji: '👍', count: 2, mine: true }])
    expect(detail?.permissions).toMatchObject({ comment: true, react: true })
    expect(queries).toHaveLength(1)
    expect(queries[0]).toMatch(/workItems\(iid: \$iid, first: 1\)/)
    expect(/issue\(iid: \$iid\) \{[^}]*awardEmoji/.exec(queries[0])).toBeNull()
  })

  it('reads the reactions of the issue itself on an instance without work items', async () => {
    const queries = answerInTurn([
      { errors: [{ message: 'Field \'workItems\' doesn\'t exist on type \'Project\'' }] },
      { data: { currentUser: { username: 'ada' }, project: { item: { ...issue, awardEmoji: thumbs } } } }
    ])
    const detail = await readGitlabDetail({ ...REPOSITORY, webUrl: 'https://older.example.dev/team/api' }, 'token', 'issues', 7)
    expect(detail?.reactions).toEqual([{ name: 'thumbsup', emoji: '👍', count: 2, mine: false }])
    expect(queries[1]).not.toContain('workItems')
    expect(queries[1]).toMatch(/issue\(iid: \$iid\) \{[^}]*awardEmoji/)
  })
})

describe('the merge requests holding a commit on GitLab', () => {
  it('gives the open ones first, then the merged ones, then the closed ones', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      return Response.json([{ iid: 4, state: 'closed' }, { iid: 5, state: 'merged' }, { iid: 6, state: 'opened' }, { iid: 7, state: 'merged' }])
    }))

    expect(await gitlab.commitRequests(REPOSITORY, 'token', '4b2ffcb4')).toEqual([6, 7, 5, 4])
    expect(urls).toEqual(['https://gitlab.example.dev/api/v4/projects/team%2Fapi/repository/commits/4b2ffcb4/merge_requests'])
  })
})

describe('an issue opened on GitLab', () => {
  it('opens the issue as a work item of its type, and gives its number and address', async () => {
    const bodies: { query: string, variables: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { query: string, variables: Record<string, unknown> }
      bodies.push(body)
      return Response.json(body.query.startsWith('mutation')
        ? { data: { result: { errors: [], workItem: { iid: '12', webUrl: 'https://gitlab.example.dev/team/api/-/work_items/12' } } } }
        : { data: { users: null, project: {} } })
    }))

    const input: ForgeIssueInput = { title: 'Broken link', body: '> quote', type: 'gid://gitlab/WorkItems::Type/1', confidential: false, assignees: [], labels: [], milestone: null, startDate: null, dueDate: null, weight: null, healthStatus: null, status: null, iteration: null, parent: null, linkedItems: { ids: [], type: 'related' }, contacts: [], projects: [], customFields: [], template: null }
    expect(await gitlab.createIssue(REPOSITORY, 'token', input)).toEqual({ number: 12, url: 'https://gitlab.example.dev/team/api/-/work_items/12' })
    expect(bodies[1].variables).toEqual({ input: { projectPath: 'team/api', workItemTypeId: 'gid://gitlab/WorkItems::Type/1', title: 'Broken link', descriptionWidget: { description: '> quote' }, confidential: false } })
  })

  it('refuses to read the versions of a comment, which GitLab does not keep', async () => {
    await expect(gitlab.noteVersions(REPOSITORY, 'token', 'gid://gitlab/Note/1')).rejects.toThrow('GitLab keeps no versions of a comment')
  })
})

describe('a person of GitLab', () => {
  it('tells who the person is, with an address for the picture', async () => {
    const variables: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      variables.push((JSON.parse(init.body as string) as { variables: unknown }).variables)
      return Response.json({ data: { user: { username: 'grace', name: 'Grace', avatarUrl: '/uploads/grace.png', webUrl: 'https://gitlab.example.dev/grace', bio: 'Compilers', location: 'Paris', jobTitle: 'Engineer', organization: 'Acme', pronouns: 'she/her', status: { message: 'On leave' } } } })
    }))

    expect(await gitlab.user(REPOSITORY, 'token', 'grace')).toEqual({
      username: 'grace',
      name: 'Grace',
      avatarUrl: 'https://gitlab.example.dev/uploads/grace.png',
      url: 'https://gitlab.example.dev/grace',
      bio: 'Compilers',
      work: 'Engineer at Acme',
      location: 'Paris',
      pronouns: 'she/her',
      status: 'On leave'
    })
    expect(variables).toEqual([{ username: 'grace' }])
  })

  it('tells of no person when GitLab knows none, and leaves out what the person did not fill', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => Response.json({ data: { user: (init.body as string).includes('ghost') ? null : { username: 'ada', name: 'Ada', avatarUrl: null, webUrl: null, bio: '', location: '', jobTitle: '', organization: 'Acme', pronouns: null, status: null } } })))

    expect(await gitlab.user(REPOSITORY, 'token', 'ghost')).toBeNull()
    expect(await gitlab.user(REPOSITORY, 'token', 'ada')).toMatchObject({ bio: null, work: 'Acme', location: null, pronouns: null, status: null })
  })
})

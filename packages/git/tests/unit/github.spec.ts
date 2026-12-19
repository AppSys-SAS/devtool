import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgeIssueInput, ForgeListQuery } from '@appsys-sas/devtool-shared'
import { github } from '../../src/forge/github/github.js'
import { githubDetail, githubSearch } from '../../src/forge/github/items.js'
import { githubReviewThread, type GithubReviewThreadNode, githubTimelineEvent } from '../../src/forge/github/timeline.js'
import type { ForgeRepository } from '../../src/repository.js'

const REPOSITORY: ForgeRepository = { host: 'github.com', path: 'example/api', webUrl: 'https://github.com/example/api' }

const QUERY: ForgeListQuery = { state: 'open', search: '', author: null, assignee: null, reviewer: null, labels: [], milestone: null, draft: null, sort: 'createdDesc' }

/**
 * Builds a person as GitHub gives it.
 * @param login The login.
 * @returns The person.
 */
function user (login: string): Record<string, unknown> {
  return { login, name: login.toUpperCase(), avatarUrl: `https://avatars.example.dev/${login}`, url: `https://github.com/${login}` }
}

/**
 * Builds a pull request as GitHub gives it.
 * @param number Its number.
 * @param updatedAt Its last change.
 * @param fields What else it holds.
 * @returns The pull request.
 */
function pullRequest (number: number, updatedAt: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `#${number}`,
    url: `https://github.com/example/api/pull/${number}`,
    body: '',
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt,
    state: 'OPEN',
    author: user('ada'),
    labels: { nodes: [] },
    assignees: { nodes: [] },
    milestone: null,
    comments: { totalCount: 0 },
    isDraft: false,
    headRefName: 'feature',
    baseRefName: 'main',
    reviewDecision: null,
    reviewRequests: { nodes: [] },
    latestReviews: { nodes: [] },
    commits: { nodes: [] },
    ...fields
  }
}

/** A GraphQL query sent to GitHub. */
interface GraphqlCall {
  query: string
  variables: Record<string, unknown>
}

/**
 * Answers the GraphQL queries sent to GitHub and keeps them.
 * @param answer Gives the data, or the whole answer when it holds `errors`, of a query.
 * @returns The queries sent, in order.
 */
function answerGraphql (answer: (call: GraphqlCall) => Record<string, unknown>): GraphqlCall[] {
  const calls: GraphqlCall[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const call = JSON.parse(init.body as string) as GraphqlCall
    calls.push(call)
    const answered = answer(call)
    return new Response(JSON.stringify('errors' in answered ? answered : { data: answered }), { status: 200 })
  }))
  return calls
}

/**
 * Answers every query with one repository and keeps the queries sent.
 * @param repository The repository the answer holds.
 * @returns The queries sent, as they are sent.
 */
function answerQueries (repository: Record<string, unknown>): GraphqlCall[] {
  return answerGraphql(() => ({ viewer: { login: 'grace' }, repository }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the pull requests and issues of a GitHub repository', () => {
  it('reads the open pull requests alone in one query', async () => {
    const queries = answerQueries({ open: { nodes: [pullRequest(1, '2026-12-01T10:00:00Z', { assignees: { nodes: [user('grace')] } })] } })

    const { items } = await github.pullRequests(REPOSITORY, 'token', ['open'])

    expect(items).toMatchObject([{ number: 1, state: 'open', assignees: [{ username: 'grace', name: 'GRACE', avatarUrl: 'https://avatars.example.dev/grace' }], assigned: true }])
    expect(queries).toHaveLength(1)
    expect(queries[0].query).toContain('open: pullRequests(states: OPEN, first: 50')
    expect(queries[0].query).not.toMatch(/MERGED|CLOSED/)
  })

  it('reads each state asked for in the same query, the last changed first, each pull request once', async () => {
    const queries = answerQueries({
      open: { nodes: [pullRequest(3, '2026-12-01T12:00:00Z'), pullRequest(1, '2026-12-01T09:00:00Z')] },
      merged: { nodes: [pullRequest(2, '2026-12-01T10:00:00Z', { state: 'MERGED' }), pullRequest(1, '2026-12-01T09:30:00Z', { state: 'MERGED' })] },
      closed: { nodes: [] }
    })

    const { items } = await github.pullRequests(REPOSITORY, 'token', ['open', 'merged', 'closed'])

    expect(items.map(item => [item.number, item.state])).toEqual([[3, 'open'], [2, 'merged'], [1, 'merged']])
    expect(queries).toHaveLength(1)
    expect(queries[0].query).toContain('merged: pullRequests(states: MERGED, first: 50')
    expect(queries[0].query).toContain('closed: pullRequests(states: CLOSED, first: 50')
  })

  it('reads the closed issues under their own name', async () => {
    const issue = { ...pullRequest(4, '2026-12-01T12:00:00Z', { state: 'CLOSED' }), comments: { totalCount: 3 } }
    const queries = answerQueries({ open: { nodes: [] }, closed: { nodes: [issue] } })

    const { items } = await github.issues(REPOSITORY, 'token', ['open', 'closed'])

    expect(items).toMatchObject([{ number: 4, state: 'closed', comments: 3, assigned: false }])
    expect(queries[0].query).toContain('closed: issues(states: CLOSED, first: 50')
  })

  it('gives the people asked to review and those who reviewed, a person asked again waiting, and counts the approvals', async () => {
    answerQueries({
      open: {
        nodes: [pullRequest(5, '2026-12-01T12:00:00Z', {
          reviewRequests: { nodes: [{ requestedReviewer: user('grace') }, { requestedReviewer: { slug: 'core', name: 'Core team', avatarUrl: null, url: 'https://github.com/orgs/example/teams/core' } }, { requestedReviewer: null }] },
          latestReviews: { nodes: [{ state: 'APPROVED', author: user('bob') }, { state: 'CHANGES_REQUESTED', author: user('grace') }, { state: 'COMMENTED', author: user('eve') }, { state: 'DISMISSED', author: user('dan') }, { state: 'APPROVED', author: null }] },
          reviewDecision: 'CHANGES_REQUESTED',
          commits: { nodes: [{ commit: { statusCheckRollup: { state: 'ERROR' } } }] },
          labels: { nodes: [{ name: 'bug', color: 'D73A4A' }, { name: 'odd', color: 'nope' }] }
        })]
      }
    })

    const { items: [item] } = await github.pullRequests(REPOSITORY, 'token', ['open'])

    expect(item.reviewers.map(reviewer => [reviewer.username, reviewer.name, reviewer.state])).toEqual([
      ['grace', 'GRACE', 'pending'],
      ['core', 'Core team', 'pending'],
      ['bob', 'BOB', 'approved'],
      ['eve', 'EVE', 'commented']
    ])
    expect(item).toMatchObject({ reviewRequested: true, approvals: { given: 1, required: null }, review: 'changesRequested', checks: 'failure', labels: [{ name: 'bug', color: '#d73a4a' }, { name: 'odd', color: null }] })
  })
})

describe('a page of a list of a GitHub repository', () => {
  it('searches the items matching a query, page after page, the nodes of other kinds left out', async () => {
    const calls = answerGraphql(({ variables }) => ({
      viewer: { login: 'grace' },
      page: { pageInfo: { hasNextPage: variables.after === null, endCursor: variables.after === null ? 'cursor-1' : null }, nodes: [pullRequest(variables.after === null ? 9 : 8, '2026-12-01T12:00:00Z'), {}] }
    }))
    const query: ForgeListQuery = { ...QUERY, state: 'closed', search: 'login', reviewer: { username: 'grace', exclude: false }, draft: true }

    const first = await github.pullRequestList(REPOSITORY, 'token', query, null)
    const second = await github.pullRequestList(REPOSITORY, 'token', query, first.next)

    expect(first).toEqual({ viewer: 'grace', next: 'cursor-1', items: [expect.objectContaining({ number: 9 })] })
    expect(second).toEqual({ viewer: 'grace', next: null, items: [expect.objectContaining({ number: 8 })] })
    expect(calls[0].variables).toEqual({ search: 'repo:example/api is:pr is:closed is:unmerged review-requested:grace draft:true sort:created-desc login', after: null })
    expect(calls[0].query).toContain('nodes { ... on PullRequest {')
    expect(calls[1].variables).toEqual({ search: calls[0].variables.search, after: 'cursor-1' })
  })

  it('writes the filters of a query as qualifiers, the persons left out marked, the values with spaces quoted and other repositories ignored', () => {
    const query: ForgeListQuery = {
      ...QUERY,
      search: 'fix repo:other/repo -org:other user:x crash',
      author: { username: 'ada', exclude: true },
      assignee: { username: 'bob', exclude: false },
      reviewer: { username: 'eve', exclude: false },
      labels: [':bug: bug', 'p1'],
      milestone: 'v2 "final"',
      draft: false,
      sort: 'updatedAsc'
    }

    expect(githubSearch(true, 'example/api', { ...query, state: 'all' })).toBe('repo:example/api is:pr -author:ada assignee:bob review-requested:eve label:":bug: bug" label:p1 milestone:"v2 final" draft:false sort:updated-asc fix crash')
    expect(githubSearch(false, 'example/api', { ...query, state: 'closed' })).toBe('repo:example/api is:issue is:closed -author:ada assignee:bob label:":bug: bug" label:p1 milestone:"v2 final" sort:updated-asc fix crash')
    expect(githubSearch(false, 'example/api', { ...QUERY, state: 'merged' })).toBe('repo:example/api is:issue is:open sort:created-desc')
  })

  it('reads an item alone, none when the repository holds none of that kind and number, and refuses any other error', async () => {
    answerGraphql(({ variables }) => (variables.number === 7
      ? { viewer: { login: 'grace' }, repository: { item: pullRequest(7, '2026-12-01T12:00:00Z') } }
      : { data: { viewer: { login: 'grace' }, repository: { item: null } }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a PullRequest' }] }))

    expect((await github.pullRequest(REPOSITORY, 'token', 7)).item).toMatchObject({ number: 7, state: 'open' })
    expect(await github.pullRequest(REPOSITORY, 'token', 8)).toEqual({ viewer: 'grace', item: null })

    answerGraphql(() => ({ data: null, errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible' }] }))
    await expect(github.issue(REPOSITORY, 'token', 7)).rejects.toThrow('GitHub: Resource not accessible')
  })

  it('counts the items each query keeps in one query of searches, and sends nothing for no query', async () => {
    const calls = answerGraphql(() => ({ c0: { issueCount: 417 }, c1: { issueCount: 4815 } }))

    expect(await github.count(REPOSITORY, 'token', 'pullRequests', [QUERY, { ...QUERY, state: 'merged' }])).toEqual([417, 4815])
    expect(calls[0].variables).toEqual({ c0: 'repo:example/api is:pr is:open sort:created-desc', c1: 'repo:example/api is:pr is:merged sort:created-desc' })
    expect(calls[0].query).toContain('c1: search(type: ISSUE, query: $c1, first: 0) { issueCount }')
    expect(await github.count(REPOSITORY, 'token', 'issues', [])).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('suggests the people who may be assigned, the labels and the milestones of the repository, page by page', async () => {
    const calls = answerGraphql(({ query, variables }) => ({
      viewer: { login: 'grace' },
      repository: {
        found: {
          nodes: query.includes('assignableUsers') ? [user('grace')] : query.includes('labels') ? [{ name: 'bug', color: 'D73A4A' }] : [{ title: 'v2' }],
          pageInfo: variables.after ? { hasNextPage: false, endCursor: 'end' } : { hasNextPage: true, endCursor: 'page-2' }
        }
      }
    }))

    expect(await github.options(REPOSITORY, 'token', 'users', 'gr', null)).toEqual({ field: 'users', next: 'page-2', options: [{ username: 'grace', name: 'GRACE', avatarUrl: 'https://avatars.example.dev/grace', url: 'https://github.com/grace' }] })
    expect(await github.options(REPOSITORY, 'token', 'labels', '', 'page-2')).toEqual({ field: 'labels', next: null, options: [{ name: 'bug', color: '#d73a4a' }] })
    expect(await github.options(REPOSITORY, 'token', 'milestones', '', null)).toEqual({ field: 'milestones', next: 'page-2', options: ['v2'] })
    expect(calls.map(call => call.variables)).toEqual([
      { owner: 'example', name: 'api', search: 'gr', after: null },
      { owner: 'example', name: 'api', search: null, after: 'page-2' },
      { owner: 'example', name: 'api', search: null, after: null }
    ])
  })

  it('suggests the branches of the repository, the last committed first', async () => {
    const calls = answerGraphql(() => ({ viewer: { login: 'grace' }, repository: { found: { nodes: [{ title: 'feature/login' }], pageInfo: { hasNextPage: true, endCursor: 'Mw' } } } }))

    expect(await github.options(REPOSITORY, 'token', 'branches', 'feat', null)).toEqual({ field: 'branches', next: 'Mw', options: ['feature/login'] })
    expect(calls[0].query).toMatch(/refs\(refPrefix: "refs\/heads\/", query: \$search, first: 30, after: \$after, orderBy: \{ field: TAG_COMMIT_DATE, direction: DESC \}\) \{ nodes \{ title: name \}/)
    expect(calls[0].variables).toEqual({ owner: 'example', name: 'api', search: 'feat', after: null })
  })
})

describe('the checks of a pull request of GitHub', () => {
  it('tells how long each check ran and whether the pull request requires it', () => {
    const detail = githubDetail({
      viewer: { login: 'ada' },
      repository: {
        viewerPermission: 'WRITE',
        mergeCommitAllowed: true,
        squashMergeAllowed: false,
        rebaseMergeAllowed: false,
        deleteBranchOnMerge: false,
        item: {
          id: 'PR_1',
          bodyHTML: '',
          reactionGroups: [],
          viewerSubscription: null,
          viewerCanSubscribe: true,
          participants: { nodes: [] },
          locked: false,
          viewerCanUpdate: true,
          viewerCanReact: true,
          viewerCanClose: true,
          viewerCanReopen: false,
          commits: {
            nodes: [{
              commit: {
                statusCheckRollup: {
                  state: 'FAILURE',
                  contexts: {
                    nodes: [
                      { __typename: 'CheckRun', databaseId: 7, name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/example/api/runs/7', startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:02:05Z', isRequired: true, checkSuite: { workflowRun: { workflow: { name: 'CI' } } } },
                      { __typename: 'CheckRun', databaseId: 8, name: 'skip', status: 'COMPLETED', conclusion: 'SKIPPED', startedAt: '2026-12-01T10:00:10Z', completedAt: '2026-12-01T10:00:01Z', isRequired: false },
                      { __typename: 'StatusContext', context: 'ci/legacy', state: 'SUCCESS', targetUrl: null, isRequired: false }
                    ]
                  }
                }
              }
            }]
          }
        }
      }
    }, true)

    expect(detail?.pullRequest?.checks?.checks).toEqual([
      { id: '7', name: 'lint', group: 'CI', state: 'failure', url: 'https://github.com/example/api/runs/7', duration: 125, required: true, allowFailure: false, job: true },
      { id: '8', name: 'skip', group: null, state: 'skipped', url: null, duration: 0, required: false, allowFailure: false, job: false },
      { id: null, name: 'ci/legacy', group: null, state: 'success', url: null, duration: null, required: false, allowFailure: false, job: false }
    ])
  })
})

describe('the merge of a pull request of GitHub', () => {
  /**
   * Reads the merge of a pull request of a repository the person administers.
   * @param fields What the pull request holds besides its base.
   * @returns The merge.
   */
  const mergeOf = (fields: Record<string, unknown>): unknown => githubDetail({
    viewer: { login: 'ada' },
    repository: {
      viewerPermission: 'ADMIN',
      mergeCommitAllowed: true,
      squashMergeAllowed: false,
      rebaseMergeAllowed: false,
      deleteBranchOnMerge: false,
      item: { id: 'PR_1', bodyHTML: '', reactionGroups: [], viewerSubscription: null, viewerCanSubscribe: true, participants: { nodes: [] }, locked: false, viewerCanUpdate: true, viewerCanReact: true, viewerCanClose: true, viewerCanReopen: false, viewerCanMergeAsAdmin: true, ...fields }
    }
  }, true)?.pullRequest?.merge

  it('lets an administrator merge immediately what waits for its requirements, never what holds conflicts', () => {
    expect(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' })).toMatchObject({ mergeable: false, immediate: true, queue: null })
    expect(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })).toMatchObject({ mergeable: true, immediate: false })
    expect(mergeOf({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })).toMatchObject({ immediate: false })
    expect(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', viewerCanMergeAsAdmin: false })).toMatchObject({ immediate: false })
  })

  it('tells the place of the pull request in the merge queue of its target, which even an administrator does not skip', () => {
    expect(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', isMergeQueueEnabled: true, mergeQueueEntry: { position: 2 }, mergeQueue: { entries: { totalCount: 6 } } }))
      .toMatchObject({ immediate: false, queue: { name: 'queue', position: 2, size: 6 } })
    expect(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isMergeQueueEnabled: true, mergeQueueEntry: null, mergeQueue: { entries: { totalCount: 0 } } }))
      .toMatchObject({ queue: { name: 'queue', position: null, size: 0 } })
  })
})

describe('the rights of the person on a pull request of GitHub', () => {
  /**
   * Reads the rights of the person on a pull request.
   * @param role The role of the person in the repository.
   * @param fields What the pull request tells besides.
   * @returns The rights.
   */
  const rightsOf = (role: string, fields: Record<string, unknown> = {}): unknown => githubDetail({
    viewer: { login: 'ada' },
    repository: {
      viewerPermission: role,
      mergeCommitAllowed: true,
      squashMergeAllowed: false,
      rebaseMergeAllowed: false,
      deleteBranchOnMerge: false,
      viewerCanCreateIssues: true,
      item: { id: 'PR_1', bodyHTML: '', reactionGroups: [], viewerSubscription: null, viewerCanSubscribe: true, participants: { nodes: [] }, locked: false, viewerCanUpdate: true, viewerCanReact: true, viewerCanClose: false, viewerCanReopen: false, ...fields }
    }
  }, true)?.permissions

  it('gives a reader nothing beyond what GitHub tells, and triage its own rights', () => {
    expect(rightsOf('READ')).toMatchObject({ merge: false, triage: false, lock: false, push: false, createBranch: false, revert: false, cherryPick: false, pipelines: false, labels: false, assign: false, deleteBranch: false, cancelAutoMerge: false, internal: false, createIssue: true })
    expect(rightsOf('TRIAGE', { viewerCanLabel: true, viewerCanAssign: true })).toMatchObject({ triage: true, labels: true, assign: true, lock: false, merge: false, push: false })
  })

  it('lets the author of a pull request from a fork update its branch without writing to the repository', () => {
    expect(rightsOf('READ', { viewerCanUpdateBranch: true })).toMatchObject({ push: true, merge: false, createBranch: false })
  })

  it('gives a writer the rights of pushing, merging and running the workflows, and the rest as GitHub tells', () => {
    expect(rightsOf('WRITE', { viewerCanDeleteHeadRef: true, viewerCanDisableAutoMerge: true })).toMatchObject({ merge: true, lock: true, push: true, createBranch: true, revert: true, cherryPick: true, pipelines: true, deleteBranch: true, cancelAutoMerge: true })
  })
})

describe('the page of a pull request of GitHub', () => {
  it('is read again without its merge queue when GitHub refuses its fields, and fails on any other refusal', async () => {
    const queries: string[] = []
    let refusal = 'Field \'isMergeQueueEnabled\' doesn\'t exist on type \'PullRequest\''
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const query = (JSON.parse(init.body as string) as { query: string }).query
      queries.push(query)
      return Response.json(query.includes('isMergeQueueEnabled')
        ? { errors: [{ message: refusal }] }
        : { data: { viewer: { login: 'ada' }, repository: { viewerPermission: 'WRITE', item: { id: 'PR_1', bodyHTML: '', reactionGroups: [], participants: { nodes: [] }, locked: false, viewerCanUpdate: true, viewerCanReact: true, viewerCanClose: true, viewerCanReopen: false } } } })
    }))

    expect(await github.detail(REPOSITORY, 'token', 'pullRequests', 3)).toMatchObject({ id: 'PR_1', pullRequest: { merge: { queue: null } } })
    expect(queries.filter(query => !query.includes('projectItems')).map(query => query.includes('isMergeQueueEnabled'))).toEqual([true, false])
    refusal = 'Something went wrong'
    await expect(github.detail(REPOSITORY, 'token', 'pullRequests', 3)).rejects.toThrow('Something went wrong')
  })

  it('lists the saved replies of the person by name, and tells why GitHub refuses them', async () => {
    let answer: unknown = { data: { viewer: { savedReplies: { nodes: [{ id: 'SR_2', title: 'Thanks', body: 'Thanks %cursor%!' }, { id: 'SR_1', title: 'Ask logs', body: 'Logs?' }] } } } }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(answer)))

    expect(await github.options(REPOSITORY, 'token', 'savedReplies', '', null)).toEqual({
      field: 'savedReplies',
      next: null,
      options: [
        { id: 'SR_1', name: 'Ask logs', content: 'Logs?', scope: 'personal' },
        { id: 'SR_2', name: 'Thanks', content: 'Thanks %cursor%!', scope: 'personal' }
      ]
    })
    answer = { errors: [{ type: 'INSUFFICIENT_SCOPES', message: 'The \'savedReplies\' field requires one of the following scopes: [\'read:user\']' }] }
    await expect(github.options(REPOSITORY, 'token', 'savedReplies', '', null)).rejects.toThrow('read:user')
  })

  it('reads the projects of a pull request apart, none told when the token may not read them', async () => {
    const detail = { data: { viewer: { login: 'ada' }, repository: { viewerPermission: 'WRITE', item: { id: 'PR_1', bodyHTML: '', reactionGroups: [], participants: { nodes: [] }, locked: false, viewerCanUpdate: true, viewerCanReact: true, viewerCanClose: true, viewerCanReopen: false, closingIssuesReferences: { nodes: [{ number: 12, title: 'Login fails', url: 'https://github.com/acme/api/issues/12', state: 'OPEN' }] } } } } }
    let projects: unknown = { data: { repository: { pullRequest: { projectItems: { nodes: [{ project: { title: 'Roadmap', url: 'https://github.com/orgs/acme/projects/1' }, status: { name: 'In progress' } }, { project: null, status: null }] } } } } }
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => Response.json((JSON.parse(init.body as string) as { query: string }).query.includes('projectItems') ? projects : detail)))

    expect((await github.detail(REPOSITORY, 'token', 'pullRequests', 3))?.pullRequest).toMatchObject({
      projects: [{ title: 'Roadmap', url: 'https://github.com/orgs/acme/projects/1', status: 'In progress' }],
      linkedItems: [{ id: null, link: 'closes', number: 12, title: 'Login fails', state: 'open', url: 'https://github.com/acme/api/issues/12', type: null }]
    })
    projects = { errors: [{ type: 'INSUFFICIENT_SCOPES', message: 'The \'title\' field requires one of the following scopes: [\'read:project\']' }] }
    expect((await github.detail(REPOSITORY, 'token', 'pullRequests', 3))?.pullRequest).toMatchObject({ projects: null, linkedItems: [{ number: 12 }] })
  })
})

describe('a review thread of GitHub', () => {
  it('tells a thread about a whole file from one about lines', () => {
    const thread = (subjectType: string, line: number | null): GithubReviewThreadNode => ({
      id: `PRRT_${subjectType}`,
      isResolved: false,
      isOutdated: false,
      path: 'src/a.ts',
      line,
      startLine: null,
      originalLine: line,
      originalStartLine: null,
      diffSide: 'RIGHT',
      subjectType,
      viewerCanResolve: true,
      viewerCanUnresolve: false,
      viewerCanReply: true,
      resolvedBy: null,
      comments: { nodes: [{ id: `C_${subjectType}`, author: null, body: 'x', bodyHTML: '<p>x</p>', createdAt: '2026-12-01T10:00:00Z', lastEditedAt: null, viewerCanUpdate: false, viewerCanReact: true, reactionGroups: [], diffHunk: null }] }
    })

    expect(githubReviewThread(thread('FILE', null))?.[1].position).toMatchObject({ file: true, line: null })
    expect(githubReviewThread(thread('LINE', 4))?.[1].position).toMatchObject({ file: false, line: 4 })
  })

  it('marks the comments that wait in the review of the person', () => {
    const note = (id: string, state: string): GithubReviewThreadNode['comments']['nodes'][number] => ({ id, author: null, body: 'x', bodyHTML: '<p>x</p>', createdAt: '2026-12-01T10:00:00Z', lastEditedAt: null, viewerCanUpdate: true, viewerCanReact: true, reactionGroups: [], diffHunk: null, state })
    const thread: GithubReviewThreadNode = {
      id: 'PRRT_1',
      isResolved: false,
      isOutdated: false,
      path: 'src/a.ts',
      line: 4,
      startLine: null,
      originalLine: 4,
      originalStartLine: null,
      diffSide: 'RIGHT',
      subjectType: 'LINE',
      viewerCanResolve: true,
      viewerCanUnresolve: false,
      viewerCanReply: true,
      resolvedBy: null,
      comments: { nodes: [note('C_1', 'SUBMITTED'), note('C_2', 'PENDING')] }
    }

    expect(githubReviewThread(thread)?.[1].notes.map(entry => [entry.id, entry.pending])).toEqual([['C_1', false], ['C_2', true]])
  })
})

describe('a pull request of GitHub closed without being merged', () => {
  /**
   * Reads the detail of a pull request with the fields given.
   * @param fields What the pull request holds besides what every one does.
   * @returns The part only a pull request has.
   */
  function detailOf (fields: Record<string, unknown>): NonNullable<ReturnType<typeof githubDetail>>['pullRequest'] {
    return githubDetail({
      viewer: { login: 'ada' },
      repository: {
        viewerPermission: 'WRITE',
        mergeCommitAllowed: true,
        squashMergeAllowed: false,
        rebaseMergeAllowed: false,
        deleteBranchOnMerge: false,
        item: { id: 'PR_1', bodyHTML: '', reactionGroups: [], viewerSubscription: null, viewerCanSubscribe: true, participants: { nodes: [] }, locked: false, viewerCanUpdate: true, viewerCanReact: true, viewerCanClose: true, viewerCanReopen: true, commits: { nodes: [] }, ...fields }
      }
    }, true)?.pullRequest ?? null
  }

  it('tells who closed it, when, and whether its branch still exists, from a fork or not', () => {
    const closed = detailOf({ closedAt: '2026-12-15T01:54:22Z', mergedAt: null, headRef: null, isCrossRepository: true, closedEvents: { nodes: [{ actor: user('grace') }] } })

    expect(closed?.closed).toEqual({ by: { username: 'grace', name: 'GRACE', avatarUrl: 'https://avatars.example.dev/grace', url: 'https://github.com/grace' }, at: '2026-12-15T01:54:22Z', sourceBranchExists: false })
    expect(closed?.fromFork).toBe(true)
  })

  it('tells no closer when GitHub gives no event of the closing, the branch kept', () => {
    expect(detailOf({ closedAt: '2026-12-15T01:54:22Z', mergedAt: null, headRef: { name: 'feature' }, isCrossRepository: false, closedEvents: { nodes: [] } })?.closed)
      .toEqual({ by: null, at: '2026-12-15T01:54:22Z', sourceBranchExists: true })
  })

  it('tells nothing of a closing once the pull request is merged or while it is open', () => {
    expect(detailOf({ closedAt: '2026-12-15T01:54:22Z', mergedAt: '2026-12-15T01:54:22Z', headRef: { name: 'feature' }, isCrossRepository: false })?.closed).toBeNull()
    expect(detailOf({ closedAt: null, headRef: { name: 'feature' }, isCrossRepository: false })).toMatchObject({ closed: null, fromFork: false })
  })
})

describe('the review of the person on a pull request of GitHub', () => {
  it('lists the comments of the pending review of the person only, with where each stands', () => {
    interface Comment { id: string, body: string, path: string | null, line: number | null, subjectType: string, replyTo: { id: string } | null }
    const review = (login: string, comments: Comment[]): { author: { login: string, name: string, avatarUrl: string, url: string }, comments: { totalCount: number, nodes: Comment[] } } => ({
      author: { login, name: login.toUpperCase(), avatarUrl: `https://avatars.example.dev/${login}`, url: `https://github.com/${login}` },
      comments: { totalCount: comments.length, nodes: comments }
    })
    const detailOf = (nodes: ReturnType<typeof review>[]): ReturnType<typeof githubDetail> => githubDetail({
      viewer: { login: 'ada' },
      repository: {
        viewerPermission: 'WRITE',
        mergeCommitAllowed: true,
        squashMergeAllowed: false,
        rebaseMergeAllowed: false,
        deleteBranchOnMerge: false,
        item: {
          id: 'PR_1',
          bodyHTML: '',
          reactionGroups: [],
          viewerSubscription: null,
          viewerCanSubscribe: true,
          participants: { nodes: [] },
          locked: false,
          viewerCanUpdate: true,
          viewerCanReact: true,
          viewerCanClose: true,
          viewerCanReopen: false,
          commits: { nodes: [] },
          pendingReviews: { nodes }
        }
      }
    }, true)
    const grace = review('grace', [{ id: 'PRRC_9', body: 'Not mine', path: 'src/a.ts', line: 1, subjectType: 'LINE', replyTo: null }])
    const detail = detailOf([
      review('ada', [
        { id: 'PRRC_1', body: 'On a line', path: 'src/a.ts', line: 4, subjectType: 'LINE', replyTo: null },
        { id: 'PRRC_2', body: 'On the file', path: 'src/b.ts', line: null, subjectType: 'FILE', replyTo: null },
        { id: 'PRRC_3', body: 'A reply', path: 'src/a.ts', line: 4, subjectType: 'LINE', replyTo: { id: 'PRRC_0' } }
      ]),
      grace
    ])

    expect(detailOf([grace])?.pullRequest).toMatchObject({ reviewing: false, pendingComments: 0 })
    expect(detailOf([review('ada', []), grace])?.pullRequest).toMatchObject({ reviewing: true, pendingComments: 0 })
    const ada = { username: 'ada', name: 'ADA', avatarUrl: 'https://avatars.example.dev/ada', url: 'https://github.com/ada' }
    expect(detail?.pullRequest?.reviewing).toBe(true)
    expect(detail?.pullRequest?.pendingComments).toBe(3)
    expect(detail?.pullRequest?.pending).toEqual([
      { id: 'PRRC_1', author: ada, body: 'On a line', path: 'src/a.ts', file: false, line: 4, side: null, reply: false, discussionId: null },
      { id: 'PRRC_2', author: ada, body: 'On the file', path: 'src/b.ts', file: true, line: null, side: null, reply: false, discussionId: null },
      { id: 'PRRC_3', author: ada, body: 'A reply', path: 'src/a.ts', file: false, line: 4, side: null, reply: true, discussionId: null }
    ])
  })
})

describe('a comment of the timeline of GitHub', () => {
  it('tells whether the person may react to it, as a discussion that takes no reply', () => {
    const comment = { id: 'IC_1', author: null, body: 'Why?', bodyHTML: '<p>Why?</p>', createdAt: '2026-12-01T10:00:00Z', lastEditedAt: null, viewerCanUpdate: false, reactionGroups: [] }

    const locked = githubTimelineEvent({ __typename: 'IssueComment', ...comment, viewerCanReact: false }, new Map())
    const open = githubTimelineEvent({ __typename: 'IssueComment', ...comment, viewerCanReact: true }, new Map())

    expect(locked).toMatchObject({ type: 'discussion', discussion: { canReply: false, notes: [{ id: 'IC_1', canReact: false }] } })
    expect(open).toMatchObject({ discussion: { notes: [{ canReact: true }] } })
  })

  it('tells who changed it last, why it is hidden, and whether the person may hide it or show it again', () => {
    const comment = { __typename: 'IssueComment', id: 'IC_1', author: null, body: 'Why?', bodyHTML: '<p>Why?</p>', createdAt: '2026-12-01T10:00:00Z', lastEditedAt: null, viewerCanUpdate: false, viewerCanReact: true, reactionGroups: [] }

    const shown = githubTimelineEvent({ ...comment, isMinimized: false, minimizedReason: null, viewerCanMinimize: true, viewerCanUnminimize: false }, new Map())
    const hidden = githubTimelineEvent({ ...comment, lastEditedAt: '2026-12-02T10:00:00Z', editor: user('ada') as never, isMinimized: true, minimizedReason: 'off-topic', viewerCanMinimize: true, viewerCanUnminimize: true }, new Map())

    expect(shown).toMatchObject({ discussion: { notes: [{ edited: null, hidden: null, canHide: true, canUnhide: false, canDelete: false }] } })
    expect(githubTimelineEvent({ ...comment, viewerCanDelete: true }, new Map())).toMatchObject({ discussion: { notes: [{ canEdit: false, canDelete: true }] } })
    expect(hidden).toMatchObject({ discussion: { notes: [{ edited: { at: '2026-12-02T10:00:00Z', by: { username: 'ada' }, versions: true }, hidden: { reason: 'offTopic' }, canHide: false, canUnhide: true }] } })
    expect(githubTimelineEvent({ ...comment, isMinimized: true, minimizedReason: 'something-new' }, new Map())).toMatchObject({ discussion: { notes: [{ hidden: { reason: null } }] } })
  })
})

describe('the versions of a comment of GitHub', () => {
  it('reads them the last first, a deleted one without its text', async () => {
    const variables: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      variables.push((JSON.parse(init.body as string) as { variables: unknown }).variables)
      return Response.json({ data: { node: { userContentEdits: { nodes: [
        { editedAt: '2026-12-01T10:00:00Z', deletedAt: null, diff: 'First', editor: user('ada') },
        { editedAt: '2026-12-03T10:00:00Z', deletedAt: '2026-12-04T10:00:00Z', diff: 'Secret', editor: null },
        { editedAt: '2026-12-02T10:00:00Z', deletedAt: null, diff: 'Second', editor: user('grace') }
      ] } } } })
    }))

    expect(await github.noteVersions(REPOSITORY, 'token', 'IC_1')).toEqual([
      { editor: null, at: '2026-12-03T10:00:00Z', body: null },
      { editor: { username: 'grace', name: 'GRACE', avatarUrl: 'https://avatars.example.dev/grace', url: 'https://github.com/grace' }, at: '2026-12-02T10:00:00Z', body: 'Second' },
      { editor: { username: 'ada', name: 'ADA', avatarUrl: 'https://avatars.example.dev/ada', url: 'https://github.com/ada' }, at: '2026-12-01T10:00:00Z', body: 'First' }
    ])
    expect(variables).toEqual([{ id: 'IC_1' }])
  })
})

describe('the pull requests holding a commit on GitHub', () => {
  it('gives the open ones first, then the merged ones, and none for a commit GitHub does not know', async () => {
    const variables: unknown[] = []
    let object: unknown = { associatedPullRequests: { nodes: [{ number: 4, state: 'CLOSED' }, { number: 5, state: 'MERGED' }, { number: 6, state: 'OPEN' }] } }
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      variables.push((JSON.parse(init.body as string) as { variables: unknown }).variables)
      return Response.json({ data: { repository: { object } } })
    }))

    expect(await github.commitRequests(REPOSITORY, 'token', '4b2ffcb4')).toEqual([6, 5, 4])
    object = null
    expect(await github.commitRequests(REPOSITORY, 'token', 'abcdef')).toEqual([])
    expect(variables[0]).toEqual({ owner: 'example', name: 'api', sha: '4b2ffcb4' })
  })
})

describe('an issue opened on GitHub', () => {
  it('opens the issue in the repository read first, and gives its number and address', async () => {
    const bodies: { query: string, variables: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { query: string, variables: Record<string, unknown> }
      bodies.push(body)
      return Response.json(body.query.startsWith('mutation')
        ? { data: { result: { issue: { number: 12, url: 'https://github.com/example/api/issues/12' } } } }
        : { data: { repository: { id: 'R_1' } } })
    }))

    const input: ForgeIssueInput = { title: 'Broken link', body: '> quote', type: '', confidential: false, assignees: [], labels: [], milestone: null, startDate: null, dueDate: null, weight: null, healthStatus: null, status: null, iteration: null, parent: null, linkedItems: { ids: [], type: 'related' }, contacts: [], projects: [], customFields: [], template: null }
    expect(await github.createIssue(REPOSITORY, 'token', input)).toEqual({ number: 12, url: 'https://github.com/example/api/issues/12' })
    expect(bodies.map(body => body.variables)).toEqual([{ owner: 'example', name: 'api', milestone: '', milestoned: false }, { input: { repositoryId: 'R_1', title: 'Broken link', body: '> quote' } }])
  })
})

describe('a person of GitHub', () => {
  it('tells who the person is', async () => {
    const variables: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      variables.push((JSON.parse(init.body as string) as { variables: unknown }).variables)
      return Response.json({ data: { user: { ...user('grace'), bio: 'Compilers', company: 'Acme', location: 'Paris', pronouns: 'she/her', status: { message: 'On leave' } } } })
    }))

    expect(await github.user(REPOSITORY, 'token', 'grace')).toEqual({
      username: 'grace',
      name: 'GRACE',
      avatarUrl: 'https://avatars.example.dev/grace',
      url: 'https://github.com/grace',
      bio: 'Compilers',
      work: 'Acme',
      location: 'Paris',
      pronouns: 'she/her',
      status: 'On leave'
    })
    expect(variables).toEqual([{ login: 'grace' }])
  })

  it('tells of no person when GitHub knows none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { user: null }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a User' }] })))

    expect(await github.user(REPOSITORY, 'token', 'ghost')).toBeNull()
  })
})

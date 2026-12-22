import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgeAction, ForgeItemDetail } from '@appsys-sas/devtool-shared'
import { gitlabAct, gitlabPipelineAct } from '../../src/forge/gitlab/actions.js'
import { githubAct, githubPipelineAct } from '../../src/forge/github/actions.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/api', webUrl: 'https://github.com/acme/api' }
const PROJECT = 'https://gitlab.example.dev/api/v4/projects/team%2Fapi'
const SHA = 'abcdef0123456789abcdef0123456789abcdef01'

/** A call made to a forge: its method, its address and what was sent. */
interface Call {
  method: string
  url: string
  body: Record<string, unknown> | null
}

vi.mock('node:timers/promises', () => ({
  setTimeout: async (time: number) => {
    if (vi.isFakeTimers()) {
      vi.setSystemTime(Date.now() + time)
    }
  }
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/**
 * Answers each call with the answer of the first route its method and address hold, and keeps the calls made.
 * @param routes The answers, by `<method> <part of the address>`, a GraphQL call routed by the name of its mutation.
 * @returns The calls made, in order.
 */
function answer (routes: Record<string, (call: Call) => Response>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    const call = { method: init.method ?? 'GET', url, body }
    calls.push(call)
    const mutation = typeof body?.query === 'string' ? /result: (\w+)/.exec(body.query)?.[1] : undefined
    const key = Object.keys(routes).find(route => {
      const [method, part] = route.split(' ')
      return method === call.method && (part === mutation || url.includes(part))
    })
    return key ? routes[key](call) : new Response('{}', { status: 404 })
  }))
  return calls
}

/** Answers a GraphQL mutation of GitLab that went through. */
const gitlabDone = (): Response => Response.json({ data: { result: { errors: [] } } })
/** Answers a GraphQL mutation of GitHub that went through. */
const githubDone = (): Response => Response.json({ data: { result: { clientMutationId: null } } })

const merged: NonNullable<ForgeItemDetail['pullRequest']>['merged'] = { by: null, at: '2026-12-17T10:00:00Z', commit: SHA, squashed: false, sourceBranchExists: true, closedIssues: [], cherryPickable: true }
const detail = (pullRequest: Partial<NonNullable<ForgeItemDetail['pullRequest']>> | null = {}): Pick<ForgeItemDetail, 'id' | 'pullRequest'> => ({
  id: 'gid://gitlab/MergeRequest/1',
  pullRequest: pullRequest === null ? null : { head: SHA, merged: null, ...pullRequest } as NonNullable<ForgeItemDetail['pullRequest']>
})
const comment = (changes: Partial<Extract<ForgeAction, { type: 'comment' }>>): ForgeAction => ({ type: 'comment', body: 'text', internal: false, discussionId: null, thread: false, pending: false, resolve: null, ...changes })

describe('the comments of GitLab', () => {
  it('starts a thread, or writes a plain comment', async () => {
    const calls = answer({ 'POST createDiscussion': gitlabDone, 'POST createNote': gitlabDone })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), comment({ thread: true }))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), comment({ thread: false }))

    expect(calls.map(call => /result: (\w+)/.exec(String(call.body?.query))?.[1])).toEqual(['createDiscussion', 'createNote'])
  })

  it('replies then resolves the thread, or keeps the reply in the review with the thread to resolve on submit', async () => {
    const discussionId = 'gid://gitlab/Discussion/0123abcd'
    const calls = answer({ 'POST createNote': gitlabDone, 'POST discussionToggleResolve': gitlabDone, 'POST draft_notes': () => Response.json({ id: 1 }) })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), comment({ discussionId, resolve: true }))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), comment({ discussionId, resolve: true, pending: true }))

    expect(calls[1].body?.variables).toEqual({ input: { id: discussionId, resolve: true } })
    expect(calls[2]).toMatchObject({ method: 'POST', url: `${PROJECT}/merge_requests/3/draft_notes`, body: { note: 'text', in_reply_to_discussion_id: '0123abcd', resolve_discussion: true } })
    expect(calls).toHaveLength(3)
  })

  it('refuses to reopen a thread with a reply that waits in the review', async () => {
    const calls = answer({})

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), comment({ discussionId: 'gid://gitlab/Discussion/0123abcd', pending: true, resolve: false }))).rejects.toThrow('only with a reply sent now')
    expect(calls).toEqual([])
  })

  it('refuses a review on an issue', async () => {
    answer({})

    await expect(gitlabAct(GITLAB, 'token', 'issues', 3, detail(null), comment({ pending: true }))).rejects.toThrow('only on a merge request')
  })
})

describe('the changes of a merged merge request of GitLab', () => {
  it('reverts them straight onto a branch', async () => {
    const calls = answer({ 'POST /revert': () => Response.json({ id: 'b'.repeat(40) }) })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'revert', branch: 'main', newRequest: null })

    expect(calls).toEqual([{ method: 'POST', url: `${PROJECT}/repository/commits/${SHA}/revert`, body: { branch: 'main' } }])
  })

  it('picks them onto a new branch with a new merge request into the branch chosen', async () => {
    const calls = answer({
      'GET merge_requests/3': () => Response.json({ title: 'Add login', description: 'Adds the login page' }),
      'POST repository/branches': () => Response.json({}),
      'POST /cherry_pick': () => Response.json({}),
      'POST merge_requests': () => Response.json({ iid: 4 })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'cherryPick', branch: 'release', newRequest: { title: ' ', draft: false, copyDescription: false } })

    expect(calls.map(call => [call.method, call.url.replace(`${PROJECT}/`, ''), call.body])).toEqual([
      ['GET', 'merge_requests/3', null],
      ['POST', 'repository/branches', { branch: 'cherry-pick-abcdef01', ref: 'release' }],
      ['POST', `repository/commits/${SHA}/cherry_pick`, { branch: 'cherry-pick-abcdef01' }],
      ['POST', 'merge_requests', { source_branch: 'cherry-pick-abcdef01', target_branch: 'release', title: 'Add login', description: 'Picks the changes of !3', remove_source_branch: true }]
    ])
  })

  it('opens the new merge request with the title chosen, as a draft, with the description of the one picked', async () => {
    const calls = answer({
      'GET merge_requests/3': () => Response.json({ title: 'Add login', description: 'Adds the login page' }),
      'POST repository/branches': () => Response.json({}),
      'POST /cherry_pick': () => Response.json({}),
      'POST merge_requests': () => Response.json({ iid: 4 })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'cherryPick', branch: 'release', newRequest: { title: 'Login on release', draft: true, copyDescription: true } })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'cherryPick', branch: 'release', newRequest: { title: 'Draft: kept', draft: true, copyDescription: false } })

    const opened = calls.filter(call => call.method === 'POST' && call.url.endsWith('/merge_requests')).map(call => call.body)
    expect(opened).toMatchObject([
      { title: 'Draft: Login on release', description: 'Adds the login page' },
      { title: 'Draft: kept', description: 'Picks the changes of !3' }
    ])
  })

  it('deletes the new branch again when the changes do not apply', async () => {
    const calls = answer({
      'GET merge_requests/3': () => Response.json({ title: 'Add login' }),
      'POST repository/branches': () => Response.json({}),
      'POST /revert': () => Response.json({ message: 'Commit revert failed', error_code: 'conflict' }, { status: 400 }),
      'DELETE repository/branches': () => new Response(null, { status: 204 })
    })

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'revert', branch: 'main', newRequest: { title: '', draft: false, copyDescription: false } })).rejects.toThrow('Commit revert failed')

    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${PROJECT}/repository/branches/revert-abcdef01` })
    expect(calls.some(call => call.url.endsWith('/merge_requests') && call.method === 'POST')).toBe(false)
  })

  it('refuses to pick the changes of a merge request not merged', async () => {
    answer({})

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'revert', branch: 'main', newRequest: null })).rejects.toThrow('merged merge request')
  })

  it('deletes the source branch, or makes it again at the last commit', async () => {
    const calls = answer({
      'GET merge_requests/3': () => Response.json({ source_branch: 'feature/login', sha: SHA, source_project_id: 7, target_project_id: 7 }),
      'DELETE repository/branches': () => new Response(null, { status: 204 }),
      'POST repository/branches': () => Response.json({})
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'sourceBranch', exists: false })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'sourceBranch', exists: true })

    expect(calls[1]).toMatchObject({ method: 'DELETE', url: `${PROJECT}/repository/branches/feature%2Flogin` })
    expect(calls[3]).toMatchObject({ method: 'POST', body: { branch: 'feature/login', ref: SHA } })
  })

  it('leaves the source branch of a fork alone', async () => {
    const calls = answer({ 'GET merge_requests/3': () => Response.json({ source_branch: 'main', sha: SHA, source_project_id: 9, target_project_id: 7 }) })

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'sourceBranch', exists: false })).rejects.toThrow('fork')

    expect(calls.map(call => call.method)).toEqual(['GET'])
  })
})

describe('the comments and merged pull requests of GitHub', () => {
  it('refuses a thread or a review comment about the pull request itself', async () => {
    answer({})

    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ thread: true }))).rejects.toThrow('only on the code')
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ pending: true }))).rejects.toThrow('only on the code')
  })

  it('replies to a thread in the review of the person, or replies now then resolves the thread', async () => {
    const calls = answer({
      'POST graphql': call => (String(call.body?.query).includes('reviews(states: PENDING')
        ? Response.json({ data: { viewer: { login: 'ada' }, repository: { pullRequest: { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'ada' } }] } } } } })
        : githubDone())
    })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ discussionId: 'PRRT_1', pending: true }))
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ discussionId: 'PRRT_1', resolve: true }))

    const mutations = calls.filter(call => String(call.body?.query).startsWith('mutation'))
    expect(mutations.map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['addPullRequestReviewThreadReply', { input: { pullRequestReviewThreadId: 'PRRT_1', body: 'text', pullRequestReviewId: 'PRR_1' } }],
      ['addPullRequestReviewThreadReply', { input: { pullRequestReviewThreadId: 'PRRT_1', body: 'text' } }],
      ['resolveReviewThread', { input: { threadId: 'PRRT_1' } }]
    ])
  })

  it('refuses to resolve a thread with a reply that waits in the review', async () => {
    const calls = answer({ 'POST graphql': githubDone })

    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ discussionId: 'PRRT_1', pending: true, resolve: true }))).rejects.toThrow('only with a reply sent now')
    expect(calls).toEqual([])
  })

  it('reverts a pull request through a new pull request only, and picks no changes', async () => {
    const calls = answer({ 'POST graphql': githubDone })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'revert', branch: 'main', newRequest: { title: 'Revert the login', draft: true, copyDescription: false } })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'revert', branch: 'main', newRequest: { title: ' ', draft: false, copyDescription: false } })

    expect(calls.map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['revertPullRequest', { input: { pullRequestId: 'gid://gitlab/MergeRequest/1', draft: true, title: 'Revert the login' } }],
      ['revertPullRequest', { input: { pullRequestId: 'gid://gitlab/MergeRequest/1', draft: false } }]
    ])
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'revert', branch: 'main', newRequest: null })).rejects.toThrow('new pull request')
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'cherryPick', branch: 'main', newRequest: { title: '', draft: false, copyDescription: false } })).rejects.toThrow('cannot pick')
  })

  it('deletes the head branch, or restores it at its last commit', async () => {
    const calls = answer({
      'GET pulls/3': () => Response.json({ head: { ref: 'feature/login', sha: SHA, repo: { full_name: 'acme/api' } }, base: { repo: { full_name: 'acme/api' } } }),
      'DELETE git/refs': () => new Response(null, { status: 204 }),
      'POST git/refs': () => Response.json({})
    })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'sourceBranch', exists: false })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ merged }), { type: 'sourceBranch', exists: true })

    expect(calls[1]).toMatchObject({ method: 'DELETE', url: 'https://api.github.com/repos/acme/api/git/refs/heads/feature/login' })
    expect(calls[3]).toMatchObject({ method: 'POST', url: 'https://api.github.com/repos/acme/api/git/refs', body: { ref: 'refs/heads/feature/login', sha: SHA } })
  })

  it('leaves the head branch of a fork, or of a fork deleted since, alone', async () => {
    const forked = { head: { ref: 'main', sha: SHA, repo: { full_name: 'someone/api' } }, base: { repo: { full_name: 'acme/api' } } }
    const answers = [forked, { ...forked, head: { ...forked.head, repo: null } }]
    const calls = answer({ 'GET pulls/3': () => Response.json(answers.shift()) })

    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'sourceBranch', exists: false })).rejects.toThrow('fork')
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'sourceBranch', exists: true })).rejects.toThrow('fork')

    expect(calls.map(call => call.method)).toEqual(['GET', 'GET'])
  })
})

describe('the code suggestions of a merge request', () => {
  it('applies the suggestions asked for in one commit on GitLab, and refuses them elsewhere', async () => {
    const calls = answer({ 'PUT suggestions/batch_apply': () => Response.json([]) })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'applySuggestions', ids: ['5', '6'], message: 'Apply the review' })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'applySuggestions', ids: ['7'], message: null })

    expect(calls).toEqual([
      { method: 'PUT', url: 'https://gitlab.example.dev/api/v4/suggestions/batch_apply', body: { ids: [5, 6], commit_message: 'Apply the review' } },
      { method: 'PUT', url: 'https://gitlab.example.dev/api/v4/suggestions/batch_apply', body: { ids: [7] } }
    ])
    await expect(gitlabAct(GITLAB, 'token', 'issues', 3, detail(null), { type: 'applySuggestions', ids: ['5'], message: null })).rejects.toThrow('merge request only')
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'applySuggestions', ids: [], message: null })).rejects.toThrow('merge request only')
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'applySuggestions', ids: ['5'], message: null })).rejects.toThrow('from its own page')
    expect(calls).toHaveLength(2)
  })
})

describe('a comment on a whole file of a pull request', () => {
  it('places it on the file on GitLab, at once or in the review', async () => {
    const calls = answer({
      'POST graphql': () => Response.json({ data: { project: { mergeRequest: { diffRefs: { baseSha: 'b', startSha: 's', headSha: 'h' } } } } }),
      'POST draft_notes': () => Response.json({ id: 1 }),
      'POST discussions': () => Response.json({ id: 'd' })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'fileComment', path: 'src/new.ts', oldPath: 'src/old.ts', body: 'Split it', pending: false })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'fileComment', path: 'src/a.ts', oldPath: null, body: 'Later', pending: true })

    const position = { position_type: 'file', base_sha: 'b', start_sha: 's', head_sha: 'h' }
    expect(calls.filter(call => call.url.startsWith(PROJECT)).map(call => [call.url.replace(`${PROJECT}/`, ''), call.body])).toEqual([
      ['merge_requests/3/discussions', { body: 'Split it', position: { ...position, old_path: 'src/old.ts', new_path: 'src/new.ts' } }],
      ['merge_requests/3/draft_notes', { note: 'Later', position: { ...position, old_path: 'src/a.ts', new_path: 'src/a.ts' } }]
    ])
    await expect(gitlabAct(GITLAB, 'token', 'issues', 3, detail(null), { type: 'fileComment', path: 'a', oldPath: null, body: 'x', pending: false })).rejects.toThrow('only the code of a merge request')
  })

  it('places it on the file on GitHub, at once at the last commit or in the review of the person', async () => {
    const calls = answer({
      'POST pulls/3/comments': () => Response.json({ id: 1 }),
      'POST graphql': call => (String(call.body?.query).includes('reviews(states: PENDING')
        ? Response.json({ data: { viewer: { login: 'ada' }, repository: { pullRequest: { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'ada' } }] } } } } })
        : githubDone())
    })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'fileComment', path: 'src/a.ts', oldPath: null, body: 'Split it', pending: false })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'fileComment', path: 'src/a.ts', oldPath: null, body: 'Later', pending: true })

    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.github.com/repos/acme/api/pulls/3/comments', body: { body: 'Split it', commit_id: SHA, path: 'src/a.ts', subject_type: 'file' } })
    const mutation = calls.find(call => String(call.body?.query).startsWith('mutation'))
    expect(mutation?.body?.variables).toEqual({ input: { pullRequestReviewId: 'PRR_1', path: 'src/a.ts', subjectType: 'FILE', body: 'Later' } })
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ head: null }), { type: 'fileComment', path: 'a', oldPath: null, body: 'x', pending: false })).rejects.toThrow('last commit')
  })
})

describe('the comments on lines of GitHub', () => {
  const HEAD = '0123456789abcdef0123456789abcdef01234567'
  const target = { path: 'config.yml', oldPath: null, side: 'new' as const, end: { line: 130, other: 125, unchanged: true }, start: null, commit: HEAD }
  /**
   * Answers the query of the pending reviews of the person on GitHub.
   * @param ids The identifiers of the pending reviews of the person.
   * @returns The answer.
   */
  const pendingReviews = (ids: string[]): Response => Response.json({ data: { viewer: { login: 'ada' }, repository: { pullRequest: { reviews: { nodes: ids.map(id => ({ id, author: { login: 'ada' } })) } } } } })
  /**
   * Names the GraphQL mutation of a call.
   * @param call The call.
   * @returns The name, null for a query.
   */
  const mutationOf = (call: Call): string | null => /result: (\w+)/.exec(String(call.body?.query))?.[1] ?? null

  it('sends a comment at once on the commit whose files it was written on', async () => {
    const calls = answer({ 'POST addPullRequestReview': githubDone })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'codeComment', target, body: 'Why?', pending: false })

    expect(calls[0].body?.variables).toEqual({ input: { pullRequestId: 'gid://gitlab/MergeRequest/1', commitOID: HEAD, event: 'COMMENT', threads: [{ path: 'config.yml', line: 130, side: 'RIGHT', body: 'Why?' }] } })
  })

  it('adds a comment to the review waiting, without starting another', async () => {
    const calls = answer({ 'POST addPullRequestReviewThread': githubDone, 'POST graphql': () => pendingReviews(['PRR_1']) })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'codeComment', target, body: 'Later', pending: true })

    expect(calls.map(mutationOf)).toEqual([null, 'addPullRequestReviewThread'])
    expect(calls[1].body?.variables).toEqual({ input: { pullRequestReviewId: 'PRR_1', path: 'config.yml', line: 130, side: 'RIGHT', body: 'Later' } })
  })

  it('adds a comment to the review read with the pull request without asking GitHub, asking only when GitHub refuses it', async () => {
    const calls = answer({ 'POST addPullRequestReviewThread': githubDone, 'POST graphql': () => pendingReviews(['PRR_1']) })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ pendingReviewId: 'PRR_1' }), { type: 'codeComment', target, body: 'Later', pending: true })
    expect(calls.map(mutationOf)).toEqual(['addPullRequestReviewThread'])

    const stale = answer({
      'POST addPullRequestReviewThread': call => ((call.body?.variables as { input: { pullRequestReviewId: string } }).input.pullRequestReviewId === 'PRR_OLD' ? Response.json({ errors: [{ message: 'Could not resolve to a node' }] }) : githubDone()),
      'POST graphql': () => pendingReviews(['PRR_1'])
    })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail({ pendingReviewId: 'PRR_OLD' }), { type: 'codeComment', target, body: 'Later', pending: true })
    expect(stale.map(mutationOf)).toEqual(['addPullRequestReviewThread', null, 'addPullRequestReviewThread'])
  })

  it('deletes the review it started when GitHub refuses the comment, so that no empty review is left', async () => {
    const calls = answer({
      'POST addPullRequestReviewThread': () => Response.json({ errors: [{ message: 'Line could not be resolved' }] }),
      'POST deletePullRequestReview': githubDone,
      'POST addPullRequestReview': () => Response.json({ data: { result: { pullRequestReview: { id: 'PRR_2' } } } }),
      'POST graphql': () => pendingReviews([])
    })

    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'codeComment', target, body: 'Later', pending: true })).rejects.toThrow('Line could not be resolved')

    expect(calls.map(mutationOf)).toEqual([null, 'addPullRequestReview', 'addPullRequestReviewThread', 'deletePullRequestReview'])
    expect(calls[1].body?.variables).toEqual({ input: { pullRequestId: 'gid://gitlab/MergeRequest/1', commitOID: HEAD } })
    expect(calls[3].body?.variables).toEqual({ input: { pullRequestReviewId: 'PRR_2' } })
  })

  it('tells when the review started for a refused comment could not be deleted either', async () => {
    answer({
      'POST addPullRequestReviewThreadReply': () => Response.json({ errors: [{ message: 'Thread is outdated' }] }),
      'POST deletePullRequestReview': () => Response.json({ errors: [{ message: 'Forbidden' }] }),
      'POST addPullRequestReview': () => Response.json({ data: { result: { pullRequestReview: { id: 'PRR_3' } } } }),
      'POST graphql': () => pendingReviews([])
    })

    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), comment({ discussionId: 'PRRT_1', pending: true }))).rejects.toThrow(/Thread is outdated.*could not be deleted: .*Forbidden/)
  })
})

describe('the files viewed of a pull request', () => {
  it('marks a file viewed or not on GitHub, and leaves GitLab, which keeps no such mark, to the devtool', async () => {
    const calls = answer({ 'POST graphql': githubDone })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'viewFile', path: 'src/a.ts', viewed: true })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'viewFile', path: 'src/a.ts', viewed: false })

    expect(calls.map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['markFileAsViewed', { input: { pullRequestId: 'gid://gitlab/MergeRequest/1', path: 'src/a.ts' } }],
      ['unmarkFileAsViewed', { input: { pullRequestId: 'gid://gitlab/MergeRequest/1', path: 'src/a.ts' } }]
    ])
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'viewFile', path: 'src/a.ts', viewed: true })).rejects.toThrow('in the browser')
  })
})

/**
 * Tells whether a call changes something on a forge.
 * @param call The call.
 * @returns False for a call that only reads.
 */
const writes = (call: Call): boolean => (typeof call.body?.query === 'string' ? call.body.query.startsWith('mutation') : call.method !== 'GET')

describe('the edition of a comment', () => {
  const editNote = (noteId: string, base: string): ForgeAction => ({ type: 'editNote', noteId, body: 'Better', base })

  it('writes the new text while the comment still holds the one it replaces', async () => {
    const github = answer({ 'POST graphql': call => (writes(call) ? githubDone() : Response.json({ data: { node: { body: 'Good' } } })) })
    for (const id of ['IC_1', 'PRRC_1', 'PRR_1']) {
      await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), editNote(id, 'Good'))
    }
    expect(github.filter(writes).map(call => call.body?.variables)).toEqual([
      { input: { id: 'IC_1', body: 'Better' } },
      { input: { pullRequestReviewCommentId: 'PRRC_1', body: 'Better' } },
      { input: { pullRequestReviewId: 'PRR_1', body: 'Better' } }
    ])

    const gitlab = answer({ 'POST updateNote': gitlabDone, 'POST graphql': () => Response.json({ data: { note: { body: 'Good' } } }) })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), editNote('gid://gitlab/Note/1', 'Good'))
    expect(gitlab.filter(writes).map(call => call.body?.variables)).toEqual([{ input: { id: 'gid://gitlab/Note/1', body: 'Better' } }])
  })

  it('writes nothing over a comment changed or gone since it was read', async () => {
    for (const note of [{ body: 'Changed' }, null]) {
      const calls = answer({ 'POST graphql': () => Response.json({ data: { node: note, note } }), 'GET draft_notes/5': () => Response.json({ id: 5, note: 'Changed' }) })

      await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), editNote('IC_1', 'Good'))).rejects.toThrow('changed since it was read')
      await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'editPending', id: 'PRRC_1', body: 'Better', base: 'Good' })).rejects.toThrow('changed since it was read')
      await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), editNote('gid://gitlab/Note/1', 'Good'))).rejects.toThrow('changed since it was read')
      await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'editPending', id: '5', body: 'Better', base: 'Good' })).rejects.toThrow('changed since it was read')

      expect(calls.filter(writes)).toEqual([])
    }
  })
})

describe('the comments waiting in the review of the person', () => {
  it('changes or deletes a draft note on GitLab', async () => {
    const calls = answer({ 'GET draft_notes/5': () => Response.json({ id: 5, note: 'Good' }), 'PUT draft_notes': () => Response.json({ id: 5 }), 'DELETE draft_notes': () => new Response(null, { status: 204 }) })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'editPending', id: '5', body: 'Better', base: 'Good' })
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'deletePending', id: '5' })

    expect(calls.map(call => [call.method, call.url, call.body])).toEqual([
      ['GET', `${PROJECT}/merge_requests/3/draft_notes/5`, null],
      ['PUT', `${PROJECT}/merge_requests/3/draft_notes/5`, { note: 'Better' }],
      ['DELETE', `${PROJECT}/merge_requests/3/draft_notes/5`, null]
    ])
  })

  it('links work items to a merge request by their numbers, refuses an unknown one, and removes a link', async () => {
    const calls = answer({
      'POST mergeRequestCreateWorkItemRelations': gitlabDone,
      'POST mergeRequestDestroyWorkItemRelations': gitlabDone,
      'POST api/graphql': () => Response.json({ data: { project: { workItems: { nodes: [{ id: 'gid://gitlab/WorkItem/7', iid: '12' }, { id: 'gid://gitlab/WorkItem/8', iid: '14' }] } } } })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'linkItems', numbers: [12, 14], link: 'related' })
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'linkItems', numbers: [12, 99], link: 'closes' })).rejects.toThrow('no work item #99')
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'unlinkItem', id: 'gid://gitlab/MergeRequestIssue/5' })

    const mutations = calls.filter(call => typeof call.body?.query === 'string' && call.body.query.startsWith('mutation'))
    expect(mutations.map(call => call.body?.variables)).toEqual([
      { input: { projectPath: 'team/api', iid: '3', workItemIds: ['gid://gitlab/WorkItem/7', 'gid://gitlab/WorkItem/8'], linkType: 'RELATED' } },
      { input: { projectPath: 'team/api', iid: '3', ids: ['gid://gitlab/MergeRequestIssue/5'] } }
    ])
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'linkItems', numbers: [12], link: 'closes' })).rejects.toThrow('from its own page')
  })

  it('changes the branch a pull request merges into, and refuses it for an issue', async () => {
    const calls = answer({ 'POST mergeRequestUpdate': gitlabDone, 'POST updatePullRequest': githubDone })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'base', branch: 'release' })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'base', branch: 'release' })

    expect(calls.map(call => call.body?.variables)).toEqual([
      { input: { projectPath: 'team/api', iid: '3', targetBranch: 'release' } },
      { input: { pullRequestId: detail().id, baseRefName: 'release' } }
    ])
    await expect(gitlabAct(GITLAB, 'token', 'issues', 3, detail(null), { type: 'base', branch: 'release' })).rejects.toThrow('only a merge request')
    await expect(githubAct(GITHUB, 'token', 'issues', 3, detail(null), { type: 'base', branch: 'release' })).rejects.toThrow('only a pull request')
    expect(calls).toHaveLength(2)
  })

  it('runs a new pipeline for a merge request on GitLab, and refuses it for an issue or on GitHub', async () => {
    const calls = answer({ 'POST /merge_requests/3/pipelines': () => Response.json({ id: 9 }, { status: 201 }) })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'runPipeline' })

    expect(calls).toEqual([{ method: 'POST', url: `${PROJECT}/merge_requests/3/pipelines`, body: null }])
    await expect(gitlabAct(GITLAB, 'token', 'issues', 3, detail(null), { type: 'runPipeline' })).rejects.toThrow('only a merge request')
    await expect(githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'runPipeline' })).rejects.toThrow('only when its branch changes')
    expect(calls).toHaveLength(1)
  })

  it('runs every job of a workflow run again, or its failed jobs, or cancels it, on GitHub', async () => {
    const calls = answer({ 'POST /actions/runs/5/': () => new Response(null, { status: 201 }) })

    for (const operation of ['rerun', 'retry', 'cancel'] as const) {
      await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'pipeline', pipelineId: '5', operation })
    }

    expect(calls.map(call => call.url)).toEqual(['rerun', 'rerun-failed-jobs', 'cancel'].map(route => `https://api.github.com/repos/acme/api/actions/runs/5/${route}`))
  })

  it('retries the failed jobs of a pipeline on GitLab, and refuses to run all of them again', async () => {
    const calls = answer({ 'POST pipelineRetry': gitlabDone })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'pipeline', pipelineId: 'gid://gitlab/Ci::Pipeline/7', operation: 'retry' })
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'pipeline', pipelineId: 'gid://gitlab/Ci::Pipeline/7', operation: 'rerun' })).rejects.toThrow('new pipeline')

    expect(calls.map(call => call.body?.variables)).toEqual([{ input: { id: 'gid://gitlab/Ci::Pipeline/7' } }])
  })

  it('starts the pipeline of a branch on GitLab, or the workflow chosen with its inputs on GitHub, which refuses a branch alone', async () => {
    const calls = answer({ 'POST /pipeline': () => Response.json({ id: 9 }, { status: 201 }), 'POST /dispatches': () => new Response(null, { status: 204 }) })

    await gitlabPipelineAct(GITLAB, 'token', { type: 'startPipeline', branch: 'feat/cart', workflow: null, inputs: {} })
    await githubPipelineAct(GITHUB, 'token', { type: 'startPipeline', branch: 'feat/cart', workflow: '12', inputs: { place: 'staging' } })

    expect(calls).toEqual([
      { method: 'POST', url: `${PROJECT}/pipeline`, body: { ref: 'feat/cart' } },
      { method: 'POST', url: 'https://api.github.com/repos/acme/api/actions/workflows/12/dispatches', body: { ref: 'feat/cart', inputs: { place: 'staging' } } }
    ])
    await expect(githubPipelineAct(GITHUB, 'token', { type: 'startPipeline', branch: 'feat/cart', workflow: null, inputs: {} })).rejects.toThrow('choose the workflow')
    expect(calls).toHaveLength(2)
  })

  it('changes or deletes a pending review comment on GitHub', async () => {
    const calls = answer({ 'POST graphql': call => (writes(call) ? githubDone() : Response.json({ data: { node: { body: 'Good' } } })) })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'editPending', id: 'PRRC_1', body: 'Better', base: 'Good' })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'deletePending', id: 'PRRC_1' })

    expect(calls.filter(writes).map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['updatePullRequestReviewComment', { input: { pullRequestReviewCommentId: 'PRRC_1', body: 'Better' } }],
      ['deletePullRequestReviewComment', { input: { id: 'PRRC_1' } }]
    ])
  })

  it('hides a comment on GitHub for a reason, and shows it again', async () => {
    const calls = answer({ 'POST graphql': githubDone })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'hideNote', noteId: 'IC_1', reason: 'offTopic' })
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'unhideNote', noteId: 'IC_1' })

    expect(calls.map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['minimizeComment', { input: { subjectId: 'IC_1', classifier: 'OFF_TOPIC' } }],
      ['unminimizeComment', { input: { subjectId: 'IC_1' } }]
    ])
  })

  it('refuses to hide a comment on GitLab, without asking it', async () => {
    const calls = answer({})

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'hideNote', noteId: 'n1', reason: 'spam' })).rejects.toThrow('GitLab does not hide comments')
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'unhideNote', noteId: 'n1' })).rejects.toThrow('GitLab does not hide comments')
    expect(calls).toEqual([])
  })
})

describe('the messages of a merge', () => {
  const merging = (changes: Partial<Extract<ForgeAction, { type: 'merge' }>>): ForgeAction => ({ type: 'merge', method: 'merge', squash: false, deleteBranch: false, auto: false, queue: false, head: SHA, message: 'Merge it', squashMessage: 'Squash it', ...changes })

  const following = (mergeRequest: { state: string, mergeOngoing: boolean, mergeError: string | null }): Response => Response.json({ data: { project: { mergeRequest } } })
  const nowMerged = (): Response => following({ state: 'merged', mergeOngoing: false, mergeError: null })

  it('tells a GitLab merge request merged only once GitLab merged it, which it does behind its answer', async () => {
    const states = ['opened', 'locked', 'merged']
    const calls = answer({
      'POST mergeRequestAccept': gitlabDone,
      'POST graphql': () => following({ state: states.shift() ?? 'merged', mergeOngoing: states.length > 0, mergeError: null })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))

    expect(states).toEqual([])
    expect(calls.slice(1).map(call => call.body?.variables)).toEqual(Array.from({ length: 3 }, () => ({ path: 'team/api', iid: '3' })))
  })

  it('tells why GitLab gave a merge up, and nothing when only following the merge fails', async () => {
    answer({
      'POST mergeRequestAccept': gitlabDone,
      'POST graphql': () => following({ state: 'opened', mergeOngoing: false, mergeError: 'the branch moved' })
    })
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))).rejects.toThrow('GitLab: the branch moved')

    answer({ 'POST mergeRequestAccept': gitlabDone })
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))).resolves.toBeUndefined()
  })

  it('stops following a merge GitLab never ends', async () => {
    const start = Date.now()
    vi.useFakeTimers({ toFake: ['Date'], now: start })
    const calls = answer({ 'POST mergeRequestAccept': gitlabDone, 'POST graphql': () => following({ state: 'locked', mergeOngoing: true, mergeError: null }) })

    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))).resolves.toBeUndefined()

    expect(calls.length).toBeGreaterThan(2)
    expect(Date.now() - start).toBe(30_000)
  })

  it('merges a GitLab merge request now, once its checks pass, through the merge train, or into it once its checks pass', async () => {
    const calls = answer({ 'POST mergeRequestAccept': gitlabDone, 'POST graphql': nowMerged })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({ auto: true }))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({ queue: true }))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({ auto: true, queue: true }))

    const merges = calls.map(call => call.body?.variables as { input?: Record<string, unknown> })
    expect(merges.map(variables => (variables.input ? variables.input.strategy ?? 'now' : 'followed'))).toEqual(['now', 'followed', 'MERGE_WHEN_CHECKS_PASS', 'MERGE_TRAIN', 'ADD_TO_MERGE_TRAIN_WHEN_CHECKS_PASS'])
  })

  it('takes a GitLab merge request out of its merge train by its car, and tells when it is no longer in it', async () => {
    let car: { id: string } | null = { id: 'gid://gitlab/MergeTrains::Car/9' }
    const calls = answer({
      'POST mergeTrainsDeleteCar': gitlabDone,
      'POST graphql': () => Response.json({ data: { project: { mergeRequest: { mergeTrainCar: car } } } })
    })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'dequeue' })
    car = null
    await expect(gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), { type: 'dequeue' })).rejects.toThrow('no longer in the merge train')

    expect(calls.map(call => (call.body?.variables as Record<string, unknown>))).toEqual([
      { path: 'team/api', iid: '3' },
      { input: { carId: 'gid://gitlab/MergeTrains::Car/9' } },
      { path: 'team/api', iid: '3' }
    ])
  })

  it('adds a GitHub pull request to the merge queue, and takes it out', async () => {
    const calls = answer({ 'POST graphql': githubDone })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), merging({ queue: true }))
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), { type: 'dequeue' })

    expect(calls.map(call => [/result: (\w+)/.exec(String(call.body?.query))?.[1], call.body?.variables])).toEqual([
      ['enqueuePullRequest', { input: { pullRequestId: 'gid://gitlab/MergeRequest/1', expectedHeadOid: SHA } }],
      ['dequeuePullRequest', { input: { id: 'gid://gitlab/MergeRequest/1' } }]
    ])
  })

  it('gives GitLab the merge commit message, and the squash commit message only when it squashes', async () => {
    const calls = answer({ 'POST mergeRequestAccept': gitlabDone, 'POST graphql': nowMerged })

    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({ squash: true }))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({}))
    await gitlabAct(GITLAB, 'token', 'pullRequests', 3, detail(), merging({ squash: true, message: null }))

    expect(calls.flatMap(call => {
      const { input } = call.body?.variables as { input?: Record<string, unknown> }
      return input ? [[input.commitMessage, input.squashCommitMessage]] : []
    })).toEqual([['Merge it', 'Squash it'], ['Merge it', undefined], [undefined, 'Squash it']])
  })

  it('gives GitHub the message of the commit the way of merging makes, none for a rebase', async () => {
    const calls = answer({
      'POST graphql': call => (String(call.body?.query).startsWith('mutation') ? githubDone() : Response.json({ data: { repository: { deleteBranchOnMerge: false, item: { body: '', headRef: null } } } }))
    })

    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), merging({ method: 'squash', squashMessage: 'Squash it\n\nbody' }))
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), merging({ method: 'merge' }))
    await githubAct(GITHUB, 'token', 'pullRequests', 3, detail(), merging({ method: 'rebase' }))

    const inputs = calls.filter(call => String(call.body?.query).startsWith('mutation')).map(call => (call.body?.variables as { input: Record<string, unknown> }).input)
    expect(inputs.map(input => [input.mergeMethod, input.commitHeadline, input.commitBody])).toEqual([
      ['SQUASH', 'Squash it', 'body'],
      ['MERGE', 'Merge it', ''],
      ['REBASE', undefined, undefined]
    ])
  })
})

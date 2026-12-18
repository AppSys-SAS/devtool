import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgePullRequestInput } from '@appsys-sas/devtool-shared'
import { branchTitle } from '../../src/forge/forge.js'
import { createGitlabIssueBranch, createGitlabMergeRequest, fillGitlabTemplate, gitlabIssueBranchName, readGitlabPullRequestForm } from '../../src/forge/gitlab/merge-request-creation.js'
import { createGithubIssueBranch, createGithubPullRequest, readGithubPullRequestForm } from '../../src/forge/github/pull-request-creation.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/api', webUrl: 'https://github.com/acme/api' }
const PROJECT = 'https://gitlab.example.dev/api/v4/projects/team%2Fapi'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A call made to a forge: its address, its method and its body read as JSON. */
interface Call {
  url: string
  method: string
  body: { query?: string, variables?: Record<string, unknown> } & Record<string, unknown>
}

/**
 * Answers each call with a function of it, and keeps the calls made.
 * @param answer The answer to a call, a status alone for an answer without body.
 * @returns The calls made, in order.
 */
function answering (answer: (call: Call) => unknown): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) as Call['body'] : {} }
    calls.push(call)
    const value = answer(call)
    return typeof value === 'number' ? new Response(null, { status: value }) : Response.json(value)
  }))
  return calls
}

/**
 * Writes what a pull request is opened with, from a branch to another with a title.
 * @param changes What it is opened with besides.
 * @returns What the pull request is opened with.
 */
function input (changes: Partial<ForgePullRequestInput> = {}): ForgePullRequestInput {
  return { source: '12-fix-login', target: 'main', title: 'Fix login', body: 'Why', draft: false, assignees: [], reviewers: [], labels: [], milestone: null, removeSourceBranch: true, squash: false, mergeAfter: null, template: null, ...changes }
}

/** The commits GitLab compares, the oldest first: one without body, one with. */
const COMMITS = [
  { id: 'c1', title: 'Add test', message: 'Add test', author_name: 'Ada', author_email: 'ada@example.dev', committed_date: '2026-12-01T10:00:00Z', parent_ids: ['b0'] },
  { id: 'c2', title: 'Fix the login', message: 'Fix the login\n\nThe session expired.', author_name: 'Grace', author_email: 'grace@example.dev', committed_date: '2026-12-01T11:00:00Z', parent_ids: ['c1'] }
]

/**
 * Answers the calls the form of merge requests of GitLab makes.
 * @param changes What some calls answer instead, by the start of their address after the project.
 * @param access The access level of the person to the project.
 * @returns The calls made.
 */
function gitlabForm (changes: Record<string, unknown> = {}, access = 30): Call[] {
  const routes: Record<string, unknown> = {
    '': { id: 1, default_branch: 'main', squash_option: 'default_on', remove_source_branch_after_merge: false, autoclose_referenced_issues: true, issues_enabled: true, namespace: { id: 7, kind: 'group' }, permissions: null },
    '/repository/compare': { commits: COMMITS, diffs: [{ old_path: 'a.ts', new_path: 'a.ts', diff: '+x\n-y', new_file: false, renamed_file: false, deleted_file: false }] },
    '/repository/merge_base': { id: 'b0' },
    '/repository/branches/': { commit: { id: 'c2' } },
    '/merge_requests?': [],
    '/templates/merge_requests?': [],
    '/templates/merge_requests': [{ key: 'Default', name: 'Default' }],
    '/templates/merge_requests/Default': { content: 'From %{source_branch} to %{target_branch}\n\n%{first_multiline_commit_description}\n%{co_authored_by}%{url}' },
    '/repository/files/': 404,
    '/issues/12': { iid: 12, title: 'Login fails', confidential: false, labels: ['bug'], milestone: { title: 'v2' } },
    ...changes
  }
  return answering(call => {
    if (call.url.endsWith('/graphql')) {
      return { data: { project: { userPermissions: { createMergeRequestIn: true }, maxAccessLevel: { integerValue: access }, mergeRequests: { nodes: [] } } } }
    }
    if (call.url.endsWith('/api/v4/user')) {
      return { email: 'grace@example.dev' }
    }
    if (call.url.includes('/api/v4/groups/7')) {
      return { name: 'Acme', parent_id: null, file_template_project_id: 61 }
    }
    if (call.url.includes('/api/v4/projects/61/repository/tree')) {
      return [{ name: 'Default.md', type: 'blob' }]
    }
    const route = call.url.slice(PROJECT.length)
    const key = Object.keys(routes).filter(entry => route === entry || (entry && route.startsWith(entry))).sort((a, b) => b.length - a.length)[0]
    return key === undefined ? 404 : routes[key]
  })
}

describe('the reason a forge gives for a refusal', () => {
  it.each([
    [{ message: ['Another open merge request already exists for this source branch: !40'] }, 'GitLab 409: Another open merge request already exists for this source branch: !40'],
    [{ message: { title: ['is too long'], target_branch: ['is invalid'] } }, 'GitLab 409: title is too long; target_branch is invalid'],
    [{ message: 'Forbidden' }, 'GitLab 409: Forbidden'],
    [{ message: [] }, 'GitLab 409: Conflict']
  ])('reads %j', async (body, reason) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status: 409, statusText: 'Conflict' })))

    await expect(createGitlabMergeRequest(GITLAB, 'token', input(), null)).rejects.toThrow(reason)
  })
})

describe('the title the forges give a pull request from its branch', () => {
  it('turns dashes and underscores into spaces, with only the first letter upper case', () => {
    expect(branchTitle('Feature_LOGIN-page')).toBe('Feature login page')
    expect(branchTitle('-hotfix')).toBe('Hotfix')
  })
})

describe('the description templates of GitLab', () => {
  it('fills the variables of a new merge request, empties the others GitLab knows, and keeps the unknown ones', () => {
    expect(fillGitlabTemplate('%{source_branch} → %{target_branch} %{url} %{unknown}', { source_branch: 'fix', target_branch: 'main' })).toBe('fix → main  %{unknown}')
  })
})

describe('the form of merge requests of GitLab', () => {
  it('fills it as GitLab does from the commits, the template named Default and the issue the branch names', async () => {
    gitlabForm()

    const form = await readGitlabPullRequestForm(GITLAB, 'token', '12-fix-login', null)

    expect(form).toMatchObject({
      canCreate: true,
      defaultBranch: 'main',
      target: 'main',
      existing: null,
      defaultTemplate: 'Default',
      title: 'Fix the login',
      body: 'From 12-fix-login to main\n\nThe session expired.\nCo-authored-by: Ada <ada@example.dev>\n\nCloses #12',
      labels: ['bug'],
      milestone: 'v2',
      draft: false,
      fields: { assignees: true, reviewers: true, labels: true, milestone: true, removeSourceBranch: false, squash: 'on', mergeAfter: true }
    })
    expect(form.templates).toEqual([{ name: 'Default', section: 'Group Acme', body: 'From 12-fix-login to main\n\nThe session expired.\nCo-authored-by: Ada <ada@example.dev>' }])
    expect(form.comparison).toMatchObject({ base: 'b0', head: 'c2', truncated: false })
    expect(form.comparison?.commits.map(commit => commit.hash)).toEqual(['c1', 'c2'])
    expect(form.comparison?.files.map(file => [file.path, file.additions, file.deletions])).toEqual([['a.ts', 1, 1]])
  })

  it('titles a merge request after the issue without a commit body, after the branch without an issue, and drafts it without commits', async () => {
    gitlabForm({ '/repository/compare': { commits: [], diffs: [] }, '/templates/merge_requests': [] })
    expect(await readGitlabPullRequestForm(GITLAB, 'token', '12-fix-login', 'dev')).toMatchObject({ title: 'Resolve "Login fails"', body: 'Closes #12', draft: true, target: 'dev' })

    gitlabForm({ '/repository/compare': { commits: [], diffs: [] }, '/templates/merge_requests': [], '/issues/12': { iid: 12, title: 'Secret', confidential: true, labels: [], milestone: null } })
    expect(await readGitlabPullRequestForm(GITLAB, 'token', '12-fix-login', null)).toMatchObject({ title: '12 fix login', body: 'Closes #12' })
  })

  it('tells the merge request already open between the branches, and offers no field to a person below Developer', async () => {
    const calls = gitlabForm({ '/merge_requests?': [{ iid: 40, web_url: 'https://gitlab.example.dev/team/api/-/merge_requests/40' }] }, 20)

    const form = await readGitlabPullRequestForm(GITLAB, 'token', '12-fix-login', null)

    expect(form.existing).toEqual({ number: 40, url: 'https://gitlab.example.dev/team/api/-/merge_requests/40' })
    expect(form).toMatchObject({ labels: [], milestone: null, fields: { assignees: false, reviewers: false, labels: false, milestone: false } })
    expect(calls.find(call => call.url.includes('/merge_requests?'))?.url).toBe(`${PROJECT}/merge_requests?state=opened&source_branch=12-fix-login&target_branch=main`)
  })

  it('tells a branch missing from GitLab', async () => {
    gitlabForm({ '/repository/compare': 404 })

    await expect(readGitlabPullRequestForm(GITLAB, 'token', 'gone', null)).rejects.toThrow('GitLab: gone or main is not a branch of team/api')
  })
})

describe('a merge request opened on GitLab', () => {
  it('finds the people and the milestone, then opens it in one call with every field, a draft by its title', async () => {
    const calls = answering(call => {
      if (call.url.includes('/users?username=')) {
        return [{ id: call.url.endsWith('ada') ? 1 : 2 }]
      }
      if (call.url.includes('/milestones?')) {
        return [{ id: 9, title: 'v2.1' }, { id: 8, title: 'v2' }]
      }
      return { iid: 41, web_url: 'https://gitlab.example.dev/team/api/-/merge_requests/41' }
    })

    expect(await createGitlabMergeRequest(GITLAB, 'token', input({ draft: true, assignees: ['ada'], reviewers: ['grace'], labels: ['bug', 'ui'], milestone: 'v2', squash: true, mergeAfter: '2026-12-24T10:00' }), null))
      .toEqual({ number: 41, url: 'https://gitlab.example.dev/team/api/-/merge_requests/41', failures: [] })
    const created = calls.find(call => call.method === 'POST')
    expect(created?.url).toBe(`${PROJECT}/merge_requests`)
    expect(created?.body).toEqual({ source_branch: '12-fix-login', target_branch: 'main', title: 'Draft: Fix login', description: 'Why', remove_source_branch: true, squash: true, assignee_ids: [1], reviewer_ids: [2], labels: 'bug,ui', milestone_id: 8, merge_after: '2026-12-24T10:00' })
  })

  it('opens nothing for a person GitLab does not know, and never sets the fields of one opened before', async () => {
    const calls = answering(call => (call.url.includes('/users?username=') ? [] : { iid: 1, web_url: '' }))

    await expect(createGitlabMergeRequest(GITLAB, 'token', input({ assignees: ['ghost'] }), null)).rejects.toThrow('GitLab: no person ghost')
    await expect(createGitlabMergeRequest(GITLAB, 'token', input(), 41)).rejects.toThrow('GitLab opens a merge request with all its fields at once')
    expect(calls.filter(call => call.method === 'POST')).toEqual([])
  })
})

/**
 * Answers the calls the form of pull requests of GitHub makes.
 * @param repository What the repository answers in GraphQL.
 * @param commits The commits compared.
 * @returns The calls made.
 */
function githubForm (repository: Record<string, unknown>, commits: unknown[]): Call[] {
  return answering(call => {
    if (call.url.endsWith('/graphql')) {
      return { data: { repository: { nameWithOwner: 'acme/api', viewerPermission: 'WRITE', defaultBranchRef: { name: 'main' }, pullRequestTemplates: [], hasPullRequestsEnabled: true, pullRequestCreationPolicy: 'ALL', ...repository } } }
    }
    if (call.url.includes('/compare/')) {
      return { merge_base_commit: { sha: 'b0' }, commits, files: [{ filename: 'a.ts', status: 'modified', additions: 1, deletions: 0, patch: '+x' }] }
    }
    if (call.url.includes('/branches/')) {
      return { commit: { sha: 'c2' } }
    }
    return []
  })
}

describe('the form of pull requests of GitHub', () => {
  const commit = (sha: string, message: string): unknown => ({ sha, commit: { message, author: { name: 'Ada', date: '2026-12-01T10:00:00Z' } }, parents: [] })

  it('takes the single commit as title, the default template as description, and the pull request open between the branches', async () => {
    const calls = githubForm({ pullRequestTemplates: [{ filename: 'PULL_REQUEST_TEMPLATE.md', body: '## Why', repository: { nameWithOwner: 'acme/api' } }, { filename: 'bug.md', body: '## Bug', repository: { nameWithOwner: 'acme/.github' } }] }, [commit('c2', 'Fix login\n\nThe session expired.')])

    const form = await readGithubPullRequestForm(GITHUB, 'token', 'fix-login', null)

    expect(form).toMatchObject({ canCreate: true, target: 'main', title: 'Fix login', body: '## Why', defaultTemplate: 'PULL_REQUEST_TEMPLATE.md', fields: { assignees: true, reviewers: true, removeSourceBranch: null, squash: 'never' } })
    expect(form.templates.map(template => [template.name, template.section])).toEqual([['PULL_REQUEST_TEMPLATE.md', null], ['bug.md', 'acme/.github']])
    expect(form.comparison).toMatchObject({ base: 'b0', head: 'c2' })
    expect(calls.find(call => call.url.includes('/pulls?'))?.url).toBe('https://api.github.com/repos/acme/api/pulls?state=open&head=acme%3Afix-login&base=main')
  })

  it('titles it after the branch with several commits, and lets only collaborators open one when the repository says so', async () => {
    githubForm({ viewerPermission: 'READ', pullRequestCreationPolicy: 'COLLABORATORS_ONLY' }, [commit('c1', 'One'), commit('c2', 'Two\n\nBody')])

    expect(await readGithubPullRequestForm(GITHUB, 'token', 'fix-login', null)).toMatchObject({ canCreate: false, title: 'Fix login', body: '', fields: { assignees: false, labels: false } })
  })
})

describe('a pull request opened on GitHub', () => {
  /**
   * Answers the calls opening a pull request, the update of its fields and the request of its reviews failing or not.
   * @param fails The mutations GitHub refuses.
   * @returns The calls made.
   */
  function opening (fails: string[] = []): Call[] {
    return answering(call => {
      const query = call.body.query ?? ''
      const mutation = /mutation \(\$input: (\w+)Input!\)/.exec(query)?.[1] ?? ''
      if (fails.includes(mutation)) {
        return { errors: [{ message: `${mutation} refused` }] }
      }
      if (mutation === 'CreatePullRequest') {
        return { data: { result: { pullRequest: { id: 'PR_1', number: 7, url: 'https://github.com/acme/api/pull/7' } } } }
      }
      if (mutation) {
        return { data: {} }
      }
      if (query.includes('pullRequest(number')) {
        return { data: { repository: { pullRequest: { id: 'PR_1', number: 7, url: 'https://github.com/acme/api/pull/7' } } } }
      }
      return { data: { user0: { id: 'U_1', login: 'ada' }, user1: { id: 'U_2', login: 'grace' }, repository: { id: 'R_1', label0: { id: 'L_1', name: 'bug' }, milestones: { nodes: [{ id: 'M_1', title: 'v2' }] } } } }
    })
  }

  it('opens it, then sets its assignees, labels and milestone, then asks its reviewers', async () => {
    const calls = opening()

    expect(await createGithubPullRequest(GITHUB, 'token', input({ draft: true, assignees: ['ada'], reviewers: ['grace'], labels: ['bug'], milestone: 'v2' }), null)).toEqual({ number: 7, url: 'https://github.com/acme/api/pull/7', failures: [] })
    expect(calls.map(call => call.body.variables?.input)).toEqual([
      undefined,
      { repositoryId: 'R_1', baseRefName: 'main', headRefName: '12-fix-login', title: 'Fix login', body: 'Why', draft: true },
      { pullRequestId: 'PR_1', assigneeIds: ['U_1'], labelIds: ['L_1'], milestoneId: 'M_1' },
      { pullRequestId: 'PR_1', userIds: ['U_2'], union: true }
    ])
  })

  it('keeps the pull request when a field is refused, tells it, and sets the fields again of the one opened before', async () => {
    opening(['UpdatePullRequest', 'RequestReviews'])
    expect(await createGithubPullRequest(GITHUB, 'token', input({ assignees: ['ada'], reviewers: ['grace'] }), null)).toEqual({
      number: 7,
      url: 'https://github.com/acme/api/pull/7',
      failures: ['Assignees, labels and milestone: GitHub: UpdatePullRequest refused', 'Reviewers: GitHub: RequestReviews refused']
    })

    const calls = opening()
    expect((await createGithubPullRequest(GITHUB, 'token', input({ reviewers: ['grace'] }), 7)).failures).toEqual([])
    expect(calls.some(call => call.body.query?.includes('createPullRequest'))).toBe(false)
  })

  it('opens nothing for a name GitHub does not know', async () => {
    const calls = answering(() => ({ data: { user0: null, repository: { id: 'R_1', milestones: null } } }))

    await expect(createGithubPullRequest(GITHUB, 'token', input({ assignees: ['ghost'] }), null)).rejects.toThrow('GitHub: no person ghost')
    expect(calls).toHaveLength(1)
  })
})

describe('the branch of an issue on GitLab', () => {
  it('is named as GitLab names it: number and title in ASCII, a template, a confidential title hidden, 100 characters at most', () => {
    expect(gitlabIssueBranchName({ number: 12, title: '  Œuvre: l\'été — fix_LOGIN!! ', confidential: false }, '', 'ada')).toBe('12-oeuvre-l-ete-fix_login')
    expect(gitlabIssueBranchName({ number: 12, title: 'Fix login', confidential: true }, '', 'ada')).toBe('12-confidential-issue')
    expect(gitlabIssueBranchName({ number: 12, title: 'Fix login', confidential: true }, 'feat/%{id}-%{title}', 'ada')).toBe('12-confidential-issue')
    expect(gitlabIssueBranchName({ number: 12, title: 'Fix login', confidential: false }, 'feat/%{branch_creator}/%{id}-%{title}', 'Ada.L')).toBe('feat/Ada-L/12-fix-login')
    expect(gitlabIssueBranchName({ number: 12, title: `${'word '.repeat(30)}end`, confidential: false }, '', 'ada')).toBe(`12${'-word'.repeat(19)}`)
    expect(gitlabIssueBranchName({ number: 1234, title: 'abc '.repeat(30), confidential: false }, '', 'ada')).toBe(`1234${'-abc'.repeat(23)}`)
    expect(gitlabIssueBranchName({ number: 1, title: `${'abcd '.repeat(19)}ab`, confidential: false }, '', 'ada')).toBe(`1${'-abcd'.repeat(19)}-ab`)
  })

  it('takes the branch of the issue when it is there, else creates it from the default branch', async () => {
    let exists = true
    const calls = answering(call => {
      if (call.url.endsWith('/api/v4/user')) {
        return { username: 'ada' }
      }
      if (call.url.endsWith('/issues/12')) {
        return { iid: 12, title: 'Fix login', confidential: false }
      }
      if (call.url.includes('/repository/branches/')) {
        return exists ? {} : 404
      }
      if (call.method === 'POST') {
        return { name: '12-fix-login' }
      }
      return { default_branch: 'main', issue_branch_template: '' }
    })

    expect(await createGitlabIssueBranch(GITLAB, 'token', 12)).toEqual({ branch: '12-fix-login', created: false })
    expect(calls.filter(call => call.method === 'POST')).toEqual([])

    exists = false
    expect(await createGitlabIssueBranch(GITLAB, 'token', 12)).toEqual({ branch: '12-fix-login', created: true })
    expect(calls.filter(call => call.method === 'POST').map(call => call.url)).toEqual([`${PROJECT}/repository/branches?branch=12-fix-login&ref=main`])
  })
})

describe('the branch of an issue on GitHub', () => {
  it('takes the first branch linked to the issue, else has GitHub create and link one from the default branch', async () => {
    let linked: { ref: { name: string } | null }[] = [{ ref: null }, { ref: { name: '12-fix-login' } }]
    const calls = answering(call => (call.body.query?.startsWith('mutation')
      ? { data: { result: { linkedBranch: { ref: { name: '12-fix-the-login' } } } } }
      : { data: { repository: { id: 'R_1', defaultBranchRef: { target: { oid: 'abc' } }, issue: { id: 'I_12', linkedBranches: { nodes: linked } } } } }))

    expect(await createGithubIssueBranch(GITHUB, 'token', 12)).toEqual({ branch: '12-fix-login', created: false })
    expect(calls).toHaveLength(1)

    linked = []
    expect(await createGithubIssueBranch(GITHUB, 'token', 12)).toEqual({ branch: '12-fix-the-login', created: true })
    expect(calls.at(-1)?.body.variables).toEqual({ input: { issueId: 'I_12', oid: 'abc', repositoryId: 'R_1' } })
  })

  it('tells an issue GitHub does not hold', async () => {
    answering(() => ({ data: { repository: { id: 'R_1', defaultBranchRef: null, issue: null } } }))

    await expect(createGithubIssueBranch(GITHUB, 'token', 99)).rejects.toThrow('GitHub: no issue #99 in acme/api')
  })
})

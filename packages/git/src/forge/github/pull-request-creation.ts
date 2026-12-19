import type { ForgeComparison, ForgePullRequestForm, ForgePullRequestInput, ForgePullRequestTemplate } from '@appsys-sas/devtool-shared'
import { branchTitle, CHANGE_PAGES, ForgeError, forgeFile, patchLines, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGithub, restApi, restInit } from './api.js'
import { resolveGithubNames } from './creation.js'
import { type GithubCommit, type GithubDiffEntry, githubCommit, githubFileChange, readRestList } from './github.js'

/** The roles of a repository of GitHub allowed to set the assignees, reviewers, labels and milestone of a pull request. */
const TRIAGE_ROLES = new Set(['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'])
/** The roles of a repository of GitHub allowed to open a pull request when only its collaborators may. */
const WRITE_ROLES = new Set(['WRITE', 'MAINTAIN', 'ADMIN'])
/** The name GitHub gives the default template of pull requests, whatever its case. */
const DEFAULT_TEMPLATE = /^pull_request_template\.md$/i

/** What the form of pull requests of a repository of GitHub offers, as {@link formQuery} reads it. */
interface GithubPullRequestFormAnswer {
  repository: {
    nameWithOwner: string
    viewerPermission: string | null
    defaultBranchRef: { name: string } | null
    pullRequestTemplates: { filename: string | null, body: string | null, repository: { nameWithOwner: string } | null }[] | null
    hasPullRequestsEnabled?: boolean
    pullRequestCreationPolicy?: string | null
  } | null
}

/**
 * Writes the query reading the form of pull requests of a repository.
 * @param rich Whether it reads what only recent versions of GitHub hold: whether pull requests are enabled and who may open them.
 * @returns The query.
 */
function formQuery (rich: boolean): string {
  return `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
  nameWithOwner viewerPermission defaultBranchRef { name }
  pullRequestTemplates { filename body repository { nameWithOwner } }
  ${rich ? 'hasPullRequestsEnabled pullRequestCreationPolicy' : ''}
} }`
}

/**
 * Reads what a source branch brings to a target branch: the commits and files since their common ancestor, and the
 * pull request already open between them.
 * @param repository The repository.
 * @param token The access token.
 * @param source The source branch.
 * @param target The target branch.
 * @returns The comparison and the pull request open.
 * @throws {ForgeError} When a branch is not on GitHub, or when GitHub refuses or fails.
 */
async function compare (repository: ForgeRepository, token: string | null, source: string, target: string): Promise<{ comparison: ForgeComparison, existing: { number: number, url: string } | null }> {
  const route = `compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}`
  const missing = (error: unknown): never => {
    throw error instanceof ForgeError && error.status === 404 ? new ForgeError(404, `GitHub: ${source} or ${target} is not a branch of ${repository.path}`) : error
  }
  const owner = repository.path.split('/')[0]
  const [compared, commits, files, open] = await Promise.all([
    requestJson<{ merge_base_commit: { sha: string } | null, commits: { sha: string }[] }>('GitHub', `${restApi(repository)}/${route}?per_page=1`, restInit(token)).catch(missing),
    readRestList(repository, token, route, CHANGE_PAGES.commits, (answer: { commits?: GithubCommit[] }) => answer.commits ?? []).catch(missing),
    readRestList(repository, token, route, CHANGE_PAGES.files, (answer: { files?: GithubDiffEntry[] }) => answer.files ?? []).catch(missing),
    requestJson<{ number: number, html_url: string }[]>('GitHub', `${restApi(repository)}/pulls?state=open&head=${encodeURIComponent(`${owner}:${source}`)}&base=${encodeURIComponent(target)}`, restInit(token))
  ])
  const head = await requestJson<{ commit: { sha: string } }>('GitHub', `${restApi(repository)}/branches/${encodeURIComponent(source)}`, restInit(token)).catch(missing)
  return {
    comparison: {
      base: compared.merge_base_commit?.sha ?? null,
      head: head.commit.sha,
      commits: commits.entries.map(githubCommit),
      files: files.entries.map(entry => forgeFile(githubFileChange(entry), entry.patch, null, patchLines(entry.patch))),
      truncated: files.full
    },
    existing: open[0] ? { number: open[0].number, url: open[0].html_url } : null
  }
}

/**
 * Reads what the form opening a pull request of a repository of GitHub offers, and fills it as GitHub does: the title
 * and description of the single commit, else the title from the branch, and the default template when there is one.
 * @param repository The repository.
 * @param token The access token.
 * @param source The source branch, null before one is chosen.
 * @param target The target branch, null for the default branch.
 * @returns The form.
 * @throws {ForgeError} When a branch is not on GitHub, or when GitHub refuses or fails.
 */
export async function readGithubPullRequestForm (repository: ForgeRepository, token: string | null, source: string | null, target: string | null): Promise<ForgePullRequestForm> {
  const read = async (rich: boolean): Promise<GithubPullRequestFormAnswer> => queryGithub<GithubPullRequestFormAnswer>(repository, token, formQuery(rich))
  const answer = await read(true).catch(async (error: unknown) => {
    if (!(error instanceof ForgeError) || !/doesn't exist/i.test(error.message)) {
      throw error
    }
    return read(false)
  })
  const found = answer.repository
  if (!found) {
    throw new ForgeError(404, `GitHub: no repository ${repository.path}`)
  }
  const defaultBranch = found.defaultBranchRef?.name ?? 'main'
  const into = target ?? defaultBranch
  const compared = source === null ? null : await compare(repository, token, source, into)
  const templates = (found.pullRequestTemplates ?? []).flatMap((template): ForgePullRequestTemplate[] => (template.filename
    ? [{ name: template.filename, section: template.repository && template.repository.nameWithOwner !== found.nameWithOwner ? template.repository.nameWithOwner : null, body: template.body ?? '' }]
    : []))
  const chosen = templates.find(template => DEFAULT_TEMPLATE.test(template.name)) ?? null
  const commits = compared?.comparison.commits ?? []
  const single = commits.length === 1 ? commits[0] : null
  const triage = TRIAGE_ROLES.has(found.viewerPermission ?? '')
  return {
    canCreate: found.hasPullRequestsEnabled !== false && (found.pullRequestCreationPolicy !== 'COLLABORATORS_ONLY' || WRITE_ROLES.has(found.viewerPermission ?? '')),
    defaultBranch,
    source,
    target: into,
    existing: compared?.existing ?? null,
    comparison: compared?.comparison ?? null,
    templates,
    defaultTemplate: chosen?.name ?? null,
    title: single?.subject ?? (source === null ? '' : branchTitle(source)),
    body: chosen?.body ?? single?.body ?? '',
    labels: [],
    milestone: null,
    draft: false,
    fields: { assignees: triage, multipleAssignees: true, reviewers: triage, labels: triage, milestone: triage, removeSourceBranch: null, squash: 'never', mergeAfter: false }
  }
}

/**
 * Tells why GitHub refused a request.
 * @param error What failed.
 * @returns The reason.
 */
function reasonOf (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** An issue of GitHub and its repository, as {@link createGithubIssueBranch} reads them. */
interface GithubIssueBranchAnswer {
  repository: {
    id: string
    defaultBranchRef: { target: { oid: string } | null } | null
    issue: { id: string, linkedBranches: { nodes: { ref: { name: string } | null }[] } } | null
  } | null
}

/**
 * Gives the branch a pull request resolving an issue is opened from: the first branch still linked to the issue, else one
 * GitHub creates from the default branch, links to the issue and names itself.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the issue.
 * @returns The name of the branch, and whether it was created now.
 * @throws {ForgeError} When GitHub holds no such issue, refuses or fails.
 */
export async function createGithubIssueBranch (repository: ForgeRepository, token: string | null, number: number): Promise<{ branch: string, created: boolean }> {
  const answer = await queryGithub<GithubIssueBranchAnswer>(
    repository,
    token,
    `query ($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {
  id defaultBranchRef { target { oid } }
  issue(number: $number) { id linkedBranches(first: 10) { nodes { ref { name } } } }
} }`,
    { number },
    true
  )
  const issue = answer.repository?.issue
  if (!answer.repository || !issue) {
    throw new ForgeError(404, `GitHub: no issue #${number} in ${repository.path}`)
  }
  const linked = issue.linkedBranches.nodes.find(node => node.ref)?.ref?.name
  if (linked) {
    return { branch: linked, created: false }
  }
  const oid = answer.repository.defaultBranchRef?.target?.oid
  if (!oid) {
    throw new ForgeError(404, `GitHub: ${repository.path} has no default branch to start a branch from`)
  }
  const created = await queryGithub<{ result: { linkedBranch: { ref: { name: string } | null } | null } | null }>(
    repository,
    token,
    'mutation ($input: CreateLinkedBranchInput!) { result: createLinkedBranch(input: $input) { linkedBranch { ref { name } } } }',
    { input: { issueId: issue.id, oid, repositoryId: answer.repository.id } }
  )
  const branch = created.result?.linkedBranch?.ref?.name
  if (!branch) {
    throw new ForgeError(200, `GitHub: no branch created for issue #${number}`)
  }
  return { branch, created: true }
}

/** A pull request of GitHub, as it is opened or found again. */
interface GithubPullRequestRef {
  id: string
  number: number
  url: string
}

/**
 * Opens a pull request with its branches, title, description and draft state, the only fields GitHub takes then.
 * @param repository The repository.
 * @param token The access token.
 * @param repositoryId The identifier GitHub gives the repository.
 * @param input What the pull request is opened with.
 * @returns The pull request.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function openPullRequest (repository: ForgeRepository, token: string | null, repositoryId: string, input: ForgePullRequestInput): Promise<GithubPullRequestRef> {
  const answer = await queryGithub<{ result: { pullRequest: GithubPullRequestRef } }>(
    repository,
    token,
    'mutation ($input: CreatePullRequestInput!) { result: createPullRequest(input: $input) { pullRequest { id number url } } }',
    { input: { repositoryId, baseRefName: input.target, headRefName: input.source, title: input.title, body: input.body, draft: input.draft } }
  )
  return answer.result.pullRequest
}

/**
 * Finds a pull request of the repository by its number.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the pull request.
 * @returns The pull request.
 * @throws {ForgeError} When GitHub holds no such pull request, refuses or fails.
 */
async function findPullRequest (repository: ForgeRepository, token: string | null, number: number): Promise<GithubPullRequestRef> {
  const answer = await queryGithub<{ repository: { pullRequest: GithubPullRequestRef | null } | null }>(
    repository,
    token,
    'query ($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id number url } } }',
    { number }
  )
  const found = answer.repository?.pullRequest
  if (!found) {
    throw new ForgeError(404, `GitHub: no pull request #${number}`)
  }
  return found
}

/**
 * Opens a pull request in a repository of GitHub, then sets its assignees, labels and milestone, then asks its
 * reviewers, GitHub taking them in separate calls; the pull request is kept when one of the last calls fails, the
 * failure told. With the number of a pull request opened before, only sets those fields again.
 * @param repository The repository.
 * @param token The access token.
 * @param input What the pull request is opened with.
 * @param number The pull request opened before whose fields are set again, null to open one.
 * @returns The number of the pull request, its address, and the fields GitHub refused to set.
 * @throws {ForgeError} When a name is not found, or when GitHub refuses to open the pull request or fails.
 */
export async function createGithubPullRequest (repository: ForgeRepository, token: string | null, input: ForgePullRequestInput, number: number | null): Promise<{ number: number, url: string, failures: string[] }> {
  const people = [...new Set([...input.assignees, ...input.reviewers])]
  const names = await resolveGithubNames(repository, token, { users: people, labels: input.labels, milestone: input.milestone })
  const unknown = [
    ...people.filter((_, index) => names.users[index] === null).map(login => `no person ${login}`),
    ...input.labels.filter((_, index) => names.labels[index] === null).map(label => `no label ${label}`),
    ...(input.milestone !== null && names.milestone === null ? [`no milestone ${input.milestone}`] : [])
  ]
  if (unknown.length) {
    throw new ForgeError(404, `GitHub: ${unknown.join(', ')}`)
  }
  const idOf = (login: string): string => names.users[people.indexOf(login)] ?? ''
  const pull = number === null ? await openPullRequest(repository, token, names.repositoryId, input) : await findPullRequest(repository, token, number)
  const failures: string[] = []
  const labelIds = names.labels.filter((id): id is string => id !== null)
  if (input.assignees.length || labelIds.length || names.milestone) {
    await queryGithub(
      repository,
      token,
      'mutation ($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { clientMutationId } }',
      {
        input: {
          pullRequestId: pull.id,
          ...(input.assignees.length ? { assigneeIds: input.assignees.map(idOf) } : {}),
          ...(labelIds.length ? { labelIds } : {}),
          ...(names.milestone ? { milestoneId: names.milestone } : {})
        }
      }
    ).catch((error: unknown) => failures.push(`Assignees, labels and milestone: ${reasonOf(error)}`))
  }
  if (input.reviewers.length) {
    await queryGithub(
      repository,
      token,
      'mutation ($input: RequestReviewsInput!) { requestReviews(input: $input) { clientMutationId } }',
      { input: { pullRequestId: pull.id, userIds: input.reviewers.map(idOf), union: true } }
    ).catch((error: unknown) => failures.push(`Reviewers: ${reasonOf(error)}`))
  }
  return { number: pull.number, url: pull.url, failures }
}

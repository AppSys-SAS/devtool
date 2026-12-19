import type { ForgeCommit, ForgeComparison, ForgePullRequestForm, ForgePullRequestInput, ForgePullRequestTemplate } from '@appsys-sas/devtool-shared'
import { branchTitle, ForgeError, forgeFile, requestFile, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { type GitlabCommit, type GitlabDiff, gitlabCommit, gitlabFileChange, projectApi } from './gitlab.js'
import { optionalField, queryGitlab } from './items.js'

/** The lowest access level of a project that sets the assignees, reviewers, labels and milestone of a merge request: Developer. */
const METADATA_ACCESS_LEVEL = 30

/** The variables of a description template GitLab knows, those it fills for a new merge request, the others emptied. */
const TEMPLATE_VARIABLES = [
  'source_branch', 'target_branch', 'title', 'issues', 'description', 'reference', 'local_reference', 'source_project_id', 'first_commit',
  'first_commit_title', 'first_multiline_commit', 'first_multiline_commit_description', 'url', 'reviewed_by', 'approved_by', 'merged_by',
  'co_authored_by', 'merge_request_author', 'title_from_branch', 'all_commits', 'commits_count', 'issue_id', 'closes_issue', 'issue_title'
]

/** The settings of a project a new merge request depends on, as the REST API of GitLab gives them. */
interface GitlabProjectSettings {
  id: number
  default_branch: string | null
  squash_option?: 'never' | 'always' | 'default_on' | 'default_off'
  remove_source_branch_after_merge?: boolean | null
  autoclose_referenced_issues?: boolean
  issues_enabled?: boolean
  namespace: { id: number, kind: string }
  permissions?: { project_access: { access_level: number } | null, group_access: { access_level: number } | null } | null
}

/** A commit of a comparison, as the REST API of GitLab gives it. */
interface GitlabComparedCommit extends GitlabCommit {
  author_email?: string
}

/** What the comparison of two branches reads: the commits and files, the common ancestor, the merge request open between them. */
interface GitlabCompared {
  comparison: ForgeComparison
  emails: Map<string, string>
  existing: { number: number, url: string } | null
}

/** The issue a source branch names by its number, as a new merge request takes from it. */
interface GitlabBranchIssue {
  iid: number
  title: string
  confidential: boolean
  labels: string[]
  milestone: { title: string } | null
}

/**
 * Writes the reference GitLab adds to the description of a merge request to close, or only mention, the issue its
 * branch names.
 * @param issue The number of the issue.
 * @param autoclose Whether the project closes the issues a merge request refers to.
 * @returns The reference.
 */
function closesReference (issue: number, autoclose: boolean): string {
  return `${autoclose ? 'Closes' : 'Related to'} #${issue}`
}

/**
 * Fills the variables of a description template as GitLab does for a new merge request: those it knows and fills, the
 * others it knows emptied, the unknown ones kept.
 * @param template The text of the template.
 * @param values The value of each variable filled.
 * @returns The text.
 */
export function fillGitlabTemplate (template: string, values: Partial<Record<string, string>>): string {
  return template.replace(new RegExp(`%\\{(${TEMPLATE_VARIABLES.join('|')})\\}`, 'g'), (_, name: string) => values[name] ?? '')
}

/**
 * Gives the values of the variables of a description template for the branches compared.
 * @param input The branches, their commits the oldest first, the e-mail address of each commit, the person and the
 * reference closing the issue of the source branch.
 * @param input.source The source branch.
 * @param input.target The target branch.
 * @param input.commits The commits, the oldest first.
 * @param input.emails The e-mail address of the author of each commit, by its hash.
 * @param input.viewer The e-mail addresses of the person opening the merge request.
 * @param input.closes The reference closing the issue of the source branch, null for none.
 * @returns The value of each variable filled.
 */
function templateValues (input: { source: string, target: string, commits: ForgeCommit[], emails: Map<string, string>, viewer: string[], closes: string | null }): Record<string, string> {
  const message = (commit: ForgeCommit): string => (commit.body ? `${commit.subject}\n\n${commit.body}` : commit.subject)
  const multiline = input.commits.find(commit => commit.body)
  const authors = new Map(input.commits.flatMap(commit => {
    const email = input.emails.get(commit.hash)
    return email && !input.viewer.includes(email) ? [[email, commit.author] as const] : []
  }))
  return {
    source_branch: input.source,
    target_branch: input.target,
    first_commit: input.commits[0] ? message(input.commits[0]) : '',
    first_multiline_commit: multiline ? message(multiline) : '',
    first_multiline_commit_description: multiline?.body ?? '',
    co_authored_by: [...authors].map(([email, name]) => `Co-authored-by: ${name} <${email}>`).join('\n'),
    all_commits: [...input.commits].reverse().filter(commit => commit.parents.length < 2).map(commit => `* ${message(commit)}`).join('\n\n'),
    commits_count: String(input.commits.length),
    closes_issue: input.closes ?? ''
  }
}

/**
 * Reads what a source branch brings to a target branch: the commits and files since their common ancestor, and the
 * merge request already open between them.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param source The source branch.
 * @param target The target branch.
 * @returns The comparison, the e-mail address of the author of each commit, and the merge request open.
 * @throws {ForgeError} When a branch is not on GitLab, or when GitLab refuses or fails.
 */
async function compare (repository: ForgeRepository, token: string | null, source: string, target: string): Promise<GitlabCompared> {
  const { project, init } = projectApi(repository, token)
  const branches = `refs%5B%5D=${encodeURIComponent(target)}&refs%5B%5D=${encodeURIComponent(source)}`
  const missing = (error: unknown): never => {
    throw error instanceof ForgeError && error.status === 404 ? new ForgeError(404, `GitLab: ${source} or ${target} is not a branch of ${repository.path}`) : error
  }
  const [compared, base, open] = await Promise.all([
    requestJson<{ commits: GitlabComparedCommit[], diffs: GitlabDiff[], compare_timeout?: boolean }>('GitLab', `${project}/repository/compare?from=${encodeURIComponent(target)}&to=${encodeURIComponent(source)}`, init).catch(missing),
    requestJson<{ id: string }>('GitLab', `${project}/repository/merge_base?${branches}`, init).catch(missing),
    requestJson<{ iid: number, web_url: string }[]>('GitLab', `${project}/merge_requests?state=opened&source_branch=${encodeURIComponent(source)}&target_branch=${encodeURIComponent(target)}`, init)
  ])
  const head = await requestJson<{ commit: { id: string } }>('GitLab', `${project}/repository/branches/${encodeURIComponent(source)}`, init).catch(missing)
  return {
    comparison: {
      base: base.id,
      head: head.commit.id,
      commits: compared.commits.map(gitlabCommit),
      files: compared.diffs.map(entry => forgeFile(gitlabFileChange(entry), entry.diff, null, null)),
      truncated: compared.compare_timeout === true
    },
    emails: new Map(compared.commits.flatMap(commit => (commit.author_email ? [[commit.id, commit.author_email] as const] : []))),
    existing: open[0] ? { number: open[0].iid, url: open[0].web_url } : null
  }
}

/**
 * Reads the description templates of merge requests of a project with the section GitLab shows them under: the
 * project, the group whose template project holds them, or the instance.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param settings The settings of the project.
 * @returns The name, section and raw text of each template.
 */
async function readTemplates (repository: ForgeRepository, token: string | null, settings: GitlabProjectSettings): Promise<{ name: string, section: string, content: string }[]> {
  const { api, project, init } = projectApi(repository, token)
  const listed = await requestJson<{ key: string, name: string }[]>('GitLab', `${project}/templates/merge_requests`, init)
  if (!listed.length) {
    return []
  }
  const branch = settings.default_branch ? `?ref=${encodeURIComponent(settings.default_branch)}` : ''
  const fileOf = (name: string): string => encodeURIComponent(`.gitlab/merge_request_templates/${name}.md`)
  const [contents, own, group] = await Promise.all([
    Promise.all(listed.map(async template => (await requestJson<{ content: string }>('GitLab', `${project}/templates/merge_requests/${encodeURIComponent(template.key)}`, init)).content)),
    Promise.all(listed.map(async template => (await requestFile('GitLab', `${project}/repository/files/${fileOf(template.name)}${branch}`, { ...init, method: 'HEAD' })) !== null)),
    settings.namespace.kind === 'group' ? templateGroup(api, init, settings.namespace.id) : null
  ])
  return listed.map((template, index) => ({
    name: template.name,
    section: own[index] ? 'Project' : group?.names.has(template.name) ? `Group ${group.name}` : 'Instance',
    content: contents[index]
  }))
}

/**
 * Finds the closest group of a project, going up from its own, that keeps description templates in a project, and the
 * names of the merge request templates there.
 * @param api The address of the REST API.
 * @param init The request options.
 * @param id The identifier of the group of the project.
 * @returns The name of the group and of its templates, null when no group keeps any or the person may not see them.
 */
async function templateGroup (api: string, init: RequestInit, id: number): Promise<{ name: string, names: Set<string> } | null> {
  for (let group: number | null = id; group !== null;) {
    const read: { name: string, parent_id: number | null, file_template_project_id?: number | null } | null = await requestJson<{ name: string, parent_id: number | null, file_template_project_id?: number | null }>('GitLab', `${api}/groups/${group}?with_projects=false`, init).catch(() => null)
    if (!read) {
      return null
    }
    if (read.file_template_project_id) {
      const files = await requestJson<{ name: string, type: string }[]>('GitLab', `${api}/projects/${read.file_template_project_id}/repository/tree?path=.gitlab%2Fmerge_request_templates&per_page=100`, init).catch(() => [])
      return { name: read.name, names: new Set(files.filter(file => file.type === 'blob' && file.name.endsWith('.md')).map(file => file.name.slice(0, -3))) }
    }
    group = read.parent_id
  }
  return null
}

/**
 * Reads the issue a source branch names by the number it starts with, when the project keeps issues.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param source The source branch.
 * @param settings The settings of the project.
 * @returns The issue, null when the branch names none or the person may not see it.
 */
async function branchIssue (repository: ForgeRepository, token: string | null, source: string, settings: GitlabProjectSettings): Promise<GitlabBranchIssue | null> {
  const iid = /^(\d+)-/.exec(source)?.[1]
  if (!iid || settings.issues_enabled === false) {
    return null
  }
  const { project, init } = projectApi(repository, token)
  return requestJson<GitlabBranchIssue>('GitLab', `${project}/issues/${iid}`, init).catch(() => null)
}

/**
 * Reads what the form opening a merge request of a project of GitLab offers, and fills it as the page of GitLab does:
 * the description from the template named Default with its variables filled, the title from the single commit or the
 * first commit with a body, else from the issue the branch names, else from the branch; a draft without commits; the
 * reference closing that issue, its labels and milestone.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param source The source branch, null before one is chosen.
 * @param target The target branch, null for the default branch.
 * @returns The form.
 * @throws {ForgeError} When a branch is not on GitLab, or when GitLab refuses or fails.
 */
export async function readGitlabPullRequestForm (repository: ForgeRepository, token: string | null, source: string | null, target: string | null): Promise<ForgePullRequestForm> {
  const { api, project, init } = projectApi(repository, token)
  const [settings, rights] = await Promise.all([
    requestJson<GitlabProjectSettings>('GitLab', project, init),
    queryGitlab<{ project: { userPermissions: { createMergeRequestIn: boolean } | null, maxAccessLevel?: { integerValue: number | null } | null, mergeRequests?: unknown } | null }>(
      repository,
      token,
      refused => `query ($path: ID!) { project(fullPath: $path) { userPermissions { createMergeRequestIn } ${optionalField(refused, 'maxAccessLevel')} ${optionalField(refused, 'mergeAfter')} } }`,
      { path: repository.path }
    )
  ])
  const defaultBranch = settings.default_branch ?? 'main'
  const into = target ?? defaultBranch
  const [compared, templates, issue, viewer] = await Promise.all([
    source === null ? null : compare(repository, token, source, into),
    readTemplates(repository, token, settings),
    source === null ? null : branchIssue(repository, token, source, settings),
    token && source !== null ? requestJson<{ email?: string, commit_email?: string, public_email?: string }>('GitLab', `${api}/user`, init).catch(() => null) : null
  ])
  const access = rights.project?.maxAccessLevel?.integerValue ?? Math.max(settings.permissions?.project_access?.access_level ?? 0, settings.permissions?.group_access?.access_level ?? 0)
  const metadata = access >= METADATA_ACCESS_LEVEL
  const closes = issue ? closesReference(issue.iid, settings.autoclose_referenced_issues !== false) : null
  const commits = compared?.comparison.commits ?? []
  const values = source === null
    ? { target_branch: into }
    : templateValues({ source, target: into, commits, emails: compared?.emails ?? new Map<string, string>(), viewer: [viewer?.email, viewer?.commit_email, viewer?.public_email].filter((email): email is string => Boolean(email)), closes })
  const filled: ForgePullRequestTemplate[] = templates.map(template => ({ name: template.name, section: template.section, body: fillGitlabTemplate(template.content, values) }))
  const chosen = templates.find(template => template.name.toLowerCase() === 'default') ?? null
  const fromCommit = commits.length === 1 ? commits[0] : commits.find(commit => commit.body)
  let body = chosen ? fillGitlabTemplate(chosen.content, values) : ''
  body ||= fromCommit?.body ?? ''
  if (closes && !chosen?.content.includes('%{closes_issue}')) {
    body = body ? `${body}\n\n${closes}` : closes
  }
  const title = fromCommit?.subject || (issue && !issue.confidential ? `Resolve "${issue.title}"` : '') || (source === null ? '' : branchTitle(source))
  return {
    canCreate: rights.project?.userPermissions?.createMergeRequestIn === true,
    defaultBranch,
    source,
    target: into,
    existing: compared?.existing ?? null,
    comparison: compared?.comparison ?? null,
    templates: filled,
    defaultTemplate: chosen?.name ?? null,
    title,
    body,
    labels: metadata ? issue?.labels ?? [] : [],
    milestone: metadata ? issue?.milestone?.title ?? null : null,
    draft: source !== null && commits.length === 0,
    fields: {
      assignees: metadata,
      multipleAssignees: true,
      reviewers: metadata,
      labels: metadata,
      milestone: metadata,
      removeSourceBranch: settings.remove_source_branch_after_merge ?? false,
      squash: settings.squash_option === 'always' ? 'always' : settings.squash_option === 'default_on' ? 'on' : settings.squash_option === 'default_off' ? 'off' : 'never',
      mergeAfter: rights.project?.mergeRequests !== undefined
    }
  }
}

/** The letters a text loses its accents into and those written as several letters, as Rails turns a text into ASCII. */
const LIGATURES: Record<string, string> = { æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ß: 'ss', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', þ: 'th', Þ: 'TH' }

/**
 * Turns a text into a part of the name of a branch as Rails `parameterize` does: in ASCII, anything else than letters,
 * digits, dashes and underscores becoming one dash, no dash at either end.
 * @param text The text.
 * @param keepCase Whether the case is kept rather than lowered.
 * @returns The part of the name.
 */
function parameterize (text: string, keepCase: boolean): string {
  const ascii = text.replace(/[æÆœŒßøØđĐłŁþÞ]/g, letter => LIGATURES[letter]).normalize('NFKD').replace(/\p{M}/gu, '')
  const words = ascii.replace(/[^a-z0-9\-_]+/gi, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '')
  return keepCase ? words : words.toLowerCase()
}

/**
 * Names the branch of an issue as GitLab does: from the template of the project, else `<number>-<title>`, a
 * confidential issue never giving its title; cut to 100 characters at the last dash.
 * @param issue The number and title of the issue, and whether it is confidential.
 * @param issue.number The number of the issue.
 * @param issue.title The title of the issue.
 * @param issue.confidential Whether the issue is confidential.
 * @param template The template of branch names of the project, empty for none.
 * @param creator The username of the person creating the branch.
 * @returns The name of the branch.
 */
export function gitlabIssueBranchName (issue: { number: number, title: string, confidential: boolean }, template: string, creator: string): string {
  if (issue.confidential) {
    return `${issue.number}-confidential-issue`
  }
  const values: Record<string, string> = { id: parameterize(String(issue.number), true), title: parameterize(issue.title, false), branch_creator: parameterize(creator, true) }
  const name = template
    ? template.replace(/%\{(id|title|branch_creator)\}/g, (_, key: string) => values[key])
    : [values.id, values.title].filter(Boolean).join('-')
  return name.length > 100 ? name.slice(0, 100).replace(/-[^-]*$/, '') : name
}

/**
 * Gives the branch a merge request resolving an issue is opened from: the branch named after the issue when it is
 * there, else that branch created from the default branch.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the issue.
 * @returns The name of the branch, and whether it was created now.
 * @throws {ForgeError} When GitLab holds no such issue, refuses or fails.
 */
export async function createGitlabIssueBranch (repository: ForgeRepository, token: string | null, number: number): Promise<{ branch: string, created: boolean }> {
  const { api, project, init } = projectApi(repository, token)
  const [settings, issue, viewer] = await Promise.all([
    requestJson<{ default_branch: string | null, issue_branch_template?: string | null }>('GitLab', project, init),
    requestJson<{ iid: number, title: string, confidential: boolean }>('GitLab', `${project}/issues/${number}`, init),
    requestJson<{ username: string }>('GitLab', `${api}/user`, init)
  ])
  const branch = gitlabIssueBranchName({ number: issue.iid, title: issue.title, confidential: issue.confidential }, settings.issue_branch_template ?? '', viewer.username)
  if (await requestFile('GitLab', `${project}/repository/branches/${encodeURIComponent(branch)}`, { ...init, method: 'HEAD' })) {
    return { branch, created: false }
  }
  if (!settings.default_branch) {
    throw new ForgeError(404, `GitLab: ${repository.path} has no default branch to start ${branch} from`)
  }
  const created = await requestJson<{ name: string }>('GitLab', `${project}/repository/branches?branch=${encodeURIComponent(branch)}&ref=${encodeURIComponent(settings.default_branch)}`, { ...init, method: 'POST' })
  return { branch: created.name, created: true }
}

/**
 * Finds the identifiers GitLab gives the people of usernames.
 * @param api The address of the REST API.
 * @param init The request options.
 * @param usernames The usernames.
 * @returns The identifiers, in the order of the usernames.
 * @throws {ForgeError} When GitLab knows no person of a username, or fails.
 */
async function userIds (api: string, init: RequestInit, usernames: string[]): Promise<number[]> {
  return Promise.all(usernames.map(async username => {
    const [found] = await requestJson<{ id: number }[]>('GitLab', `${api}/users?username=${encodeURIComponent(username)}`, init)
    if (!found) {
      throw new ForgeError(404, `GitLab: no person ${username}`)
    }
    return found.id
  }))
}

/**
 * Opens a merge request in a project of GitLab, in one call, with every field given; the people and the milestone are
 * found by their names first.
 * @param repository The repository.
 * @param token The access token.
 * @param input What the merge request is opened with.
 * @param number The merge request opened before, which GitLab never needs: it opens one in a single call.
 * @returns The number of the merge request, its address, and no field refused.
 * @throws {ForgeError} When a name is not found, or when GitLab refuses or fails.
 */
export async function createGitlabMergeRequest (repository: ForgeRepository, token: string | null, input: ForgePullRequestInput, number: number | null): Promise<{ number: number, url: string, failures: string[] }> {
  if (number !== null) {
    throw new ForgeError(400, 'GitLab opens a merge request with all its fields at once')
  }
  const { api, project, init } = projectApi(repository, token)
  const [assignees, reviewers, milestones] = await Promise.all([
    userIds(api, init, input.assignees),
    userIds(api, init, input.reviewers),
    input.milestone === null ? null : requestJson<{ id: number, title: string }[]>('GitLab', `${project}/milestones?title=${encodeURIComponent(input.milestone)}&include_ancestors=true`, init)
  ])
  const milestone = milestones?.find(entry => entry.title === input.milestone)
  if (input.milestone !== null && !milestone) {
    throw new ForgeError(404, `GitLab: no milestone ${input.milestone}`)
  }
  const title = input.draft && !/^\s*(\[draft\]|\(draft\)|draft:)/i.test(input.title) ? `Draft: ${input.title}` : input.title
  const created = await requestJson<{ iid: number, web_url: string }>('GitLab', `${project}/merge_requests`, {
    ...init,
    method: 'POST',
    headers: { ...init.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_branch: input.source,
      target_branch: input.target,
      title,
      description: input.body,
      remove_source_branch: input.removeSourceBranch,
      squash: input.squash,
      ...(assignees.length ? { assignee_ids: assignees } : {}),
      ...(reviewers.length ? { reviewer_ids: reviewers } : {}),
      ...(input.labels.length ? { labels: input.labels.join(',') } : {}),
      ...(milestone ? { milestone_id: milestone.id } : {}),
      ...(input.mergeAfter ? { merge_after: input.mergeAfter } : {})
    })
  })
  return { number: created.iid, url: created.web_url, failures: [] }
}

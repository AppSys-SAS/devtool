import type { ForgeChoice, ForgeChoiceField, ForgeCustomField, ForgeCustomFieldValue, ForgeIssueForm, ForgeIssueFormElement, ForgeIssueInput, ForgeIssueTemplate, ForgeIssueType } from '@appsys-sas/devtool-shared'
import { parse } from 'yaml'
import { ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGithub, restApi, restInit } from './api.js'

/** The roles of a repository of GitHub allowed to set the labels, assignees, milestone, type and projects of an issue. */
const TRIAGE_ROLES = new Set(['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'])

/** The fields of the issue fields of an organization, which some tokens and some versions of GitHub refuse. */
const ISSUE_FIELDS = `issueFields(first: 50) { nodes {
  __typename
  ... on IssueFieldSingleSelect { id name options { id name color } }
  ... on IssueFieldMultiSelect { id name options { id name color } }
  ... on IssueFieldNumber { id name }
  ... on IssueFieldText { id name }
  ... on IssueFieldDate { id name }
} }`

/** The kind of an issue field of GitHub, by its type. */
const FIELD_TYPES: Record<string, ForgeCustomField['type']> = {
  IssueFieldSingleSelect: 'singleSelect',
  IssueFieldMultiSelect: 'multiSelect',
  IssueFieldNumber: 'number',
  IssueFieldText: 'text',
  IssueFieldDate: 'date'
}

/** What the form of issues of a repository of GitHub offers, as {@link readGithubIssueForm} reads it. */
interface GithubFormAnswer {
  repository: {
    viewerPermission: string | null
    viewerCanCreateIssues: boolean
    isBlankIssuesEnabled: boolean
    contactLinks: { name: string, url: string, about: string | null }[] | null
    issueTemplates: { name: string, about: string | null, title: string | null, body: string | null, labels: { nodes: { name: string }[] } | null, assignees: { nodes: { login: string }[] } | null, type: { name: string } | null }[] | null
    issueTypes?: { nodes: { id: string, name: string }[] } | null
    issueFields?: { nodes: ({ __typename: string, id?: string, name?: string, options?: { id: string, name: string, color: string | null }[] })[] } | null
  } | null
}

/**
 * Writes the query reading the form of issues of a repository.
 * @param rich Whether it reads the types and the issue fields, which some tokens and versions of GitHub refuse.
 * @returns The query, taking `$owner` and `$name`.
 */
function formQuery (rich: boolean): string {
  return `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
  viewerPermission viewerCanCreateIssues isBlankIssuesEnabled
  contactLinks { name url about }
  issueTemplates { name about title body labels(first: 20) { nodes { name } } assignees(first: 20) { nodes { login } } type { name } }
  ${rich ? `issueTypes(first: 30) { nodes { id name } } ${ISSUE_FIELDS}` : ''}
} }`
}

/**
 * Reads what the form opening an issue of a repository of GitHub offers: its Markdown templates, its issue forms, its
 * contact links, whether an issue may start blank, its types, its issue fields, and what the person may set.
 * @param repository The repository.
 * @param token The access token.
 * @returns The form.
 * @throws {ForgeError} When GitHub refuses, fails or holds no such repository.
 */
export async function readGithubIssueForm (repository: ForgeRepository, token: string | null): Promise<Omit<ForgeIssueForm, 'key' | 'error'>> {
  const read = async (rich: boolean): Promise<GithubFormAnswer> => queryGithub<GithubFormAnswer>(repository, token, formQuery(rich))
  const [answer, forms] = await Promise.all([
    read(true).catch(async (error: unknown) => {
      if (!(error instanceof ForgeError) || !/doesn't exist|not accessible|FORBIDDEN/i.test(error.message)) {
        throw error
      }
      return read(false)
    }),
    readIssueForms(repository, token)
  ])
  const found = answer.repository
  if (!found) {
    throw new ForgeError(404, `GitHub: no repository ${repository.path}`)
  }
  const triage = TRIAGE_ROLES.has(found.viewerPermission ?? '')
  const customFields = triage
    ? (found.issueFields?.nodes ?? []).flatMap((field): ForgeCustomField[] => (field.id && field.name && FIELD_TYPES[field.__typename]
        ? [{ id: field.id, name: field.name, type: FIELD_TYPES[field.__typename], options: (field.options ?? []).map(option => ({ id: option.id, name: option.name, color: option.color ? `#${option.color.replace(/^#/, '')}` : null })) }]
        : []))
    : []
  const fields = {
    assignees: triage,
    multipleAssignees: true,
    labels: triage,
    milestone: triage,
    confidential: false,
    dates: false,
    weight: false,
    healthStatus: false,
    iteration: false,
    parent: triage,
    linkedItems: false,
    contacts: false,
    projects: triage
  }
  const issueTypes = triage ? (found.issueTypes?.nodes ?? []) : []
  const types = (issueTypes.length ? issueTypes : [{ id: '', name: 'Issue' }]).map((type): ForgeIssueType => ({ id: type.id, label: type.name, detail: null, statuses: [], defaultStatus: null, customFields, parents: triage ? 'issues' : null, fields }))
  const templates: ForgeIssueTemplate[] = [
    ...(found.issueTemplates ?? []).map((template): ForgeIssueTemplate => ({
      name: template.name,
      section: null,
      about: template.about || null,
      title: template.title || null,
      body: template.body ?? '',
      form: null,
      labels: (template.labels?.nodes ?? []).map(label => label.name),
      assignees: (template.assignees?.nodes ?? []).map(user => user.login),
      type: template.type?.name ?? null
    })),
    ...forms
  ]
  return { canCreate: found.viewerCanCreateIssues, templates, defaultTemplate: null, defaultBody: null, blank: found.isBlankIssuesEnabled, contactLinks: found.contactLinks ?? [], types }
}

/**
 * Reads the issue forms of a repository of GitHub, the YAML files of its `.github/ISSUE_TEMPLATE` folder, or of the
 * `.github` repository of its owner when it has none.
 * @param repository The repository.
 * @param token The access token.
 * @returns The forms, an unreadable one left out.
 * @throws {ForgeError} When GitHub refuses or fails other than with no such folder.
 */
async function readIssueForms (repository: ForgeRepository, token: string | null): Promise<ForgeIssueTemplate[]> {
  const owner = repository.path.split('/')[0]
  for (const source of [repository, { ...repository, path: `${owner}/.github` }]) {
    const files = await requestJson<{ name: string, type: string }[]>('GitHub', `${restApi(source)}/contents/.github/ISSUE_TEMPLATE`, restInit(token)).catch((error: unknown) => {
      if (error instanceof ForgeError && error.status === 404) {
        return null
      }
      throw error
    })
    if (files === null) {
      continue
    }
    const yamls = files.filter(file => file.type === 'file' && /\.ya?ml$/i.test(file.name) && !/^config\.ya?ml$/i.test(file.name))
    const read = await Promise.all(yamls.map(async file => {
      const response = await fetch(`${restApi(source)}/contents/.github/ISSUE_TEMPLATE/${encodeURIComponent(file.name)}`, restInit(token, 'application/vnd.github.raw+json'))
      return response.ok ? issueFormOf(await response.text()) : null
    }))
    return read.filter((form): form is ForgeIssueTemplate => form !== null)
  }
  return []
}

/**
 * Reads an issue form of GitHub.
 * @param text The YAML of the form.
 * @returns The form as a template, null when it is no form GitHub would show.
 */
export function issueFormOf (text: string): ForgeIssueTemplate | null {
  let form: unknown
  try {
    form = parse(text)
  } catch {
    return null
  }
  if (!isRecord(form) || typeof form.name !== 'string' || !Array.isArray(form.body)) {
    return null
  }
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',').map(entry => entry.trim()).filter(Boolean) : [])
  return {
    name: form.name,
    section: null,
    about: typeof form.description === 'string' ? form.description : null,
    title: typeof form.title === 'string' ? form.title : null,
    body: null,
    form: form.body.flatMap(elementOf),
    labels: list(form.labels),
    assignees: list(form.assignees),
    type: typeof form.type === 'string' ? form.type : null
  }
}

/**
 * Reads an element of the body of an issue form of GitHub.
 * @param element The element.
 * @returns The element, none for a kind GitHub does not draw.
 */
function elementOf (element: unknown): ForgeIssueFormElement[] {
  if (!isRecord(element) || !isRecord(element.attributes)) {
    return []
  }
  const attributes = element.attributes
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  const id = text(element.id)
  const required = isRecord(element.validations) && element.validations.required === true
  const label = text(attributes.label) ?? ''
  const description = text(attributes.description)
  switch (element.type) {
    case 'markdown':
      return [{ type: 'markdown', value: text(attributes.value) ?? '' }]
    case 'input':
    case 'textarea':
      return [{ type: element.type, id, label, description, placeholder: text(attributes.placeholder), value: text(attributes.value), render: element.type === 'textarea' ? text(attributes.render) : null, required }]
    case 'dropdown':
      return [{ type: 'dropdown', id, label, description, options: Array.isArray(attributes.options) ? attributes.options.map(String) : [], multiple: attributes.multiple === true, default: typeof attributes.default === 'number' ? attributes.default : null, required }]
    case 'checkboxes':
      return [{ type: 'checkboxes', id, label, description, options: Array.isArray(attributes.options) ? attributes.options.filter(isRecord).map(option => ({ label: text(option.label) ?? '', required: option.required === true })) : [] }]
    default:
      return []
  }
}

/**
 * Tells whether a value read from YAML is an object.
 * @param value The value.
 * @returns Whether it is an object, not an array.
 */
function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Reads a page of the choices a form of issues of GitHub offers: the projects of the repository, or its open issues an
 * issue may be the sub-issue of.
 * @param repository The repository.
 * @param token The access token.
 * @param field What is listed.
 * @param search The words searched, empty for the first ones.
 * @param after Where the page starts, as the page before it gave it, null for the first page.
 * @returns The choices of the page, and where the next page starts, null after the last.
 * @throws {ForgeError} When GitHub lists no such choices, refuses or fails.
 */
export async function readGithubChoices (repository: ForgeRepository, token: string | null, field: ForgeChoiceField, search: string, after: string | null): Promise<{ next: string | null, options: ForgeChoice[] }> {
  const page = 'pageInfo { hasNextPage endCursor }'
  if (field === 'projects') {
    const answer = await queryGithub<{ repository: { projectsV2: { nodes: { id: string, title: string, number: number }[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } } | null }>(
      repository,
      token,
      `query ($owner: String!, $name: String!, $search: String, $after: String) { repository(owner: $owner, name: $name) { projectsV2(query: $search, first: 20, after: $after) { nodes { id title number } ${page} } } }`,
      { search: search || null, after }
    )
    const list = answer.repository?.projectsV2
    return { next: list?.pageInfo.hasNextPage ? list.pageInfo.endCursor : null, options: (list?.nodes ?? []).map(project => ({ id: project.id, label: project.title, detail: `#${project.number}` })) }
  }
  if (field === 'issues') {
    const answer = await queryGithub<{ search: { nodes: { id?: string, number?: number, title?: string }[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } }>(
      repository,
      token,
      `query ($query: String!, $after: String) { search(query: $query, type: ISSUE, first: 20, after: $after) { nodes { ... on Issue { id number title } } ${page} } }`,
      { query: `repo:${repository.path} is:issue is:open ${search}`.trim(), after }
    )
    return {
      next: answer.search.pageInfo.hasNextPage ? answer.search.pageInfo.endCursor : null,
      options: answer.search.nodes.flatMap(issue => (issue.id ? [{ id: issue.id, label: issue.title ?? '', detail: `#${issue.number}` }] : []))
    }
  }
  throw new ForgeError(400, `GitHub lists no ${field}`)
}

/** The identifiers GitHub gives the repository, people, labels and milestones an issue is opened with. */
type GithubResolved = {
  repository: ({ id: string, milestones: { nodes: { id: string, title: string }[] } | null } & Record<`label${number}`, { id: string, name: string } | null | undefined>) | null
} & Record<`user${number}`, { id: string, login: string } | null | undefined>

/** The identifiers GitHub gives names: of the repository, of people, labels and a milestone, null for a name it does not know. */
export interface GithubNames {
  repositoryId: string
  users: (string | null)[]
  labels: (string | null)[]
  milestone: string | null
}

/**
 * Finds the identifiers GitHub gives the repository, and people, labels and a milestone of it by their names.
 * @param repository The repository.
 * @param token The access token.
 * @param names The logins of the people, the names of the labels and the title of the milestone, null for none.
 * @param names.users The logins of the people.
 * @param names.labels The names of the labels.
 * @param names.milestone The title of the milestone, null for none.
 * @returns The identifiers, in the order of the names.
 * @throws {ForgeError} When the repository is not found, or when GitHub refuses or fails.
 */
export async function resolveGithubNames (repository: ForgeRepository, token: string | null, names: { users: string[], labels: string[], milestone: string | null }): Promise<GithubNames> {
  const variables = {
    ...Object.fromEntries(names.users.map((login, index) => [`user${index}`, login])),
    ...Object.fromEntries(names.labels.map((label, index) => [`label${index}`, label])),
    milestone: names.milestone ?? '',
    milestoned: names.milestone !== null
  }
  const declared = [...names.users.map((_, index) => `$user${index}: String!`), ...names.labels.map((_, index) => `$label${index}: String!`)].map(entry => `, ${entry}`).join('')
  const resolved = await queryGithub<GithubResolved>(
    repository,
    token,
    `query ($owner: String!, $name: String!, $milestone: String, $milestoned: Boolean!${declared}) {
  ${names.users.map((_, index) => `user${index}: user(login: $user${index}) { id login }`).join('\n  ')}
  repository(owner: $owner, name: $name) {
    id
    ${names.labels.map((_, index) => `label${index}: label(name: $label${index}) { id name }`).join('\n    ')}
    milestones(query: $milestone, first: 100) @include(if: $milestoned) { nodes { id title } }
  }
}`,
    variables,
    true
  )
  const found = resolved.repository
  if (!found) {
    throw new ForgeError(404, `GitHub: no repository ${repository.path}`)
  }
  return {
    repositoryId: found.id,
    users: names.users.map((_, index) => resolved[`user${index}`]?.id ?? null),
    labels: names.labels.map((_, index) => found[`label${index}`]?.id ?? null),
    milestone: names.milestone === null ? null : found.milestones?.nodes.find(milestone => milestone.title === names.milestone)?.id ?? null
  }
}

/**
 * Opens an issue in a repository of GitHub with every field given, the people, labels and milestone found by their
 * names first.
 * @param repository The repository.
 * @param token The access token.
 * @param input What the issue is opened with.
 * @returns The number of the issue and its address.
 * @throws {ForgeError} When a name given is not found, or when GitHub refuses or fails.
 */
export async function createGithubIssue (repository: ForgeRepository, token: string | null, input: ForgeIssueInput): Promise<{ number: number, url: string }> {
  const found = await resolveGithubNames(repository, token, { users: input.assignees, labels: input.labels, milestone: input.milestone })
  const assigneeIds = input.assignees.map((login, index) => found.users[index] ?? missing('person', login))
  const labelIds = input.labels.map((label, index) => found.labels[index] ?? missing('label', label))
  const milestoneId = input.milestone === null ? null : found.milestone ?? missing('milestone', input.milestone)
  const issueFields = input.customFields.map(issueFieldOf)
  const answer = await queryGithub<{ result: { issue: { number: number, url: string } } }>(
    repository,
    token,
    'mutation ($input: CreateIssueInput!) { result: createIssue(input: $input) { issue { number url } } }',
    {
      input: {
        repositoryId: found.repositoryId,
        title: input.title,
        body: input.body,
        ...(assigneeIds.length ? { assigneeIds } : {}),
        ...(labelIds.length ? { labelIds } : {}),
        ...(milestoneId ? { milestoneId } : {}),
        ...(input.type ? { issueTypeId: input.type } : {}),
        ...(input.projects.length ? { projectV2Ids: input.projects } : {}),
        ...(input.parent ? { parentIssueId: input.parent } : {}),
        ...(issueFields.length ? { issueFields } : {})
      }
    }
  )
  return answer.result.issue
}

/**
 * Writes the value of an issue field as GitHub takes it when an issue is created.
 * @param field The value given.
 * @returns The value.
 */
function issueFieldOf (field: ForgeCustomFieldValue): Record<string, unknown> {
  switch (field.type) {
    case 'singleSelect':
      return { fieldId: field.id, singleSelectOptionId: field.options[0] }
    case 'multiSelect':
      return { fieldId: field.id, multiSelectOptionIds: field.options }
    case 'number':
      return { fieldId: field.id, numberValue: field.value }
    case 'date':
      return { fieldId: field.id, dateValue: field.value }
    case 'text':
      return { fieldId: field.id, textValue: field.value }
  }
}

/**
 * Refuses a name GitHub does not know.
 * @param what What the name is.
 * @param name The name.
 * @returns Never.
 * @throws {ForgeError} Always.
 */
function missing (what: string, name: string): never {
  throw new ForgeError(404, `GitHub: no ${what} ${name}`)
}

import type { ForgeChoice, ForgeChoiceField, ForgeCustomField, ForgeCustomFieldValue, ForgeIssueForm, ForgeIssueInput, ForgeIssueStatus, ForgeIssueStatusState, ForgeIssueTemplate, ForgeIssueType, ForgeLinkType } from '@appsys-sas/devtool-shared'
import { ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGitlab } from './items.js'

/** The types of work items a project opens from its form of issues, in the order offered. */
const ISSUE_TYPES = ['Issue', 'Incident', 'Task', 'Ticket']

/** The types of work items of a project listed as its issues. */
const ISSUE_WORK_ITEMS = ['ISSUE', 'INCIDENT', 'TICKET']

/** The fields of the definition of a widget a form of issues needs, on editions holding them. */
const WIDGET_FIELDS = `
  ... on WorkItemWidgetDefinitionStatus { allowedStatuses { id name color iconName } defaultOpenStatus { id } }
  ... on WorkItemWidgetDefinitionCustomFields { customFieldValues { customField { id name fieldType active selectOptions { id value } } } }
  ... on WorkItemWidgetDefinitionAssignees { allowsMultipleAssignees }
  ... on WorkItemWidgetDefinitionWeight { editable }
  ... on WorkItemWidgetDefinitionHierarchy { allowedParentTypes { nodes { name } } }`

/** The kind of a custom field of GitLab, by the type it gives. */
const CUSTOM_FIELD_TYPES: Record<string, ForgeCustomField['type']> = {
  SINGLE_SELECT: 'singleSelect',
  MULTI_SELECT: 'multiSelect',
  NUMBER: 'number',
  TEXT: 'text',
  DATE: 'date'
}

/** Where an issue in a status stands, by the icon GitLab draws the status with. */
const STATUS_STATES: Record<string, ForgeIssueStatusState> = {
  'status-neutral': 'triage',
  'status-waiting': 'toDo',
  'status-running': 'inProgress',
  'status-success': 'done',
  'status-cancelled': 'canceled'
}

/** The type of link of GitLab, by the reason of the devtool. */
const LINK_TYPES: Record<ForgeLinkType, string> = { related: 'RELATED', blocks: 'BLOCKS', blockedBy: 'BLOCKED_BY' }

/** The definition of a widget of a type of work item, as {@link WIDGET_FIELDS} read it. */
interface GitlabWidgetDefinition {
  type: string
  allowedStatuses?: { id: string, name: string, color: string | null, iconName: string | null }[]
  defaultOpenStatus?: { id: string } | null
  customFieldValues?: { customField: { id: string, name: string, fieldType: string, active: boolean, selectOptions: { id: string, value: string }[] | null } }[] | null
  allowsMultipleAssignees?: boolean
  editable?: boolean
  allowedParentTypes?: { nodes: { name: string }[] }
}

/** The form of issues of a project, as {@link readGitlabIssueForm} reads it. */
interface GitlabFormAnswer {
  project: { userPermissions: { createIssue: boolean } | null, workItemTypes: { nodes: { id: string, name: string, widgetDefinitions: GitlabWidgetDefinition[] }[] } } | null
  namespace: { userPermissions: { setNewWorkItemMetadata: boolean, readCrmContact?: boolean } | null, workItemDescriptionTemplates?: { nodes: { name: string, category: string | null, content: string | null }[] } } | null
}

/**
 * Writes the query reading the form of issues of a project.
 * @param rich Whether it reads what only some editions hold: statuses, custom fields, parents, templates by source.
 * @returns The query, taking `$path`.
 */
function formQuery (rich: boolean): string {
  return `query ($path: ID!) {
  project(fullPath: $path) { userPermissions { createIssue } workItemTypes { nodes { id name widgetDefinitions { type ${rich ? WIDGET_FIELDS : ''} } } } }
  namespace(fullPath: $path) { userPermissions { setNewWorkItemMetadata ${rich ? 'readCrmContact' : ''} } ${rich ? 'workItemDescriptionTemplates(first: 100) { nodes { name category content } }' : ''} }
}`
}

/**
 * Reads what the form opening an issue of a project of GitLab offers: its types with their fields, statuses, custom
 * fields and parents, its templates by source, and what the project starts an issue with.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @returns The form.
 * @throws {ForgeError} When GitLab refuses, fails or holds no such project.
 */
export async function readGitlabIssueForm (repository: ForgeRepository, token: string | null): Promise<Omit<ForgeIssueForm, 'key' | 'error'>> {
  const read = async (rich: boolean): Promise<GitlabFormAnswer> => queryGitlab<GitlabFormAnswer>(repository, token, () => formQuery(rich), { path: repository.path })
  const [answer, settings] = await Promise.all([
    read(true).catch(async (error: unknown) => {
      if (!(error instanceof ForgeError) || !/doesn't exist|Unknown type|Fragment cannot be spread/.test(error.message)) {
        throw error
      }
      return read(false)
    }),
    requestJson<{ issues_template?: string | null }>('GitLab', `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}`, token ? { headers: { 'PRIVATE-TOKEN': token } } : {})
  ])
  if (!answer.project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const metadata = answer.namespace?.userPermissions?.setNewWorkItemMetadata === true
  const contacts = metadata && answer.namespace?.userPermissions?.readCrmContact === true
  const types = ISSUE_TYPES.flatMap((name): ForgeIssueType[] => {
    const type = answer.project?.workItemTypes.nodes.find(node => node.name === name)
    if (!type) {
      return []
    }
    const widgets = new Map(type.widgetDefinitions.map(widget => [widget.type, widget]))
    const status = widgets.get('STATUS')
    const statuses = metadata ? (status?.allowedStatuses ?? []).map((entry): ForgeIssueStatus => ({ id: entry.id, label: entry.name, color: entry.color, state: STATUS_STATES[entry.iconName ?? ''] ?? 'triage' })) : []
    const opening = status?.defaultOpenStatus?.id
    const parentTypes = (widgets.get('HIERARCHY')?.allowedParentTypes?.nodes ?? []).map(node => node.name)
    const parents = parentTypes.includes('Epic') ? 'epics' : parentTypes.some(parent => ISSUE_TYPES.includes(parent)) ? 'issues' : null
    return [{
      id: type.id,
      label: type.name,
      detail: null,
      statuses,
      defaultStatus: statuses.find(entry => entry.id === opening)?.id ?? statuses[0]?.id ?? null,
      customFields: metadata ? (widgets.get('CUSTOM_FIELDS')?.customFieldValues ?? []).flatMap(({ customField }) => customFieldOf(customField)) : [],
      parents,
      fields: {
        assignees: metadata && widgets.has('ASSIGNEES'),
        multipleAssignees: widgets.get('ASSIGNEES')?.allowsMultipleAssignees === true,
        labels: metadata && widgets.has('LABELS'),
        milestone: metadata && widgets.has('MILESTONE'),
        confidential: metadata,
        dates: metadata && widgets.has('START_AND_DUE_DATE'),
        weight: metadata && widgets.get('WEIGHT')?.editable !== false && widgets.has('WEIGHT'),
        healthStatus: metadata && widgets.has('HEALTH_STATUS'),
        iteration: metadata && widgets.has('ITERATION'),
        parent: metadata && parents !== null,
        linkedItems: widgets.has('LINKED_ITEMS'),
        contacts: contacts && widgets.has('CRM_CONTACTS'),
        projects: false
      }
    }]
  })
  const templates = (answer.namespace?.workItemDescriptionTemplates?.nodes ?? []).map((template): ForgeIssueTemplate => ({
    name: template.name,
    section: template.category,
    about: null,
    title: null,
    body: template.content ?? '',
    form: null,
    labels: [],
    assignees: [],
    type: null
  }))
  return {
    canCreate: answer.project.userPermissions?.createIssue === true && types.length > 0,
    templates,
    defaultTemplate: templates.find(template => template.name.toLowerCase() === 'default')?.name ?? null,
    defaultBody: settings.issues_template || null,
    blank: true,
    contactLinks: [],
    types
  }
}

/**
 * Reads a custom field of GitLab.
 * @param field The field, as the definition of the custom fields widget gives it.
 * @returns The field, none when it is no longer active or of a kind the devtool does not know.
 */
function customFieldOf (field: NonNullable<GitlabWidgetDefinition['customFieldValues']>[number]['customField']): ForgeCustomField[] {
  const type = CUSTOM_FIELD_TYPES[field.fieldType]
  if (!field.active || !type) {
    return []
  }
  return [{ id: field.id, name: field.name, type, options: (field.selectOptions ?? []).map(option => ({ id: option.id, name: option.value, color: null })) }]
}

/**
 * Writes the value of a custom field as GitLab takes it when a work item is created.
 * @param field The value given.
 * @returns The value.
 */
function customValueOf (field: ForgeCustomFieldValue): Record<string, unknown> {
  switch (field.type) {
    case 'singleSelect':
    case 'multiSelect':
      return { customFieldId: field.id, selectedOptionIds: field.options }
    case 'number':
      return { customFieldId: field.id, numberValue: field.value }
    case 'date':
      return { customFieldId: field.id, dateValue: field.value }
    case 'text':
      return { customFieldId: field.id, textValue: field.value }
  }
}

/**
 * Reads a page of the choices a form of issues of GitLab offers: the open iterations of the project and its groups,
 * the work items of its top group an issue may be the child of, or the contacts of that group.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param field What is listed.
 * @param search The words searched, empty for the first ones.
 * @param after Where the page starts, as the page before it gave it, null for the first page.
 * @returns The choices of the page, and where the next page starts, null after the last.
 * @throws {ForgeError} When GitLab refuses or fails, or lists no such choices.
 */
export async function readGitlabChoices (repository: ForgeRepository, token: string | null, field: ForgeChoiceField, search: string, after: string | null): Promise<{ next: string | null, options: ForgeChoice[] }> {
  const group = repository.path.split('/')[0]
  const page = 'pageInfo { hasNextPage endCursor }'
  const queries: Partial<Record<ForgeChoiceField, string>> = {
    iterations: `found: project(fullPath: $path) { list: iterations(search: $search, first: 20, after: $after, includeAncestors: true, state: opened) { nodes { id title startDate dueDate iterationCadence { title } } ${page} } }`,
    epics: `found: group(fullPath: $group) { list: workItems(search: $search, first: 20, after: $after, includeDescendants: true, types: [EPIC], state: opened) { nodes { id title reference(full: true) workItemType { name } } ${page} } }`,
    issues: `found: project(fullPath: $path) { list: workItems(search: $search, first: 20, after: $after, types: [${ISSUE_WORK_ITEMS.join(', ')}], state: opened) { nodes { id title reference(full: true) workItemType { name } } ${page} } }`,
    contacts: `found: group(fullPath: $group) { list: contacts(search: $search, first: 20, after: $after, state: active) { nodes { id firstName lastName email } ${page} } }`
  }
  const query = queries[field]
  if (!query) {
    throw new ForgeError(400, `GitLab lists no ${field}`)
  }
  const scope = field === 'iterations' || field === 'issues' ? { name: 'path', value: repository.path } : { name: 'group', value: group }
  const answer = await queryGitlab<{ found: { list: { nodes: GitlabChoiceNode[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } } | null }>(
    repository,
    token,
    () => `query ($${scope.name}: ID!, $search: String, $after: String) { ${query} }`,
    { [scope.name]: scope.value, search: search || null, after }
  )
  const list = answer.found?.list
  if (!list) {
    throw new ForgeError(404, `GitLab: no ${field} for ${repository.path}`)
  }
  return { next: list.pageInfo.hasNextPage ? list.pageInfo.endCursor : null, options: list.nodes.map(choiceOf) }
}

/** An iteration, a work item or a contact, as {@link readGitlabChoices} reads it. */
interface GitlabChoiceNode {
  id: string
  title?: string | null
  startDate?: string | null
  dueDate?: string | null
  iterationCadence?: { title: string } | null
  reference?: string
  workItemType?: { name: string }
  firstName?: string
  lastName?: string
  email?: string | null
}

/**
 * Reads a choice GitLab lists.
 * @param node The iteration, the work item or the contact.
 * @returns The choice; the detail of a work item starts with its type.
 */
function choiceOf (node: GitlabChoiceNode): ForgeChoice {
  if (node.workItemType) {
    return { id: node.id, label: node.title ?? '', detail: `${node.workItemType.name} · ${node.reference ?? ''}` }
  }
  if (node.firstName !== undefined) {
    return { id: node.id, label: `${node.firstName} ${node.lastName ?? ''}`.trim(), detail: node.email ?? null }
  }
  const dates = node.startDate && node.dueDate ? `${node.startDate} – ${node.dueDate}` : null
  return { id: node.id, label: node.title || dates || node.id, detail: [node.iterationCadence?.title, node.title ? dates : null].filter(Boolean).join(' · ') || null }
}

/** The identifiers GitLab gives the people, labels and milestone an issue is opened with. */
interface GitlabResolved {
  users: { nodes: { id: string, username: string }[] } | null
  project: ({
    milestones?: { nodes: { id: string, title: string }[] } | null
  } & Record<`label${number}`, { nodes: { id: string, title: string }[] } | null | undefined>) | null
}

/**
 * Opens an issue in a project of GitLab with every field given, the people, labels and milestone found by their names
 * first.
 * @param repository The repository.
 * @param token The access token.
 * @param input What the issue is opened with.
 * @returns The number of the issue and its address.
 * @throws {ForgeError} When a name given is not found, or when GitLab refuses or fails.
 */
export async function createGitlabIssue (repository: ForgeRepository, token: string | null, input: ForgeIssueInput): Promise<{ number: number, url: string }> {
  const labelVariables = Object.fromEntries(input.labels.map((label, index) => [`label${index}`, label]))
  const resolved = await queryGitlab<GitlabResolved>(
    repository,
    token,
    () => `query ($path: ID!, $usernames: [String!], $milestone: String, $users: Boolean!, $milestoned: Boolean!${input.labels.map((_, index) => `, $label${index}: String!`).join('')}) {
  users(usernames: $usernames) @include(if: $users) { nodes { id username } }
  project(fullPath: $path) {
    ${input.labels.map((_, index) => `label${index}: labels(title: $label${index}, includeAncestorGroups: true, first: 1) { nodes { id title } }`).join('\n    ')}
    milestones(title: $milestone, includeAncestors: true, first: 1) @include(if: $milestoned) { nodes { id title } }
  }
}`,
    {
      path: repository.path,
      usernames: input.assignees,
      milestone: input.milestone,
      users: input.assignees.length > 0,
      milestoned: input.milestone !== null,
      ...labelVariables
    }
  )
  const assigneeIds = idsOf(input.assignees, resolved.users?.nodes.map(node => [node.username, node.id]), 'person')
  const labelIds = idsOf(input.labels, input.labels.flatMap((_, index) => (resolved.project?.[`label${index}`]?.nodes ?? []).map((node): [string, string] => [node.title, node.id])), 'label')
  const milestoneId = input.milestone === null ? null : idsOf([input.milestone], resolved.project?.milestones?.nodes.map(node => [node.title, node.id]), 'milestone')[0]
  const custom = input.customFields.map(customValueOf)
  const created = await queryGitlab<{ result: { errors: string[], workItem: { iid: string, webUrl: string } | null } | null }>(
    repository,
    token,
    () => 'mutation ($input: WorkItemCreateInput!) { result: workItemCreate(input: $input) { errors workItem { iid webUrl } } }',
    {
      input: {
        projectPath: repository.path,
        workItemTypeId: input.type,
        title: input.title,
        descriptionWidget: { description: input.body },
        confidential: input.confidential,
        ...(assigneeIds.length ? { assigneesWidget: { assigneeIds } } : {}),
        ...(labelIds.length ? { labelsWidget: { labelIds } } : {}),
        ...(milestoneId ? { milestoneWidget: { milestoneId } } : {}),
        ...(input.startDate || input.dueDate ? { startAndDueDateWidget: { startDate: input.startDate, dueDate: input.dueDate, isFixed: true } } : {}),
        ...(input.weight !== null ? { weightWidget: { weight: input.weight } } : {}),
        ...(input.healthStatus ? { healthStatusWidget: { healthStatus: input.healthStatus } } : {}),
        ...(input.status ? { statusWidget: { status: input.status } } : {}),
        ...(input.iteration ? { iterationWidget: { iterationId: input.iteration } } : {}),
        ...(input.parent ? { hierarchyWidget: { parentId: input.parent } } : {}),
        ...(input.linkedItems.ids.length ? { linkedItemsWidget: { workItemsIds: input.linkedItems.ids, linkType: LINK_TYPES[input.linkedItems.type] } } : {}),
        ...(input.contacts.length ? { crmContactsWidget: { contactIds: input.contacts } } : {}),
        ...(custom.length ? { customFieldsWidget: custom } : {})
      }
    }
  )
  const workItem = created.result?.workItem
  if (created.result?.errors.length || !workItem) {
    throw new ForgeError(200, `GitLab: ${created.result?.errors.join(', ') || 'no work item created'}`)
  }
  return { number: Number(workItem.iid), url: workItem.webUrl }
}

/**
 * Gives the identifiers GitLab gave the names asked for, in the order asked.
 * @param names The names.
 * @param found Each name GitLab found, with its identifier.
 * @param what What the names are, for the refusal.
 * @returns The identifiers.
 * @throws {ForgeError} When GitLab did not find one of the names.
 */
function idsOf (names: readonly string[], found: [string, string][] | undefined, what: string): string[] {
  const byName = new Map(found ?? [])
  return names.map(name => {
    const id = byName.get(name)
    if (!id) {
      throw new ForgeError(404, `GitLab: no ${what} ${name}`)
    }
    return id
  })
}

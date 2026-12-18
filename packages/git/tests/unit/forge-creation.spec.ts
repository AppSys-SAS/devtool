import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ForgeIssueInput } from '@appsys-sas/devtool-shared'
import { createGitlabIssue, readGitlabChoices, readGitlabIssueForm } from '../../src/forge/gitlab/creation.js'
import { createGithubIssue, issueFormOf, readGithubChoices, readGithubIssueForm } from '../../src/forge/github/creation.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/api', webUrl: 'https://github.com/acme/api' }

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A call made to a forge: its address and its body read as JSON. */
interface Call {
  url: string
  body: { query?: string, variables?: Record<string, unknown> } | null
}

/**
 * Answers each call with a function of it, and keeps the calls made.
 * @param answer The answer to a call.
 * @returns The calls made, in order.
 */
function answering (answer: (call: Call) => unknown): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, body: typeof init.body === 'string' ? JSON.parse(init.body) as Call['body'] : null }
    calls.push(call)
    const value = answer(call)
    return value instanceof Response ? value : Response.json(value)
  }))
  return calls
}

/**
 * Writes what an issue is opened with, nothing set but its title, its description and its type.
 * @param changes What it is opened with besides.
 * @returns What the issue is opened with.
 */
function input (changes: Partial<ForgeIssueInput> = {}): ForgeIssueInput {
  return { title: 'Broken link', body: 'It breaks', type: 'T', confidential: false, assignees: [], labels: [], milestone: null, startDate: null, dueDate: null, weight: null, healthStatus: null, status: null, iteration: null, parent: null, linkedItems: { ids: [], type: 'related' }, contacts: [], projects: [], customFields: [], template: null, ...changes }
}

describe('the form of issues of GitLab', () => {
  const widgets = (...types: string[]): { type: string }[] => types.map(type => ({ type }))
  const issueType = {
    id: 'gid://gitlab/WorkItems::Type/1',
    name: 'Issue',
    widgetDefinitions: [
      ...widgets('ASSIGNEES', 'LABELS', 'MILESTONE', 'START_AND_DUE_DATE', 'WEIGHT', 'HEALTH_STATUS', 'ITERATION', 'LINKED_ITEMS', 'CRM_CONTACTS'),
      { type: 'STATUS', allowedStatuses: [{ id: 's1', name: 'To do', color: '#737278', iconName: 'status-waiting' }, { id: 's2', name: 'Doing', color: '#1f75cb', iconName: 'status-running' }, { id: 's3', name: 'New', color: null, iconName: 'status-unknown' }], defaultOpenStatus: { id: 's2' } },
      { type: 'CUSTOM_FIELDS', customFieldValues: [{ customField: { id: 'f1', name: 'Team', fieldType: 'SINGLE_SELECT', active: true, selectOptions: [{ id: 'o1', value: 'Core' }] } }, { customField: { id: 'f2', name: 'Old', fieldType: 'TEXT', active: false, selectOptions: null } }] },
      { type: 'HIERARCHY', allowedParentTypes: { nodes: [{ name: 'Epic' }] } }
    ]
  }
  const answer = (metadata: boolean, project: unknown = { userPermissions: { createIssue: true }, workItemTypes: { nodes: [{ id: 'e', name: 'Epic', widgetDefinitions: [] }, issueType, { id: 'gid://gitlab/WorkItems::Type/2', name: 'Task', widgetDefinitions: [...widgets('ASSIGNEES'), { type: 'HIERARCHY', allowedParentTypes: { nodes: [{ name: 'Issue' }] } }] }] } }): unknown => ({
    data: {
      project,
      namespace: { userPermissions: { setNewWorkItemMetadata: metadata, readCrmContact: true }, workItemDescriptionTemplates: { nodes: [{ name: 'Default', category: 'Group Acme', content: '## Steps' }, { name: 'Bug', category: 'Project', content: null }] } }
    }
  })

  it('offers the project types an issue opens as, each with its fields, statuses, custom fields and parents', async () => {
    answering(call => (call.url.endsWith('/graphql') ? answer(true) : { issues_template: 'Describe it' }))

    const form = await readGitlabIssueForm(GITLAB, 'token')

    expect(form).toMatchObject({ canCreate: true, defaultTemplate: 'Default', defaultBody: 'Describe it', blank: true })
    expect(form.templates).toEqual([
      expect.objectContaining({ name: 'Default', section: 'Group Acme', body: '## Steps', form: null }),
      expect.objectContaining({ name: 'Bug', section: 'Project', body: '' })
    ])
    expect(form.types.map(type => [type.label, type.parents])).toEqual([['Issue', 'epics'], ['Task', 'issues']])
    expect(form.types[0]).toMatchObject({
      statuses: [{ id: 's1', label: 'To do', color: '#737278', state: 'toDo' }, { id: 's2', label: 'Doing', color: '#1f75cb', state: 'inProgress' }, { id: 's3', label: 'New', color: null, state: 'triage' }],
      defaultStatus: 's2',
      customFields: [{ id: 'f1', name: 'Team', type: 'singleSelect', options: [{ id: 'o1', name: 'Core', color: null }] }],
      fields: { assignees: true, labels: true, milestone: true, confidential: true, dates: true, weight: true, healthStatus: true, iteration: true, parent: true, linkedItems: true, contacts: true, projects: false }
    })
  })

  it('offers to open no issue when the project has none of the types an issue opens as', async () => {
    answering(call => (call.url.endsWith('/graphql') ? answer(true, { userPermissions: { createIssue: true }, workItemTypes: { nodes: [{ id: 'e', name: 'Epic', widgetDefinitions: [] }] } }) : {}))

    expect(await readGitlabIssueForm(GITLAB, 'token')).toMatchObject({ canCreate: false, types: [] })
  })

  it('offers no field of the metadata of the issue to a person who may not set them', async () => {
    answering(call => (call.url.endsWith('/graphql') ? answer(false) : {}))

    const [type] = (await readGitlabIssueForm(GITLAB, 'token')).types

    expect(type).toMatchObject({ statuses: [], defaultStatus: null, customFields: [], fields: { assignees: false, labels: false, confidential: false, parent: false, weight: false, linkedItems: true } })
  })

  it('reads the form again without what the edition lacks when GitLab knows none of its widgets', async () => {
    const calls = answering(call => {
      if (!call.url.endsWith('/graphql')) {
        return {}
      }
      return call.body?.query?.includes('WorkItemWidgetDefinitionStatus')
        ? { errors: [{ message: 'Unknown type "WorkItemWidgetDefinitionStatus"' }] }
        : { data: { project: { userPermissions: { createIssue: true }, workItemTypes: { nodes: [{ id: 'i', name: 'Issue', widgetDefinitions: widgets('ASSIGNEES', 'LABELS') }] } }, namespace: { userPermissions: { setNewWorkItemMetadata: true } } } }
    })

    const form = await readGitlabIssueForm(GITLAB, 'token')

    expect(form.types[0]).toMatchObject({ statuses: [], fields: { assignees: true, labels: true, milestone: false } })
    expect(form.templates).toEqual([])
    expect(calls.filter(call => call.url.endsWith('/graphql'))).toHaveLength(2)
  })

  it('lists the iterations of the project, the epics of its top group and the issues of the project as choices', async () => {
    const calls = answering(call => {
      const query = call.body?.query ?? ''
      const nodes = query.includes('iterations')
        ? [{ id: 'it1', title: null, startDate: '2026-12-01', dueDate: '2026-12-14', iterationCadence: { title: 'Sprints' } }]
        : [{ id: 'w1', title: 'Payments', reference: 'team#3', workItemType: { name: 'Epic' } }]
      return { data: { found: { list: { nodes, pageInfo: { hasNextPage: true, endCursor: 'c2' } } } } }
    })

    expect(await readGitlabChoices(GITLAB, 'token', 'iterations', '', null)).toEqual({ next: 'c2', options: [{ id: 'it1', label: '2026-12-01 – 2026-12-14', detail: 'Sprints' }] })
    expect(await readGitlabChoices(GITLAB, 'token', 'epics', 'pay', null)).toEqual({ next: 'c2', options: [{ id: 'w1', label: 'Payments', detail: 'Epic · team#3' }] })
    await readGitlabChoices(GITLAB, 'token', 'issues', '', 'c2')
    expect(calls.map(call => call.body?.variables)).toEqual([
      { path: 'team/api', search: null, after: null },
      { group: 'team', search: 'pay', after: null },
      { path: 'team/api', search: null, after: 'c2' }
    ])
    await expect(readGitlabChoices(GITLAB, 'token', 'projects', '', null)).rejects.toThrow('GitLab lists no projects')
  })
})

describe('an issue opened on GitLab', () => {
  it('finds the people, labels, milestone and linked issues by their names, then opens the issue with every widget', async () => {
    const calls = answering(call => (call.body?.query?.startsWith('mutation')
      ? { data: { result: { errors: [], workItem: { iid: '42', webUrl: 'https://gitlab.example.dev/team/api/-/work_items/42' } } } }
      : { data: { users: { nodes: [{ id: 'u1', username: 'ada' }] }, project: { label0: { nodes: [{ id: 'l1', title: 'bug' }] }, milestones: { nodes: [{ id: 'm1', title: 'v2' }] } } } }))

    const created = await createGitlabIssue(GITLAB, 'token', input({
      assignees: ['ada'],
      labels: ['bug'],
      milestone: 'v2',
      confidential: true,
      startDate: '2026-12-01',
      dueDate: '2026-12-31',
      weight: 3,
      healthStatus: 'atRisk',
      status: 's2',
      iteration: 'it1',
      parent: 'w1',
      linkedItems: { ids: ['w7'], type: 'blockedBy' },
      contacts: ['c1'],
      customFields: [{ id: 'f1', type: 'singleSelect', options: ['o1'] }, { id: 'f2', type: 'text', value: '2026-01-01' }, { id: 'f3', type: 'date', value: '2026-01-02' }, { id: 'f4', type: 'number', value: 5 }]
    }))

    expect(created).toEqual({ number: 42, url: 'https://gitlab.example.dev/team/api/-/work_items/42' })
    expect(calls[0].body?.variables).toEqual({ path: 'team/api', usernames: ['ada'], milestone: 'v2', users: true, milestoned: true, label0: 'bug' })
    expect(calls[1].body?.variables?.input).toEqual({
      projectPath: 'team/api',
      workItemTypeId: 'T',
      title: 'Broken link',
      descriptionWidget: { description: 'It breaks' },
      confidential: true,
      assigneesWidget: { assigneeIds: ['u1'] },
      labelsWidget: { labelIds: ['l1'] },
      milestoneWidget: { milestoneId: 'm1' },
      startAndDueDateWidget: { startDate: '2026-12-01', dueDate: '2026-12-31', isFixed: true },
      weightWidget: { weight: 3 },
      healthStatusWidget: { healthStatus: 'atRisk' },
      statusWidget: { status: 's2' },
      iterationWidget: { iterationId: 'it1' },
      hierarchyWidget: { parentId: 'w1' },
      linkedItemsWidget: { workItemsIds: ['w7'], linkType: 'BLOCKED_BY' },
      crmContactsWidget: { contactIds: ['c1'] },
      customFieldsWidget: [
        { customFieldId: 'f1', selectedOptionIds: ['o1'] },
        { customFieldId: 'f2', textValue: '2026-01-01' },
        { customFieldId: 'f3', dateValue: '2026-01-02' },
        { customFieldId: 'f4', numberValue: 5 }
      ]
    })
  })

  it('opens nothing when a label is unknown, and tells why GitLab refused the work item', async () => {
    let refused = false
    const calls = answering(call => (call.body?.query?.startsWith('mutation')
      ? { data: { result: { errors: ['Title is too long'], workItem: null } } }
      : { data: { users: null, project: { label0: { nodes: refused ? [{ id: 'l1', title: 'bug' }] : [] }, milestones: null, workItems: null } } }))

    await expect(createGitlabIssue(GITLAB, 'token', input({ labels: ['bug'] }))).rejects.toThrow('GitLab: no label bug')
    expect(calls.filter(call => call.body?.query?.startsWith('mutation'))).toEqual([])
    refused = true
    await expect(createGitlabIssue(GITLAB, 'token', input({ labels: ['bug'] }))).rejects.toThrow('GitLab: Title is too long')
  })
})

describe('the issue forms of GitHub', () => {
  it('reads every kind of element, and the labels and assignees given as a list or a text', () => {
    const form = issueFormOf(`
name: Bug
description: Report a bug
title: "[Bug]: "
labels: bug, triage
assignees: [ada]
type: Bug
body:
  - type: markdown
    attributes: { value: Thanks }
  - type: input
    id: version
    attributes: { label: Version, placeholder: "1.0" }
    validations: { required: true }
  - type: textarea
    attributes: { label: Logs, render: shell }
  - type: dropdown
    attributes: { label: Browser, options: [Firefox, Chrome], multiple: true, default: 1 }
  - type: checkboxes
    attributes: { label: Terms, options: [{ label: I agree, required: true }, { label: Later }] }
  - type: unknown
    attributes: { label: Skipped }
`)

    expect(form).toEqual({
      name: 'Bug',
      section: null,
      about: 'Report a bug',
      title: '[Bug]: ',
      body: null,
      labels: ['bug', 'triage'],
      assignees: ['ada'],
      type: 'Bug',
      form: [
        { type: 'markdown', value: 'Thanks' },
        { type: 'input', id: 'version', label: 'Version', description: null, placeholder: '1.0', value: null, render: null, required: true },
        { type: 'textarea', id: null, label: 'Logs', description: null, placeholder: null, value: null, render: 'shell', required: false },
        { type: 'dropdown', id: null, label: 'Browser', description: null, options: ['Firefox', 'Chrome'], multiple: true, default: 1, required: false },
        { type: 'checkboxes', id: null, label: 'Terms', description: null, options: [{ label: 'I agree', required: true }, { label: 'Later', required: false }] }
      ]
    })
    expect(issueFormOf('name: [broken')).toBeNull()
    expect(issueFormOf('name: No body')).toBeNull()
  })

  it('reads the Markdown templates, the forms of the owner when the repository has none, and what the person may set', async () => {
    const calls = answering(call => {
      if (call.url.endsWith('/graphql')) {
        return {
          data: {
            repository: {
              viewerPermission: 'TRIAGE',
              viewerCanCreateIssues: true,
              isBlankIssuesEnabled: false,
              contactLinks: [{ name: 'Forum', url: 'https://forum.example.dev', about: 'Questions' }],
              issueTemplates: [{ name: 'Feature', about: 'Ask', title: null, body: '## Why', labels: { nodes: [{ name: 'idea' }] }, assignees: { nodes: [] }, type: null }],
              issueTypes: { nodes: [{ id: 'IT_1', name: 'Bug' }] },
              issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: 'F1', name: 'Priority', options: [{ id: 'P1', name: 'High', color: 'ff0000' }] }, { __typename: 'IssueFieldText', id: 'F2', name: 'Note' }] }
            }
          }
        }
      }
      if (call.url.endsWith('/repos/acme/api/contents/.github/ISSUE_TEMPLATE')) {
        return new Response('{}', { status: 404 })
      }
      if (call.url.endsWith('/repos/acme/.github/contents/.github/ISSUE_TEMPLATE')) {
        return [{ name: 'bug.yml', type: 'file' }, { name: 'config.yml', type: 'file' }, { name: 'notes.md', type: 'file' }]
      }
      return new Response('name: Bug\nbody:\n  - type: input\n    attributes: { label: Version }\n')
    })

    const form = await readGithubIssueForm(GITHUB, 'token')

    expect(form).toMatchObject({ canCreate: true, blank: false, contactLinks: [{ name: 'Forum', url: 'https://forum.example.dev', about: 'Questions' }] })
    expect(form.templates.map(template => [template.name, template.body, template.form?.length ?? null, template.labels])).toEqual([['Feature', '## Why', null, ['idea']], ['Bug', null, 1, []]])
    expect(form.types).toHaveLength(1)
    expect(form.types[0]).toMatchObject({
      id: 'IT_1',
      label: 'Bug',
      parents: 'issues',
      customFields: [{ id: 'F1', name: 'Priority', type: 'singleSelect', options: [{ id: 'P1', name: 'High', color: '#ff0000' }] }, { id: 'F2', name: 'Note', type: 'text', options: [] }],
      fields: { assignees: true, labels: true, milestone: true, projects: true, parent: true, confidential: false, dates: false }
    })
    expect(calls.map(call => call.url).filter(url => url.includes('ISSUE_TEMPLATE/'))).toEqual(['https://api.github.com/repos/acme/.github/contents/.github/ISSUE_TEMPLATE/bug.yml'])
  })

  it('offers a reader the issue alone, and reads the form again without the types and fields some tokens refuse', async () => {
    const queries: string[] = []
    answering(call => {
      if (!call.url.endsWith('/graphql')) {
        return new Response('{}', { status: 404 })
      }
      queries.push(call.body?.query ?? '')
      return call.body?.query?.includes('issueFields')
        ? { errors: [{ message: 'Field \'issueFields\' doesn\'t exist on type \'Repository\'' }] }
        : { data: { repository: { viewerPermission: 'READ', viewerCanCreateIssues: true, isBlankIssuesEnabled: true, contactLinks: [], issueTemplates: [] } } }
    })

    const form = await readGithubIssueForm(GITHUB, 'token')

    expect(form.types).toHaveLength(1)
    expect(form.types[0]).toMatchObject({ id: '', label: 'Issue', parents: null, customFields: [], fields: { assignees: false, labels: false, projects: false } })
    expect(queries).toHaveLength(2)
  })
})

describe('the choices of a form of issues of GitHub', () => {
  it('lists the projects of the repository and its open issues, and nothing else', async () => {
    const calls = answering(call => (call.body?.query?.includes('projectsV2')
      ? { data: { repository: { projectsV2: { nodes: [{ id: 'PVT_1', title: 'Roadmap', number: 3 }], pageInfo: { hasNextPage: false, endCursor: null } } } } }
      : { data: { search: { nodes: [{ id: 'I_1', number: 12, title: 'Login' }, {}], pageInfo: { hasNextPage: true, endCursor: 'n' } } } }))

    expect(await readGithubChoices(GITHUB, 'token', 'projects', 'road', null)).toEqual({ next: null, options: [{ id: 'PVT_1', label: 'Roadmap', detail: '#3' }] })
    expect(await readGithubChoices(GITHUB, 'token', 'issues', 'log', null)).toEqual({ next: 'n', options: [{ id: 'I_1', label: 'Login', detail: '#12' }] })
    expect(calls[1].body?.variables).toEqual({ query: 'repo:acme/api is:issue is:open log', after: null })
    await expect(readGithubChoices(GITHUB, 'token', 'iterations', '', null)).rejects.toThrow('GitHub lists no iterations')
  })
})

describe('an issue opened on GitHub', () => {
  it('finds the people, labels and milestone by their names, then opens the issue with every field', async () => {
    const calls = answering(call => (call.body?.query?.startsWith('mutation')
      ? { data: { result: { issue: { number: 12, url: 'https://github.com/acme/api/issues/12' } } } }
      : { data: { user0: { id: 'U_1', login: 'ada' }, repository: { id: 'R_1', label0: { id: 'L_1', name: 'bug' }, milestones: { nodes: [{ id: 'M_0', title: 'v2.1' }, { id: 'M_1', title: 'v2' }] } } } }))

    expect(await createGithubIssue(GITHUB, 'token', input({
      type: 'IT_1',
      assignees: ['ada'],
      labels: ['bug'],
      milestone: 'v2',
      projects: ['PVT_1'],
      parent: 'I_9',
      customFields: [{ id: 'F1', type: 'singleSelect', options: ['P1'] }, { id: 'F2', type: 'multiSelect', options: ['A', 'B'] }, { id: 'F3', type: 'number', value: 2 }]
    }))).toEqual({ number: 12, url: 'https://github.com/acme/api/issues/12' })
    expect(calls[0].body?.variables).toEqual({ owner: 'acme', name: 'api', user0: 'ada', label0: 'bug', milestone: 'v2', milestoned: true })
    expect(calls[1].body?.variables?.input).toEqual({
      repositoryId: 'R_1',
      title: 'Broken link',
      body: 'It breaks',
      assigneeIds: ['U_1'],
      labelIds: ['L_1'],
      milestoneId: 'M_1',
      issueTypeId: 'IT_1',
      projectV2Ids: ['PVT_1'],
      parentIssueId: 'I_9',
      issueFields: [{ fieldId: 'F1', singleSelectOptionId: 'P1' }, { fieldId: 'F2', multiSelectOptionIds: ['A', 'B'] }, { fieldId: 'F3', numberValue: 2 }]
    })
  })

  it('opens nothing when a person GitHub does not know is assigned', async () => {
    const calls = answering(() => ({ data: { user0: null, repository: { id: 'R_1', milestones: { nodes: [] } } } }))

    await expect(createGithubIssue(GITHUB, 'token', input({ type: '', assignees: ['ghost'] }))).rejects.toThrow('GitHub: no person ghost')
    expect(calls).toHaveLength(1)
  })
})

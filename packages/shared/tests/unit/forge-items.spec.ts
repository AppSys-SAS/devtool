import { describe, expect, it } from 'vitest'
import { agentPrompt, DEFAULT_FORGE_FILTERS, DEFAULT_FORGE_LIST_QUERY, type ForgeEntry, forgeCriteriaKeep, forgeCriteriaQuery, forgeListQuery, OPEN_ITEMS } from '../../src/forge-items.js'
import type { ForgeCriteria, IssuePayload, PullRequestPayload } from '../../src/types.js'

const BASE = {
  title: 'Title',
  url: 'https://github.com/example/api/pull/1',
  author: { username: 'ada', name: 'Ada Lovelace', avatarUrl: null, url: null },
  body: '',
  createdAt: '2026-11-30T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  milestone: null,
  comments: 0,
  assignees: []
}

/**
 * Builds a pull request.
 * @param fields What differs from an open pull request of someone else, without labels.
 * @returns The pull request with its kind.
 */
function pullRequest (fields: Partial<PullRequestPayload> = {}): ForgeEntry {
  const item: PullRequestPayload = {
    ...BASE,
    number: 1,
    labels: [],
    state: 'open',
    mine: false,
    assigned: false,
    branch: 'feature',
    base: 'main',
    draft: false,
    checks: null,
    review: null,
    reviewRequested: false,
    reviewers: [],
    approvals: { given: 0, required: null },
    ...fields
  }
  return { kind: 'pullRequests', item }
}

/**
 * Builds an issue.
 * @param fields What differs from an open issue of someone else, without labels.
 * @returns The issue with its kind.
 */
function issue (fields: Partial<IssuePayload> = {}): ForgeEntry {
  return { kind: 'issues', item: { ...BASE, number: 2, labels: [], state: 'open', mine: false, assigned: false, ...fields } }
}

/**
 * Builds criteria from those of the open items.
 * @param fields The criteria that differ.
 * @returns The criteria.
 */
function criteria (fields: Partial<ForgeCriteria>): ForgeCriteria {
  return { ...OPEN_ITEMS, ...fields }
}

describe('forgeCriteriaKeep', () => {
  it('keeps the open items only by default', () => {
    expect(forgeCriteriaKeep(OPEN_ITEMS, pullRequest())).toBe(true)
    expect(forgeCriteriaKeep(OPEN_ITEMS, pullRequest({ state: 'merged' }))).toBe(false)
    expect(forgeCriteriaKeep(OPEN_ITEMS, issue({ state: 'closed' }))).toBe(false)
    expect(forgeCriteriaKeep(criteria({ states: ['merged', 'closed'] }), pullRequest({ state: 'merged' }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ states: ['merged', 'closed'] }), pullRequest())).toBe(false)
  })

  it('needs every label', () => {
    const labels = [{ name: 'bug', color: null }, { name: 'code::to-review', color: '#ff0000' }]
    expect(forgeCriteriaKeep(criteria({ labels: ['code::to-review', 'bug'] }), pullRequest({ labels }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ labels: ['bug', 'docs'] }), pullRequest({ labels }))).toBe(false)
  })

  it('tells the items of the person from the others, and the drafts from the others', () => {
    expect(forgeCriteriaKeep(criteria({ author: true }), pullRequest({ mine: true }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ author: true }), pullRequest())).toBe(false)
    expect(forgeCriteriaKeep(criteria({ author: false }), pullRequest({ mine: true }))).toBe(false)
    expect(forgeCriteriaKeep(criteria({ reviewer: true }), pullRequest({ reviewRequested: true }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ reviewer: true }), pullRequest())).toBe(false)
    expect(forgeCriteriaKeep(criteria({ assignee: true }), issue({ assigned: true }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ assignee: false }), pullRequest({ assigned: true }))).toBe(false)
    expect(forgeCriteriaKeep(criteria({ draft: true }), pullRequest({ draft: true }))).toBe(true)
    expect(forgeCriteriaKeep(criteria({ draft: false }), pullRequest({ draft: true }))).toBe(false)
    expect(forgeCriteriaKeep(criteria({ draft: false }), issue())).toBe(true)
  })

  it('needs every criterion together', () => {
    const toFix = criteria({ labels: ['to-fix'], author: true })
    expect(forgeCriteriaKeep(toFix, pullRequest({ mine: true, labels: [{ name: 'to-fix', color: null }] }))).toBe(true)
    expect(forgeCriteriaKeep(toFix, pullRequest({ labels: [{ name: 'to-fix', color: null }] }))).toBe(false)
    expect(forgeCriteriaKeep(toFix, pullRequest({ mine: true }))).toBe(false)
  })

  it('gives by default the tabs of each state and All, then Mine and Review requested for pull requests, Assigned and Mine for issues', () => {
    const tabs = (entry: ForgeEntry): string[] => DEFAULT_FORGE_FILTERS[entry.kind].filter(filter => forgeCriteriaKeep(filter.criteria, entry)).map(filter => filter.name)
    expect(DEFAULT_FORGE_FILTERS.pullRequests.map(filter => filter.name)).toEqual(['Open', 'Merged', 'Closed', 'All', 'Mine', 'Review requested'])
    expect(DEFAULT_FORGE_FILTERS.issues.map(filter => filter.name)).toEqual(['Open', 'Closed', 'All', 'Assigned', 'Mine'])
    expect(tabs(pullRequest({ reviewRequested: true, mine: true }))).toEqual(['Open', 'All', 'Mine', 'Review requested'])
    expect(tabs(pullRequest({ state: 'merged' }))).toEqual(['Merged', 'All'])
    expect(tabs(pullRequest({ state: 'closed', reviewRequested: true }))).toEqual(['Closed', 'All'])
    expect(tabs(issue({ state: 'closed', assigned: true }))).toEqual(['Closed', 'All'])
  })
})

describe('forgeListQuery', () => {
  it('keeps what a query holds in the expected form, and the default of the rest', () => {
    expect(forgeListQuery({
      state: 'merged',
      search: '  login  ',
      author: { username: 'ada', exclude: true },
      assignee: { username: '  ' },
      reviewer: { username: 'bob' },
      labels: ['bug', 'bug', 3, ' docs '],
      milestone: 'v2',
      draft: false,
      sort: 'updatedAsc'
    }, 'pullRequests')).toEqual({
      state: 'merged',
      search: 'login',
      author: { username: 'ada', exclude: true },
      assignee: null,
      reviewer: { username: 'bob', exclude: false },
      labels: ['bug', 'docs'],
      milestone: 'v2',
      draft: false,
      sort: 'updatedAsc'
    })
    expect(forgeListQuery('anything', 'pullRequests')).toEqual(DEFAULT_FORGE_LIST_QUERY)
    expect(forgeListQuery({ state: 'nope', sort: 'random' }, 'pullRequests')).toEqual(DEFAULT_FORGE_LIST_QUERY)
  })

  it('keeps no reviewer, no draft and no merged state for issues', () => {
    expect(forgeListQuery({ state: 'merged', reviewer: { username: 'bob' }, draft: true }, 'issues')).toEqual(DEFAULT_FORGE_LIST_QUERY)
  })
})

describe('forgeCriteriaQuery', () => {
  it('turns criteria about the person into filters on the person, left out when false', () => {
    expect(forgeCriteriaQuery(criteria({ reviewer: true, author: false, labels: ['bug'], draft: false }), 'ada', 'pullRequests')).toEqual({
      ...DEFAULT_FORGE_LIST_QUERY,
      author: { username: 'ada', exclude: true },
      reviewer: { username: 'ada', exclude: false },
      labels: ['bug'],
      draft: false
    })
  })

  it('lists every state for criteria keeping several, and none about the person without knowing the person', () => {
    expect(forgeCriteriaQuery(criteria({ states: ['merged', 'closed'] }), null, 'pullRequests')).toEqual({ ...DEFAULT_FORGE_LIST_QUERY, state: 'all' })
    expect(forgeCriteriaQuery(criteria({ states: ['merged'] }), null, 'pullRequests')).toEqual({ ...DEFAULT_FORGE_LIST_QUERY, state: 'merged' })
    expect(forgeCriteriaQuery(criteria({ assignee: true }), null, 'issues')).toBeNull()
  })
})

describe('agentPrompt', () => {
  it('gives the username of the author', () => {
    expect(agentPrompt('%{ADT:PR_AUTHOR} %{ADT:ISSUE_AUTHOR}', pullRequest())).toBe('ada %{ADT:ISSUE_AUTHOR}')
  })
})

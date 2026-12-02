import { describe, expect, it } from 'vitest'
import { DEFAULT_FORGE_FILTERS, type ForgeEntry, forgeCriteriaKeep, OPEN_ITEMS } from '../../src/forge-items.js'
import type { ForgeCriteria, IssuePayload, PullRequestPayload } from '../../src/types.js'

const BASE = { title: 'Title', url: 'https://github.com/example/api/pull/1', author: 'ada', body: '', updatedAt: '2026-12-01T10:00:00Z', assignees: [] }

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
  return { kind: 'issues', item: { ...BASE, number: 2, labels: [], state: 'open', mine: false, assigned: false, comments: 0, ...fields } }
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

  it('gives the pull requests the tabs Open, Review requested, Mine and Draft by default', () => {
    const tabs = (entry: ForgeEntry): string[] => DEFAULT_FORGE_FILTERS[entry.kind].filter(filter => forgeCriteriaKeep(filter.criteria, entry)).map(filter => filter.name)
    expect(tabs(pullRequest({ reviewRequested: true, mine: true, draft: true }))).toEqual(['Open', 'Review requested', 'Mine', 'Draft'])
    expect(tabs(issue({ assigned: true, mine: true }))).toEqual(['Open', 'Assigned', 'Mine'])
    expect(tabs(pullRequest({ state: 'closed', reviewRequested: true }))).toEqual([])
  })
})

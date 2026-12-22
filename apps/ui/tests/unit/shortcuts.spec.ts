import type { ForgeItemState, IntegrationDefinition, PullRequestPayload } from '@appsys-sas/devtool-shared'
import { OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import { describe, expect, it, vi } from 'vitest'
import { integrationShortcuts } from '@/lib/shortcuts'
import forgeItemsStore from '@/stores/forge-items'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

/**
 * Builds a web integration.
 * @param slug The slug of the integration.
 * @param embed Whether it is shown in a page of the devtool.
 * @returns The integration.
 */
function integration (slug: string, embed: boolean): IntegrationDefinition {
  return { slug, name: slug.toUpperCase(), type: 'web', icon: 'lucide:app-window', url: `https://${slug}.example.dev`, embed, rightSidebar: true, provider: null, filters: [], agentActions: [], badge: false, refresh: 0, mcp: null, mcpTarget: null }
}

/**
 * Builds a pull request.
 * @param number Its number.
 * @param fields Its state, labels and whether a review of the person is requested.
 * @param fields.state Its state.
 * @param fields.labels The names of its labels.
 * @param fields.reviewRequested Whether a review of the person is requested.
 * @returns The pull request.
 */
function pullRequest (number: number, { state = 'open', labels = [], reviewRequested = false }: { state?: ForgeItemState, labels?: string[], reviewRequested?: boolean }): PullRequestPayload {
  return {
    number,
    title: `#${number}`,
    url: `https://github.com/example/api/pull/${number}`,
    author: { username: 'ada', name: 'Ada', avatarUrl: null, url: null },
    body: '',
    labels: labels.map(name => ({ name, color: null })),
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    state,
    milestone: null,
    comments: 0,
    mine: false,
    assignees: [],
    assigned: false,
    branch: 'feature',
    base: 'main',
    draft: false,
    checks: null,
    review: null,
    reviewRequested,
    reviewers: [],
    approvals: { given: 0, required: null }
  }
}

describe('integration shortcuts', () => {
  const integrations = [integration('mail', false), integration('docs', true)]

  it('gives the integrations of the configuration listed, in order, their pages under no section', () => {
    const shortcuts = integrationShortcuts(integrations, [
      { type: 'integration', slug: 'docs', index: 0 },
      { type: 'integration', slug: 'ghost', index: 0 },
      { type: 'command', slug: 'mail', index: 0 },
      { type: 'integration', slug: 'mail', index: 0 }
    ])
    expect(shortcuts.map(({ key, name, icon, route }) => ({ key, name, icon, route }))).toEqual([
      { key: 'integration:docs', name: 'DOCS', icon: 'lucide:app-window', route: { name: 'integration', params: { integration: 'docs' } } },
      { key: 'integration:mail', name: 'MAIL', icon: 'lucide:app-window', route: null }
    ])
  })

  it('gives the integrations of a section their pages under the section', () => {
    const [shortcut] = integrationShortcuts(integrations, [{ type: 'integration', slug: 'docs', index: 0 }], 'web')
    expect(shortcut.route).toEqual({ name: 'project-integration', params: { projectSlug: 'web', integration: 'docs' } })
  })
})

describe('the count of an integration listing pull requests', () => {
  const pulls: IntegrationDefinition = {
    ...integration('pulls', false),
    type: 'pullRequests',
    badge: true,
    filters: [
      { slug: 'open', name: 'Open', badge: false, criteria: OPEN_ITEMS },
      { slug: 'review', name: 'Review requested', badge: true, criteria: { ...OPEN_ITEMS, reviewer: true } },
      { slug: 'bugs', name: 'Bugs', badge: true, criteria: { ...OPEN_ITEMS, labels: ['bug'] } }
    ]
  }

  /**
   * Gives the count of the shortcut of an integration of the section `web`.
   * @param shown The integration.
   * @returns Its count, undefined when none is shown.
   */
  function countOf (shown: IntegrationDefinition): number | undefined {
    return integrationShortcuts([shown], [{ type: 'integration', slug: shown.slug, index: 0 }], 'web')[0]?.count
  }

  it('counts each item kept by a filter with badge once, and nothing with badge off', () => {
    forgeItemsStore.load([{
      key: 'web/pulls',
      kind: 'pullRequests',
      counts: {},
      home: {},
      homeError: null,
      viewer: 'grace',
      updatedAt: '2026-12-01T10:00:00Z',
      loading: false,
      error: null,
      items: [
        pullRequest(1, { reviewRequested: true, labels: ['bug'] }),
        pullRequest(2, { reviewRequested: true }),
        pullRequest(3, { labels: ['bug'] }),
        pullRequest(4, { labels: ['bug', 'docs'] }),
        pullRequest(5, {}),
        pullRequest(6, { state: 'merged', reviewRequested: true, labels: ['bug'] })
      ]
    }])

    expect(countOf(pulls)).toBe(4)
    expect(countOf({ ...pulls, badge: false })).toBeUndefined()
    expect(countOf({ ...pulls, filters: pulls.filters.map(filter => ({ ...filter, badge: false })) })).toBeUndefined()
  })

  it('adds the counts of the forge of the filters with badge once it counted each of them', () => {
    const state = { key: 'web/pulls', kind: 'pullRequests' as const, viewer: 'grace', updatedAt: '2026-12-01T10:00:00Z', loading: false, error: null, homeError: null, home: {}, items: [pullRequest(1, { reviewRequested: true })] }

    forgeItemsStore.load([{ ...state, counts: { open: 45, review: 6, bugs: 3 } }])
    expect(countOf(pulls)).toBe(9)

    forgeItemsStore.load([{ ...state, counts: { open: 45, review: 6 } }])
    expect(countOf(pulls)).toBe(1)
  })
})

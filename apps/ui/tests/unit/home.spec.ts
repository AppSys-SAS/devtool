import type { ForgeItemsPayload, HomeBlock, IntegrationDefinition, ProjectDefinition, PullRequestPayload, StreamUpdatePayload } from '@appsys-sas/devtool-shared'
import { defaultHomeFilters, OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { homeContent, homeShown, limitGroups, wideBlocks } from '@/lib/home'
import bootstrapStore from '@/stores/bootstrap'
import certificatesStore from '@/stores/certificates'
import { CommandStreamStore } from '@/stores/command-stream'
import configStore from '@/stores/config'
import forgeItemsStore from '@/stores/forge-items'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

/**
 * Builds an integration listing the pull requests of a repository.
 * @param url The address of the repository.
 * @returns The integration.
 */
function pulls (url: string): IntegrationDefinition {
  return { slug: 'pulls', name: 'Pull requests', type: 'pullRequests', icon: 'lucide:git-pull-request', url, embed: false, rightSidebar: true, provider: null, filters: [], agentActions: [], badge: true, refresh: 5, mcp: null, mcpTarget: null }
}

/**
 * Builds a section with its projects, each with its integrations.
 * @param slug The slug of the section.
 * @param directories The integrations of each project, by slug.
 * @param base The section it is a copy of in the worktree `login`, none for a section itself.
 * @returns The section.
 */
function section (slug: string, directories: Record<string, IntegrationDefinition[]>, base?: string): ProjectDefinition {
  return {
    slug,
    name: slug.toUpperCase(),
    integrations: [],
    worktree: base === undefined ? null : { name: 'login', base },
    directories: Object.fromEntries(Object.entries(directories).map(([project, integrations]) => [project, { slug: project, name: project.toUpperCase(), integrations, loadBalancer: {} }]))
  } as unknown as ProjectDefinition
}

/**
 * Builds the state of the pull requests of an integration.
 * @param key The integration.
 * @param items Its pull requests, open ones of others unless told otherwise.
 * @param state What else the state holds.
 * @param home The pull requests read for the home page alone.
 * @returns The state.
 */
function read (key: string, items: Partial<PullRequestPayload>[], state: Partial<ForgeItemsPayload> = {}, home: Partial<PullRequestPayload>[] = []): ForgeItemsPayload {
  const complete = (item: Partial<PullRequestPayload>): Partial<PullRequestPayload> => ({ state: 'open', labels: [], mine: false, assigned: false, reviewRequested: false, draft: false, updatedAt: '2026-12-01T10:00:00Z', ...item })
  return {
    key,
    kind: 'pullRequests',
    viewer: 'ada',
    updatedAt: '2026-12-01T10:00:00Z',
    loading: false,
    error: null,
    counts: {},
    homeError: null,
    items: items.map(complete),
    home: { query: home.map(complete) },
    ...state
  } as ForgeItemsPayload
}

/**
 * Adds a terminal to those of the devtool.
 * @param slug Its slug.
 * @param payload Where it is and where it stands.
 */
function addStream (slug: string, payload: Partial<StreamUpdatePayload>): void {
  const stream = new CommandStreamStore()
  stream.update({ slug, name: slug, projectSlug: null, directorySlug: null, primary: false, runningDate: 1, stoppedDate: null, exitCode: null, outdated: null, ...payload } as StreamUpdatePayload)
  configStore.commandStreams.value.push(stream)
}

const COMMON = { slug: 'block', name: null, size: 'full' as const, limit: null, only: null, ignore: [] }
const REVIEWS: HomeBlock = { ...COMMON, type: 'pullRequests', filters: defaultHomeFilters('pullRequests') }

beforeEach(() => {
  const shop = 'https://github.com/acme/shop'
  configStore.projects.value = {
    'apps': section('apps', { shop: [pulls(shop)], cart: [pulls(`${shop}/`)], docs: [pulls('https://github.com/acme/docs')] }),
    'tools': section('tools', { ops: [] }),
    'apps@login': section('apps@login', { shop: [] }, 'apps')
  }
  configStore.sidebar.value = { ...configStore.sidebar.value, sections: ['tools', 'apps'] }
  configStore.commandStreams.value = []
  configStore.warnings.value = []
  configStore.integrations.value = []
  forgeItemsStore.load([])
  bootstrapStore.load([])
  certificatesStore.load([])
})

/**
 * Lists the pull requests a block shows by the filter keeping them, each as its repository and number.
 * @param block The block.
 * @returns The rows of each filter, in order, null without the block.
 */
function requestsOf (block: HomeBlock): [string, string[]][] | null {
  const content = homeContent(block)
  return content?.type === 'pullRequests' ? content.groups.map(group => [group.key, group.rows.map(row => `${row.repository} ${row.entry.item.number}`)]) : null
}

describe('the pull requests of the home page', () => {
  it('groups them by filter, each once under the first one keeping it whichever integration gives it, the last changed first', () => {
    forgeItemsStore.load([
      read('apps/shop/pulls', [{ number: 1, mine: true }, { number: 2, mine: true, updatedAt: '2026-12-02T10:00:00Z' }, { number: 3 }]),
      read('apps/cart/pulls', [{ number: 1, mine: true, reviewRequested: true, updatedAt: '2026-11-30T10:00:00Z' }, { number: 2, reviewRequested: true, updatedAt: '2026-12-02T10:00:00Z' }]),
      read('apps/docs/pulls', [{ number: 1, mine: true, updatedAt: '2026-12-03T10:00:00Z' }])
    ])

    expect(requestsOf(REVIEWS)).toEqual([['review-requested', ['SHOP 2']], ['mine', ['DOCS 1', 'SHOP 1']]])
    expect(requestsOf({ ...REVIEWS, only: [{ type: 'project', slug: 'docs' }] })).toEqual([['mine', ['DOCS 1']]])
    expect(requestsOf({ ...REVIEWS, ignore: [{ type: 'section', slug: 'apps' }] })).toBeNull()
  })

  it('adds those read for the page alone, one read since in another state never coming back as it was', () => {
    forgeItemsStore.load([read('apps/shop/pulls', [{ number: 5, mine: true, state: 'merged' }], {}, [{ number: 5, mine: true }, { number: 900, mine: true }])])

    expect(requestsOf(REVIEWS)).toEqual([['mine', ['SHOP 900']]])

    const closed: HomeBlock = { ...REVIEWS, filters: [{ slug: 'closed', name: 'Closed', badge: false, criteria: { ...OPEN_ITEMS, states: ['closed'] } }] }
    forgeItemsStore.load([read('apps/shop/pulls', [{ number: 7 }], {}, [{ number: 7, state: 'closed', updatedAt: '2026-12-01T10:00:05Z' }])])
    expect(requestsOf(closed)).toEqual([['closed', ['SHOP 7']]])
  })

  it('keeps the block without any, telling how the read of each repository goes, once whatever the integrations reading it', () => {
    forgeItemsStore.load([
      read('apps/shop/pulls', [], { updatedAt: null, loading: true }),
      read('apps/cart/pulls', [], { updatedAt: null }),
      read('apps/docs/pulls', [], { updatedAt: null, homeError: 'GitHub 401: Bad credentials' })
    ])
    expect(homeContent(REVIEWS)).toMatchObject({
      groups: [],
      repositories: [
        { name: 'SHOP', keys: ['apps/shop/pulls', 'apps/cart/pulls'], unread: true, reading: true, error: null },
        { name: 'DOCS', keys: ['apps/docs/pulls'], unread: false, reading: false, error: 'GitHub 401: Bad credentials' }
      ]
    })

    forgeItemsStore.load([read('apps/shop/pulls', []), read('apps/cart/pulls', [], { updatedAt: '2026-12-01T09:00:00Z' }), read('apps/docs/pulls', [])])
    expect(homeContent(REVIEWS)).toMatchObject({ groups: [], repositories: [{ unread: false, readAt: '2026-12-01T09:00:00Z' }, { unread: false }] })
  })
})

describe('the width of the blocks', () => {
  it('puts two half blocks in a row side by side, one alone on its row as wide as the page', () => {
    const wide = (...sizes: HomeBlock['size'][]): string[] => [...wideBlocks(sizes.map((size, index) => ({ slug: String(index), size })))]

    expect(wide('half', 'half', 'half', 'full', 'half')).toEqual(['2', '3', '4'])
    expect(wide('full', 'half', 'half')).toEqual(['0'])
  })
})

describe('the commands of the home page', () => {
  it('shows those running by section, in the order of the sidebar, a copy in a worktree with its section', () => {
    addStream('shop', { projectSlug: 'apps', directorySlug: 'shop', primary: true })
    addStream('shop-login', { projectSlug: 'apps@login', directorySlug: 'shop', primary: true })
    addStream('ops', { projectSlug: 'tools', directorySlug: 'ops' })
    addStream('shell', {})
    addStream('done', { projectSlug: 'apps', directorySlug: 'docs', stoppedDate: 2, exitCode: 0 })

    const running = (block: Partial<HomeBlock>): unknown => {
      const content = homeContent({ ...COMMON, type: 'running', ...block } as HomeBlock)
      return content?.type === 'running' ? content.groups.map(group => [group.name, group.rows.map(row => row.stream.slug)]) : null
    }
    expect(running({})).toEqual([['TOOLS', ['ops']], ['APPS', ['shop', 'shop-login']], ['Other terminals', ['shell']]])
    expect(running({ only: [{ type: 'section', slug: 'apps' }], ignore: [{ type: 'project', slug: 'docs' }] })).toEqual([['APPS', ['shop', 'shop-login']]])
  })

  it('asks for attention on those that failed or run with old values only', () => {
    addStream('fine', { projectSlug: 'apps', directorySlug: 'shop' })
    addStream('broken', { projectSlug: 'apps', directorySlug: 'shop', stoppedDate: 2, exitCode: 1 })
    addStream('old', { projectSlug: 'apps', directorySlug: 'docs', outdated: 'values' })

    expect(homeContent({ ...COMMON, type: 'attention' })).toMatchObject({ rows: [{ type: 'failed', command: { place: ['APPS', 'SHOP'] } }, { type: 'outdated', command: { place: ['APPS', 'DOCS'] } }] })
    expect(homeContent({ ...COMMON, type: 'attention', only: [{ type: 'project', slug: 'ops' }] })).toBeNull()
  })
})

describe('what the settings of the server leave out', () => {
  it('is what the blocks show: the setup to do, the certificates to renew, the warnings and the integrations of the links', () => {
    const task = { name: 'Tools', command: null, reason: 'Missing', failure: null, checking: false, checkedAt: 1, postponed: false, attended: false, tag: null }
    bootstrapStore.load([{ ...task, slug: 'tools', status: 'todo' }, { ...task, slug: 'ready', status: 'done' }])
    const certificate = { issuer: null, error: null, trigger: null, warnDays: 30, renewal: null, skipped: false, push: [] }
    certificatesStore.load([{ ...certificate, name: 'old.example.dev', expiresAt: '2020-01-01T00:00:00Z' }, { ...certificate, name: 'new.example.dev', expiresAt: '2999-01-01T00:00:00Z' }])
    configStore.warnings.value = ['adt.home: wrong.']
    const web = { ...pulls('https://mail.example.dev'), type: 'web' as const }
    configStore.integrations.value = [{ ...web, slug: 'mail' }, { ...web, slug: 'docs' }]

    const attention = homeContent({ ...COMMON, type: 'attention' })!
    const links = homeContent({ ...COMMON, type: 'links', links: [{ type: 'integration', slug: 'mail' }] })!
    const all = { integrations: new Set(['mail']), tasks: new Set(['tools']), certificates: new Set(['old.example.dev']), warnings: new Set(['adt.home: wrong.']) }
    expect(homeShown([attention, links], [])).toEqual(all)

    const limited = homeContent({ ...COMMON, type: 'attention', limit: 1 })!
    expect(homeShown([limited, links], [])).toEqual({ ...all, certificates: new Set(), warnings: new Set() })
    expect(homeShown([limited, links], ['block'])).toEqual(all)
  })
})

describe('the limit of a block', () => {
  it('counts the rows of every group together, the groups past it left out', () => {
    const groups = [{ key: 'a', name: 'A', rows: [1, 2] }, { key: 'b', name: 'B', rows: [3, 4] }, { key: 'c', name: 'C', rows: [5] }]

    expect(limitGroups(groups, 3).map(({ key, rows }) => [key, rows])).toEqual([['a', [1, 2]], ['b', [3]]])
    expect(limitGroups(groups, null)).toEqual(groups)
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ForgeError, LIST_PAGE_SIZE, LIST_SIZE, type MediaChange, type MediaSource } from '@appsys-sas/devtool-git'
import type { ForgeAction, ForgeItemPayload, ForgeItemsPayload, ForgeListPayload, ForgeListQuery, ForgeReportsPayload, HomeBlock, IntegrationDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DEFAULT_AGENT_ACTIONS, DEFAULT_FORGE_FILTERS, DEFAULT_FORGE_LIST_QUERY, FORGE_COMPARED_BRANCHES, forgeComparisonTarget, logger, OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandAutomation } from '../../src/command-automation.js'
import { integrationAutomationKey } from '../../src/configure.js'
import { DevtoolForgeItems } from '../../src/forge-items.js'
import { GitMediaShelf } from '../../src/git-media.js'

/** The settings of the devtool the items read: no repository of the Git page, no block of the home page. */
const NO_GIT = { git: { repositories: [], ignore: [] }, home: [] }

let folder: string

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-forge-items-'))
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('the token of an integration', () => {
  it('fails without quoting the command reading it, its output or the file read, in the state and the log', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }, { 'main/pulls': '{{ $(echo secret-1 >&2; exit 2) }}' })

    await items.refresh('main/pulls')

    expect(published.find(state => state.key === 'main/pulls')?.error).toBe('the token cannot be read: a command failed with exit code 2')
    expect(JSON.stringify([published, vi.mocked(logger.warn).mock.calls])).not.toMatch(/secret|echo/)
  })

  it('keeps the token read for a new configuration when a read started before it fails', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    const automations = { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }
    const token = async (): Promise<string | null> => {
      const forge = items as unknown as { token: (key: string, source: unknown) => Promise<string | null>, _sources: Map<string, unknown> }
      return forge.token('main/pulls', forge._sources.get('main/pulls'))
    }
    const runs = async (): Promise<number> => (await fs.readFile(path.join(folder, 'runs.txt'), 'utf-8')).split('\n').filter(Boolean).length

    items.configure(config, automations, { 'main/pulls': '{{ $(sleep 0.3; exit 2) }}' })
    const old = token().then(() => null, (error: unknown) => error)
    items.configure(config, automations, { 'main/pulls': '{{ $(echo run >> runs.txt; sleep 0.5; printf token) }}' })
    expect(await token()).toBe('token')
    expect(await old).toEqual(new Error('the token cannot be read: a command failed with exit code 2'))
    expect(await token()).toBe('token')
    expect(await runs()).toBe(1)
  })

  it('never keeps for a new configuration a token read for the configuration a running refresh started with', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const automations = { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }
    let refreshing = false
    const items: DevtoolForgeItems = new DevtoolForgeItems({
      publish: async () => {
        if (refreshing) {
          refreshing = false
          items.configure(config, automations, { 'main/pulls': 'new-token' })
        }
      },
      readAuth: async () => '',
      media: new GitMediaShelf()
    })
    const forge = items as unknown as { token: (key: string, source: unknown) => Promise<string | null>, _sources: Map<string, unknown> }
    const sent: (string | null)[] = []
    items.configure(config, automations, { 'main/pulls': 'old-token' })
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async (_repository: unknown, token: string | null) => {
          sent.push(token)
          return { items: [], viewer: null }
        }
      }
    })

    refreshing = true
    await items.refresh('main/pulls')

    expect(sent).toEqual(['old-token'])
    expect(await forge.token('main/pulls', forge._sources.get('main/pulls'))).toBe('new-token')
  })

  it('keeps the token read for a new configuration when the forge refuses a token read before it', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    const automations = { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }
    const forge = items as unknown as { token: (key: string, source: unknown) => Promise<string | null>, _sources: Map<string, unknown> }
    const runs = async (): Promise<number> => (await fs.readFile(path.join(folder, 'runs.txt'), 'utf-8')).split('\n').filter(Boolean).length
    items.configure(config, automations, { 'main/pulls': 'old-token' })
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async () => {
          items.configure(config, automations, { 'main/pulls': '{{ $(echo run >> runs.txt; printf new-token) }}' })
          expect(await forge.token('main/pulls', forge._sources.get('main/pulls'))).toBe('new-token')
          throw new ForgeError(401, 'bad credentials')
        }
      }
    })

    await items.refresh('main/pulls')

    expect(await forge.token('main/pulls', forge._sources.get('main/pulls'))).toBe('new-token')
    expect(await runs()).toBe(1)
  })
})

describe('the states read', () => {
  /**
   * Reads the items of one integration and tells which states the forge was asked for.
   * @param integration The integration, of the section `main`.
   * @returns The states asked for.
   */
  async function statesRead (integration: Partial<IntegrationDefinition>): Promise<unknown[]> {
    const read = { slug: 'items', name: 'Items', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0, ...integration } as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [read], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    const asked: unknown[] = []
    const list = async (_repository: unknown, _token: unknown, states: unknown): Promise<{ items: [], viewer: null }> => {
      asked.push(states)
      return { items: [], viewer: null }
    }
    items.configure(config, {}, {})
    const count = async (_repository: unknown, _token: unknown, _kind: unknown, queries: unknown[]): Promise<number[]> => queries.map(() => 0)
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge: { pullRequests: list, issues: list, count } })

    await items.refresh('main/items')

    return asked
  }

  it('reads the open items only unless a filter counted in the sidebar or an action of agents names another state', async () => {
    expect(await statesRead({ filters: [...DEFAULT_FORGE_FILTERS.pullRequests], agentActions: [...DEFAULT_AGENT_ACTIONS.pullRequests] })).toEqual([['open']])
    expect(await statesRead({ type: 'issues', filters: [...DEFAULT_FORGE_FILTERS.issues], agentActions: [...DEFAULT_AGENT_ACTIONS.issues] })).toEqual([['open']])
  })

  it('reads the open items apart from once each other state the filters counted in the sidebar and the actions of agents name', async () => {
    const merged = { slug: 'merged', name: 'Merged', badge: true, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const explain = { ...DEFAULT_AGENT_ACTIONS.pullRequests[0], criteria: { ...OPEN_ITEMS, states: ['closed' as const, 'merged' as const] } }
    expect(await statesRead({ filters: [merged, ...DEFAULT_FORGE_FILTERS.pullRequests], agentActions: [explain] })).toEqual([['open'], ['merged', 'closed']])
    const closed = { slug: 'closed', name: 'Closed', badge: true, criteria: { ...OPEN_ITEMS, states: ['closed' as const] } }
    expect(await statesRead({ type: 'issues', filters: [closed] })).toEqual([['open'], ['closed']])
  })

  it('leaves to the forge the count of the states only the filters not counted in the sidebar name', async () => {
    const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    expect(await statesRead({ filters: [merged] })).toEqual([['open']])
  })
})

describe('a read of the items in other states than open', () => {
  /**
   * Builds a pull request read in a state.
   * @param number Its number.
   * @param state Its state.
   * @param updatedAt Its last change.
   * @returns The pull request.
   */
  function pullRequest (number: number, state: 'open' | 'merged', updatedAt: string): Record<string, unknown> {
    return { number, state, updatedAt, title: `#${number}`, labels: [], mine: false, assigned: false, assignees: [] }
  }

  /**
   * Reads the pull requests of an integration with a merged filter from a forge answering each read.
   * @param answer Answers a read of some states.
   * @returns The state published.
   */
  async function readWith (answer: (states: string[]) => Promise<unknown>): Promise<{ state: ForgeItemsPayload | undefined, tokenKept: boolean }> {
    const merged = { slug: 'merged', name: 'Merged', badge: true, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [merged], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, {})
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { pullRequests: async (_repository: unknown, _token: unknown, states: string[]) => answer(states), count: async (_repository: unknown, _token: unknown, _kind: unknown, queries: unknown[]) => queries.map(() => 7) }
    })

    await items.refresh('main/pulls')

    return { state: published.find(state => state.key === 'main/pulls'), tokenKept: (items as unknown as { _tokens: Map<string, unknown> })._tokens.has('main/pulls') }
  }

  it('joins the open items and the others, the last changed first', async () => {
    const { state } = await readWith(async states => ({
      viewer: 'ada',
      items: states.includes('open') ? [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] : [pullRequest(2, 'merged', '2026-12-01T10:00:00Z')]
    }))

    expect(state).toMatchObject({ viewer: 'ada', error: null, loading: false })
    expect(state?.items.map(item => [item.number, item.state])).toEqual([[2, 'merged'], [1, 'open']])
  })

  it('publishes the open items with why the other states cannot be read when only they fail', async () => {
    const { state, tokenKept } = await readWith(async states => {
      if (!states.includes('open')) {
        throw new ForgeError(502, 'GitHub 502: Bad Gateway')
      }
      return { viewer: 'ada', items: [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] }
    })

    expect(state).toMatchObject({ viewer: 'ada', loading: false, error: 'the merged items cannot be read: GitHub 502: Bad Gateway' })
    expect(state?.updatedAt).not.toBeNull()
    expect(state?.items.map(item => item.number)).toEqual([1])
    expect(tokenKept).toBe(true)
  })

  it('reads the token again after the forge refuses it for the other states only', async () => {
    const { state, tokenKept } = await readWith(async states => {
      if (!states.includes('open')) {
        throw new ForgeError(401, 'GitHub 401: Bad credentials')
      }
      return { viewer: 'ada', items: [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] }
    })

    expect(state).toMatchObject({ error: 'the merged items cannot be read: GitHub 401: Bad credentials' })
    expect(tokenKept).toBe(false)
  })

  it('keeps after a reload of the configuration only the items in the states the integration still reads', async () => {
    const merged = { slug: 'merged', name: 'Merged', badge: true, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const integration = (filters: unknown[]): IntegrationDefinition => ({ slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters, agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = (filters: unknown[]): RuntimeConfig => ({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [integration(filters)], directories: {} } } }) as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config([merged]), {}, {})
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async (_repository: unknown, _token: unknown, states: string[]) => ({ viewer: 'ada', items: states.includes('open') ? [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] : [pullRequest(2, 'merged', '2026-12-01T10:00:00Z')] }),
        count: async () => [40]
      }
    })
    await items.refresh('main/pulls')
    expect(published[0]?.items.map(item => item.number)).toEqual([2, 1])
    expect(published[0]?.counts).toEqual({ merged: 40 })

    items.configure(config([merged]), {}, {})
    expect(published[0]?.counts).toEqual({ merged: 40 })

    items.configure(config([]), {}, {})

    expect(published[0]).toMatchObject({ viewer: 'ada', loading: false, counts: {} })
    expect(published[0]?.items.map(item => item.number)).toEqual([1])
  })

  it('counts through the forge the items each filter keeps, those about the person once the person is known', async () => {
    const filters = [
      { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } },
      { slug: 'mine', name: 'Mine', badge: false, criteria: { ...OPEN_ITEMS, author: true } }
    ]
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters, agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig, {}, {})
    let viewer: string | null = 'ada'
    let refused = false
    const read: unknown[][] = []
    const count = vi.fn(async (_repository: unknown, _token: unknown, _kind: unknown, queries: unknown[]) => {
      if (refused) {
        throw new ForgeError(502, 'GitHub 502: Bad Gateway')
      }
      return queries.map((_query, index) => 3065 + index)
    })
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async (_repository: unknown, _token: unknown, states: unknown[]) => {
          read.push(states)
          return { viewer, items: [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] }
        },
        count
      }
    })

    await items.refresh('main/pulls')

    expect(read).toEqual([['open']])
    expect(published[0]).toMatchObject({ error: null, counts: { merged: 3065, mine: 3066 } })
    expect(count).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, 'pullRequests', [
      { ...DEFAULT_FORGE_LIST_QUERY, state: 'merged' },
      { ...DEFAULT_FORGE_LIST_QUERY, author: { username: 'ada', exclude: false } }
    ])

    viewer = null
    await items.refresh('main/pulls')
    expect(published[0]?.counts).toEqual({ merged: 3065 })

    refused = true
    await items.refresh('main/pulls')
    expect(published[0]).toMatchObject({ error: 'the filters cannot be counted: GitHub 502: Bad Gateway', counts: {} })
    expect(published[0]?.items.map(item => item.number)).toEqual([1])
  })

  it('keeps nothing after a reload of the configuration that reads the integration elsewhere or as someone else', async () => {
    const integration = (url: string, provider: string): IntegrationDefinition => ({ slug: 'pulls', name: 'Pulls', type: 'pullRequests', url, provider: { name: provider, label: provider }, filters: [], agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = (url: string, provider: string, path: string): RuntimeConfig => ({ adt: NO_GIT, projects: { main: { slug: 'main', path, integrations: [integration(url, provider)], directories: {} } } }) as unknown as RuntimeConfig
    const automations = (account: string | null): Record<string, CommandAutomation> => ({ [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: account, answers: [] } })
    const read = { url: 'https://github.com/example/api', provider: 'github', token: 'token-a', account: null as string | null, path: folder }
    const reconfigure = (items: DevtoolForgeItems, changes: Partial<typeof read> = {}): void => {
      const next = { ...read, ...changes }
      items.configure(config(next.url, next.provider, next.path), automations(next.account), { 'main/pulls': next.token })
    }
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { pullRequests: async () => ({ viewer: 'ada', items: [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] }) }
    })

    for (const changes of [{ url: 'https://github.com/example/web' }, { provider: 'gitlab' }, { token: 'token-b' }, { account: 'team.1password.com' }, { path: path.join(folder, 'other') }]) {
      reconfigure(items)
      await items.refresh('main/pulls')
      expect(published[0]?.items.map(item => item.number)).toEqual([1])

      reconfigure(items, changes)

      expect(published[0]).toMatchObject({ viewer: null, updatedAt: null, error: null, loading: false, items: [] })
    }
    reconfigure(items)
    await items.refresh('main/pulls')
    reconfigure(items)
    expect(published[0]).toMatchObject({ viewer: 'ada', loading: false })
    expect(published[0]?.items.map(item => item.number)).toEqual([1])
  })

  it('reads again after a reload of the configuration that came while a read was running', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, {})
    let release: () => void = () => undefined
    const reads: string[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async () => {
          reads.push(reads.length ? 'second' : 'first')
          if (reads.length === 1) {
            await new Promise<void>(resolve => {
              release = resolve
            })
            return { viewer: 'old', items: [pullRequest(9, 'open', '2026-12-01T08:00:00Z')] }
          }
          return { viewer: 'ada', items: [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] }
        }
      }
    })

    const first = items.refresh('main/pulls')
    await vi.waitFor(() => expect(reads).toEqual(['first']))
    items.configure(config, {}, {})
    expect(published[0]?.loading).toBe(false)
    await items.refresh('main/pulls')
    release()
    await first

    expect(reads).toEqual(['first', 'second'])
    expect(published[0]).toMatchObject({ viewer: 'ada', loading: false })
    expect(published[0]?.items.map(item => item.number)).toEqual([1])
  })

  it('publishes nothing new when the open items cannot be read, whatever the other states give', async () => {
    const { state: other } = await readWith(async states => {
      if (states.includes('open')) {
        throw new ForgeError(502, 'GitHub 502: Bad Gateway')
      }
      throw new ForgeError(503, 'GitHub 503: Unavailable')
    })
    expect(other).toMatchObject({ updatedAt: null, loading: false, error: 'GitHub 502: Bad Gateway', items: [] })

    const { state } = await readWith(async states => {
      if (states.includes('open')) {
        throw new ForgeError(502, 'GitHub 502: Bad Gateway')
      }
      return { viewer: 'ada', items: [pullRequest(2, 'merged', '2026-12-01T10:00:00Z')] }
    })

    expect(state).toMatchObject({ updatedAt: null, loading: false, error: 'GitHub 502: Bad Gateway', items: [] })
  })
})

describe('the items of the home page', () => {
  const mine = { slug: 'mine', name: 'Mine', badge: false, criteria: { ...OPEN_ITEMS, author: true } }
  const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const], author: true } }

  /**
   * Builds a block of pull requests of the home page.
   * @param settings Its filters, and the places it shows.
   * @returns The block.
   */
  function block (settings: Partial<HomeBlock>): HomeBlock {
    return { slug: 'reviews', name: null, limit: null, only: null, ignore: [], type: 'pullRequests', filters: [mine], ...settings } as HomeBlock
  }

  /**
   * Reads the pull requests of the project `api`, the last changed ones being those of others.
   * @param home The blocks of the home page.
   * @param open How many open pull requests the forge gives.
   * @param list Answers the lists of the filters.
   * @returns The queries of the lists asked for, the state published, and what reads it again.
   */
  async function readHome (home: HomeBlock[], open: number, list: () => Promise<unknown> = async () => ({ viewer: 'ada', next: null, items: [{ number: 900, state: 'open', updatedAt: '2026-01-01T09:00:00Z' }] })): Promise<{ asked: ForgeListQuery[], state: ForgeItemsPayload | undefined, items: DevtoolForgeItems, config: RuntimeConfig, published: () => ForgeItemsPayload | undefined }> {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { ...NO_GIT, home }, projects: { main: { slug: 'main', path: folder, integrations: [], directories: { api: { slug: 'api', path: folder, integrations: [pulls] } } } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, {})
    const asked: ForgeListQuery[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequests: async () => ({ viewer: 'ada', items: Array.from({ length: open }, (_, index) => ({ number: index + 1, state: 'open', updatedAt: '2026-12-01T09:00:00Z' })) }),
        pullRequestList: async (_repository: unknown, _token: unknown, query: ForgeListQuery) => {
          asked.push(query)
          return list()
        }
      }
    })
    await items.refresh('main/api/pulls')
    return { asked, state: published[0], items, config, published: () => published[0] }
  }

  /**
   * Lists the pull requests read for the home page alone.
   * @param state The state published.
   * @returns Their numbers.
   */
  function homeOf (state: ForgeItemsPayload | undefined): number[] {
    return Object.values(state?.home ?? {}).flat().map(item => item.number)
  }

  it('reads an old pull request of the person the last changed ones hide, once for the blocks sharing a filter', async () => {
    const { asked, state } = await readHome([block({}), block({ slug: 'again' })], LIST_SIZE)

    expect(asked).toEqual([{ ...DEFAULT_FORGE_LIST_QUERY, author: { username: 'ada', exclude: false }, sort: 'updatedDesc' }])
    expect(homeOf(state)).toEqual([900])
    expect(state?.items).toHaveLength(LIST_SIZE)
    expect(state?.homeError).toBeNull()
  })

  it('reads nothing more while every open item is read, but for a filter on another state', async () => {
    const { asked } = await readHome([block({ filters: [mine, merged] })], LIST_SIZE - 1)

    expect(asked.map(query => query.state)).toEqual(['merged'])
  })

  it('reads nothing more for a repository no block shows', async () => {
    expect((await readHome([block({ ignore: [{ type: 'project', slug: 'api' }] })], LIST_SIZE)).asked).toEqual([])
    expect((await readHome([block({ only: [{ type: 'section', slug: 'other' }] })], LIST_SIZE)).asked).toEqual([])
  })

  it('asks for each state of a filter apart, no item of another state taking the place of those it keeps', async () => {
    const both = { ...merged, criteria: { ...merged.criteria, states: ['open' as const, 'merged' as const] } }

    expect((await readHome([block({ filters: [both] })], LIST_SIZE)).asked.map(query => query.state)).toEqual(['open', 'merged'])
    expect((await readHome([block({ filters: [both] })], 1)).asked.map(query => query.state)).toEqual(['merged'])
  })

  it('keeps the items of the home page through a reload of the configuration, then a read that fails, with why', async () => {
    let failing = false
    const { items, config, published } = await readHome([block({ filters: [merged] })], 1, async () => {
      if (failing) {
        throw new ForgeError(502, 'GitHub 502: Bad Gateway')
      }
      return { viewer: 'ada', next: null, items: [{ number: 900, state: 'merged', updatedAt: '2026-01-01T09:00:00Z' }] }
    })
    expect(homeOf(published())).toEqual([900])

    items.configure(config, {}, {})
    expect(homeOf(published())).toEqual([900])

    failing = true
    await items.refresh('main/api/pulls')
    expect(homeOf(published())).toEqual([900])
    expect(published()).toMatchObject({ error: null, homeError: 'GitHub 502: Bad Gateway', items: [{ number: 1 }] })
  })
})

describe('the files of a pull request', () => {
  it('reads the pull requests of a repository of the Git page, and the diff of a file only among the files read last', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] }, home: [] }, projects: {} } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, {})
    const key = `git:${folder}:pulls`
    const sides: string[] = []
    const forge = {
      pullRequestChanges: vi.fn(async () => ({ commits: [], base: 'b0', head: 'h1', files: [{ status: 'R', path: 'new.ts', from: 'old.ts', additions: 1, deletions: 0 }], truncated: false })),
      fileSide: vi.fn(async (_repository: unknown, _token: unknown, commit: string, file: string) => {
        sides.push(`${commit}:${file}`)
        return { kind: 'bytes', bytes: Buffer.from(commit) }
      })
    }
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })

    expect(items.state().map(state => state.key)).toEqual([key])
    expect((await items.diff(key, 7, null, 'new.ts')).error).toMatch(/not among the files read last/)
    expect(items.keptChanges(key, 7, null)).toBeNull()
    expect(await items.changes(key, 7, null)).toMatchObject({ key, number: 7, target: null, base: 'b0', head: 'h1', error: null })
    expect(items.keptChanges(key, 7, null)).toMatchObject({ key, number: 7, target: null, base: 'b0', head: 'h1', files: [{ path: 'new.ts' }], error: null })
    expect((await items.diff(key, 7, null, 'other.ts')).error).toMatch(/not among the files read last/)
    expect((await items.diff(key, 7, null, 'new.ts')).content).toEqual({ kind: 'text', before: 'b0', after: 'h1' })
    expect(sides).toEqual(['b0:old.ts', 'h1:new.ts'])

    const version = { type: 'version', version: '50', from: 'b0' } as const
    expect((await items.diff(key, 7, version, 'new.ts')).error).toMatch(/not among the files read last/)
    expect(await items.changes(key, 7, version)).toMatchObject({ target: version, error: null })
    expect(forge.pullRequestChanges).toHaveBeenLastCalledWith({ host: 'github.com', path: 'example/api' }, null, 7, version)
    expect((await items.diff(key, 7, { ...version }, 'new.ts')).target).toEqual(version)
    expect((await items.changes('main/issues', 7, null)).error).toMatch(/no integration of pull requests/)
  })

  it('reads the reports of the last pipeline or of one read last, and their tests and findings only for reports read', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] }, home: [] }, projects: {} } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    const key = `git:${folder}:pulls`
    items.configure(config, {}, { [key]: 'first' })
    const suite = { name: 'unit', total: 2, failed: 0, errors: 0, skipped: 0, error: null, jobs: ['41', '42'], cases: [] }
    const reports = (id: string): unknown => ({ pipeline: { id, label: '#1', url: null, running: false, latest: id === 'P5' }, tests: { suites: [suite] } })
    const forge = {
      detail: async () => ({ pullRequest: { head: 'h1' } }),
      pipelines: async () => ({ pipelines: [{ id: 'P5' }, { id: 'P4' }], more: false }),
      pullRequestReports: vi.fn(async (_repository: unknown, _token: unknown, _number: unknown, pipelineId: string | null) => reports(pipelineId ?? 'P5')),
      testCases: vi.fn(async () => ({ cases: [{ name: 'adds' }], next: null })),
      pipelineFindings: vi.fn(async () => ({ findings: [{ id: 'f-1' }], next: 'c2' }))
    }
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })

    expect(await answers(reply => items.reports(key, 7, 'P4', reply))).toEqual([{ key, number: 7, pipelineId: 'P4', cached: false, error: expect.stringMatching(/not among the pipelines read last/) as unknown, reports: null }])
    expect(await items.testCases(key, 1, 7, 'P5', ['41', '42'], null)).toMatchObject({ id: 1, cases: [], error: expect.stringMatching(/not among the reports read last/) as unknown })
    expect(await items.findings(key, 2, 7, 'P5', null)).toMatchObject({ id: 2, findings: [], error: expect.stringMatching(/not among the reports read last/) as unknown })

    expect((await answers<ForgeReportsPayload>(reply => items.reports(key, 7, null, reply))).map(payload => payload.error)).toEqual([null])
    await answers(reply => items.pipelines(key, 7, reply))
    expect((await answers<ForgeReportsPayload>(reply => items.reports(key, 7, 'P4', reply))).map(payload => [payload.pipelineId, payload.error])).toEqual([['P4', null]])
    expect(forge.pullRequestReports).toHaveBeenLastCalledWith({ host: 'github.com', path: 'example/api' }, 'first', 7, 'P4')
    expect((await answers<ForgeReportsPayload>(reply => items.reports(key, 7, null, reply))).map(payload => payload.cached)).toEqual([true, false])

    expect(await items.testCases(key, 3, 7, 'P4', ['42', '41'], 'c1')).toEqual({ key, id: 3, cases: [{ name: 'adds' }], next: null, error: null })
    expect(forge.testCases).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, 'first', 'P4', ['42', '41'], 'c1')
    expect(await items.testCases(key, 4, 7, 'P4', ['41'], null)).toMatchObject({ error: expect.stringMatching(/not among the reports read last/) as unknown })
    expect(await items.findings(key, 5, 7, 'P5', null)).toEqual({ key, id: 5, findings: [{ id: 'f-1' }], next: 'c2', error: null })
    expect(forge.testCases).toHaveBeenCalledTimes(1)
  })

  it('lists the files of a pipeline read last and serves only those listed and still kept, never once the integration changed', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] }, home: [] }, projects: {} } as unknown as RuntimeConfig
    const shelf = new GitMediaShelf()
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: shelf })
    const key = `git:${folder}:pulls`
    items.configure(config, {}, { [key]: 'first' })
    const kept = { id: '51', name: 'coverage', size: 2, job: null, expired: false }
    const forge = {
      detail: async () => ({ pullRequest: { head: 'h1' } }),
      pipelines: async () => ({ pipelines: [{ id: '5' }], more: false }),
      pipelineArtifacts: vi.fn(async () => [kept, { ...kept, id: '52', expired: true }]),
      artifactFile: vi.fn(async () => new Response('PK'))
    }
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })
    let offered: MediaSource | null = null
    vi.spyOn(shelf, 'address').mockImplementation(source => {
      offered = source
      return '/git-media/artifact'
    })

    expect(await items.artifacts(key, 1, 7, '5')).toMatchObject({ id: 1, artifacts: [], error: expect.stringMatching(/not among the pipelines read last/) as unknown })
    expect(items.artifactAddress(key, 2, '5', '51')).toMatchObject({ id: 2, address: null, error: expect.stringMatching(/not among the files listed last/) as unknown })
    await answers(reply => items.pipelines(key, 7, reply))
    expect(await items.artifacts(key, 3, 7, '5')).toEqual({ key, id: 3, artifacts: [kept, { ...kept, id: '52', expired: true }], error: null })
    expect(forge.pipelineArtifacts).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, 'first', '5')
    expect(items.artifactAddress(key, 4, '5', '52')).toMatchObject({ address: null, error: expect.stringMatching(/no longer kept/) as unknown })
    expect(items.artifactAddress(key, 5, '5', '51')).toEqual({ key, id: 5, address: '/git-media/artifact', error: null })
    const source = offered as MediaSource | null
    if (source?.kind !== 'stream') {
      throw new Error('no file offered')
    }
    expect(source.size).toBe(2)
    expect(Buffer.concat(await (await source.open())!.toArray() as Buffer[]).toString()).toBe('PK')
    expect(forge.artifactFile).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, 'first', kept)

    items.configure(config, {}, { [key]: 'second' })
    expect(await source.open()).toBeNull()
    expect(items.artifactAddress(key, 6, '5', '51')).toMatchObject({ address: null })
  })

  it('opens a medium of a pull request with the token of the integration as it reads now, forgetting a token refused, and never once the integration changed or left', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] }, home: [] }, projects: {} } as unknown as RuntimeConfig
    const shelf = new GitMediaShelf()
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: shelf })
    const key = `git:${folder}:pulls`
    items.configure(config, {}, { [key]: 'first' })
    const fileStream = vi.fn()
      .mockRejectedValueOnce(new ForgeError(401, 'bad credentials'))
      .mockImplementation(async () => new Response('png'))
    const forge = {
      pullRequestChanges: async () => ({ commits: [], base: 'b0', head: 'h1', files: [{ status: 'A', path: 'logo.png', from: null, additions: 0, deletions: 0 }], truncated: false }),
      fileStream
    }
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })
    let offered: MediaChange | null = null
    vi.spyOn(shelf, 'publish').mockImplementation(change => {
      offered = change as MediaChange
      return { kind: 'binary', beforeSize: null, afterSize: null }
    })
    await items.changes(key, 7, null)
    await items.diff(key, 7, null, 'logo.png')
    const after = (offered as MediaChange | null)?.after
    if (after?.kind !== 'stream') {
      throw new Error('no medium offered')
    }
    const tokens = (items as unknown as { _tokens: Map<string, unknown> })._tokens

    await expect(after.open()).rejects.toThrow('bad credentials')
    expect(tokens.has(key)).toBe(false)
    expect(Buffer.concat(await (await after.open())!.toArray() as Buffer[]).toString()).toBe('png')
    expect(fileStream).toHaveBeenLastCalledWith({ host: 'github.com', path: 'example/api' }, 'first', 'h1', 'logo.png')

    items.configure(config, {}, { [key]: 'second' })
    expect(await after.open()).toBeNull()
    items.configure({ ...config, adt: NO_GIT } as unknown as RuntimeConfig, {}, {})
    expect(await after.open()).toBeNull()
    expect(fileStream).toHaveBeenCalledTimes(2)
  })
})

describe('the pages of a list, the items read alone and the suggestions of the filters', () => {
  /**
   * Configures the items with an integration of issues.
   * @param items The items.
   */
  function configureIssues (items: DevtoolForgeItems): void {
    const issues = { slug: 'issues', name: 'Issues', type: 'issues', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    items.configure({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [issues], directories: {} } } } as unknown as RuntimeConfig, {}, {})
  }

  /**
   * Builds the items of an integration of issues whose forge answers with the functions given.
   * @param forge The functions of the forge.
   * @returns The items, configured.
   */
  function issuesOf (forge: Record<string, unknown>): DevtoolForgeItems {
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    configureIssues(items)
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })
    return items
  }

  /**
   * Reads a page of a list and gives every answer sent for it.
   * @param items The items of the integrations.
   * @param key The integration.
   * @param id The number of the read.
   * @param query What the items match.
   * @param after Where the page starts.
   * @returns The answers, in order.
   */
  async function list (items: DevtoolForgeItems, key: string, id: number, query: unknown, after: string | null): Promise<ForgeListPayload[]> {
    const sent: ForgeListPayload[] = []
    await items.list(key, id, query, after, async payload => void sent.push(payload))
    return sent
  }

  it('reads a page of the kind of the integration, with the query as that kind reads it, and gives back the number of the read', async () => {
    const issueList = vi.fn(async () => ({ viewer: 'ada', items: [{ number: 3 }], next: 'cursor-2' }))
    const items = issuesOf({ issueList, pullRequestList: vi.fn() })

    const pages = await list(items, 'main/issues', 12, { state: 'merged', reviewer: { username: 'bob' }, labels: ['bug'] }, 'cursor-1')

    expect(pages).toEqual([{ key: 'main/issues', id: 12, after: 'cursor-1', cached: false, kind: 'issues', items: [{ number: 3 }], next: 'cursor-2', error: null }])
    expect(issueList).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, { state: 'open', search: '', author: null, assignee: null, reviewer: null, labels: ['bug'], milestone: null, draft: null, sort: 'createdDesc' }, 'cursor-1')
  })

  it('answers a first page read before at once, then the page read again, kept through a reload of the configuration until its integration changes', async () => {
    let read = 0
    const issueList = vi.fn(async () => ({ viewer: 'ada', items: [{ number: (read += 1) }], next: null }))
    const items = issuesOf({ issueList, issues: async () => ({ viewer: 'ada', items: [] }) })

    expect((await list(items, 'main/issues', 1, {}, null)).map(page => [page.cached, page.items])).toEqual([[false, [{ number: 1 }]]])
    expect((await list(items, 'main/issues', 2, {}, null)).map(page => [page.id, page.cached, page.items])).toEqual([[2, true, [{ number: 1 }]], [2, false, [{ number: 2 }]]])
    expect((await list(items, 'main/issues', 3, { search: 'other' }, null)).map(page => page.cached)).toEqual([false])
    expect((await list(items, 'main/issues', 4, {}, 'cursor')).map(page => page.cached)).toEqual([false])

    const issues = { slug: 'issues', name: 'Issues', type: 'issues', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    items.configure({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [issues], directories: {} } } } as unknown as RuntimeConfig, {}, {})
    expect((await list(items, 'main/issues', 5, {}, null)).map(page => page.cached)).toEqual([true, false])

    const moved: IntegrationDefinition = { ...issues, url: 'https://github.com/example/other' }
    items.configure({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [moved], directories: {} } } } as unknown as RuntimeConfig, {}, {})
    expect((await list(items, 'main/issues', 6, {}, null)).map(page => page.cached)).toEqual([false])
  })

  it('reads the items of the integration again with a first page when they were read long ago', async () => {
    const issuesRead = vi.fn(async () => ({ viewer: 'ada', items: [] }))
    const items = issuesOf({ issueList: async () => ({ viewer: 'ada', items: [], next: null }), issues: issuesRead })

    await list(items, 'main/issues', 1, {}, null)
    await vi.waitFor(() => expect(issuesRead).toHaveBeenCalledTimes(1))
    await list(items, 'main/issues', 2, {}, null)
    await list(items, 'main/issues', 3, {}, 'cursor')
    expect(issuesRead).toHaveBeenCalledTimes(1)
  })

  it('tells why a page, an item or suggestions could not be read, for an unknown integration or a refusal of the forge', async () => {
    const refused = async (): Promise<never> => {
      throw new ForgeError(502, 'GitHub 502: Bad Gateway')
    }
    const items = issuesOf({ issueList: refused, issue: refused, detail: refused, options: refused })

    expect(await list(items, 'main/other', 1, {}, null)).toMatchObject([{ id: 1, items: [], next: null, error: 'no integration main/other' }])
    expect(await list(items, 'main/issues', 2, {}, null)).toMatchObject([{ id: 2, kind: 'issues', items: [], next: null, error: 'GitHub 502: Bad Gateway' }])
    expect(await list(items, 'main/issues', 3, {}, null)).toHaveLength(1)
    expect(await answers<ForgeItemPayload>(reply => items.item('main/issues', 4, reply))).toEqual([{ key: 'main/issues', number: 4, cached: false, detail: null, kind: 'issues', item: null, error: 'GitHub 502: Bad Gateway' }])
    expect(await items.options('main/issues', 3, 'labels', 'b', 'page-2', undefined)).toEqual({ key: 'main/issues', id: 3, field: 'labels', options: [], after: 'page-2', next: null, error: 'GitHub 502: Bad Gateway' })
  })

  it('reports a refused item once, whether the item or its page is refused, leaving no refusal unhandled', async () => {
    const refused = async (): Promise<never> => {
      throw new ForgeError(502, 'GitHub 502: Bad Gateway')
    }
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const items = issuesOf({ issue: refused, detail: refused })

      expect(await answers<ForgeItemPayload>(reply => items.item('main/issues', 4, reply))).toMatchObject([{ item: null, error: 'GitHub 502: Bad Gateway' }])
      await new Promise(resolve => {
        setTimeout(resolve, 10)
      })
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('reads an item alone with its page, answering it kept at once the next time, and suggestions for a known field only', async () => {
    const options = vi.fn(async (_repository: unknown, _token: unknown, field: string) => ({ field, options: [], next: 'page-2' }))
    const item = { number: 4, body: 'see /uploads/0123456789abcdef0123456789abcdef/a.png' }
    const detail = { id: 'I_4', html: '<p>see</p>', permissions: { update: true, comment: true, close: true, approve: false, merge: false }, pullRequest: null }
    const items = issuesOf({ issue: async () => ({ viewer: 'ada', item }), detail: async () => detail, options })

    const [read] = await answers<ForgeItemPayload>(reply => items.item('main/issues', 4, reply))
    expect(read).toMatchObject({ key: 'main/issues', number: 4, cached: false, kind: 'issues', item, error: null, detail: { ...detail } })
    expect(Object.keys(read.detail?.media ?? {})).toEqual(['0123456789abcdef0123456789abcdef/a.png'])
    expect((await answers<ForgeItemPayload>(reply => items.item('main/issues', 4, reply))).map(payload => payload.cached)).toEqual([true, false])
    expect(await items.options('main/issues', 5, 'secrets', '  gr ', 7, undefined)).toEqual({ key: 'main/issues', id: 5, field: 'users', options: [], after: null, next: 'page-2', error: null })
    expect(options).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, 'users', 'gr', null)
  })

  it('asks the forge for references of the kinds asked only, every kind when the interface names none, and tells why it refused', async () => {
    const references = vi.fn(async () => ({ options: [{ kind: 'issues', number: 34, title: 'Login', state: 'open' }], next: 'page-2' }))
    const items = issuesOf({ references })

    expect(await items.options('main/issues', 1, 'references', ' 34 ', 'page-1', ['issues', 'secrets'])).toEqual({
      key: 'main/issues', id: 1, field: 'references', after: 'page-1', next: 'page-2', error: null, options: [{ kind: 'issues', number: 34, title: 'Login', state: 'open' }]
    })
    expect(references).toHaveBeenLastCalledWith({ host: 'github.com', path: 'example/api' }, null, ['issues'], '34', 'page-1')
    await items.options('main/issues', 2, 'references', 'bug', null, undefined)
    expect(references).toHaveBeenLastCalledWith({ host: 'github.com', path: 'example/api' }, null, ['pullRequests', 'issues'], 'bug', null)

    references.mockRejectedValueOnce(new ForgeError(400, 'Not the start of a page of references'))
    expect(await items.options('main/issues', 3, 'references', 'bug', '{}', ['issues'])).toMatchObject({ options: [], next: null, error: 'Not the start of a page of references' })
  })

  it('does an action with the page read last, reads the item, its timeline and its pipelines read before again, then tells it done', async () => {
    const detail = { id: 'I_4', html: '', permissions: { update: true, comment: true, close: true, approve: false, merge: false }, pullRequest: null }
    const act = vi.fn(async () => undefined)
    const pipelines = vi.fn(async () => ({ pipelines: [], more: false }))
    const issue = vi.fn(async () => ({ viewer: 'ada', item: { number: 4, body: '' } }))
    const items = issuesOf({ issue, detail: async () => detail, act, pipelines, timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    await answers(reply => items.item('main/issues', 4, reply))
    await answers(reply => items.pipelines('main/issues', 4, reply))
    const sent: { type: string, payload: { cached?: boolean, error?: string | null } }[] = []
    const keep = (type: string) => async (payload: { cached?: boolean, error?: string | null }) => void sent.push({ type, payload })

    await items.act('main/issues', 4, 9, { type: 'state', open: false }, { action: keep('action'), item: keep('item'), timeline: keep('timeline'), pipelines: keep('pipelines') })

    expect(act).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, 'issues', 4, expect.objectContaining(detail), { type: 'state', open: false })
    expect(sent.map(entry => [entry.type, entry.payload.cached ?? false, entry.payload.error ?? null]).sort()).toEqual([
      ['action', false, null],
      ['item', false, null],
      ['pipelines', false, null],
      ['timeline', false, null]
    ])
    expect(sent.at(-1)?.type).toBe('action')
    expect(issue).toHaveBeenCalledTimes(2)
    expect(pipelines).toHaveBeenCalledTimes(2)
  })

  it('reads the items of the integration again after an action changing what its lists show, even one ending in an error, and not after another', async () => {
    const act = vi.fn(async () => undefined)
    const items = issuesOf({ act, issue: async () => ({ viewer: 'ada', item: null }), detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }), timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    const refresh = vi.spyOn(items, 'refresh').mockResolvedValue()
    const done = async (): Promise<void> => undefined
    const doIt = (action: ForgeAction): Promise<void> => items.act('main/issues', 4, 9, action, { action: done, item: done, timeline: done, pipelines: done })

    await doIt({ type: 'subscribe', subscribed: true })
    expect(refresh).not.toHaveBeenCalled()
    await doIt({ type: 'state', open: false })
    expect(refresh).toHaveBeenCalledTimes(1)
    act.mockRejectedValueOnce(new ForgeError(422, 'merged but its branch is kept'))
    await doIt({ type: 'state', open: false })
    expect(refresh).toHaveBeenCalledTimes(2)
    await doIt({ type: 'base', branch: 'next' })
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('reads the items of the integration once more when an action changed them while they were being read', async () => {
    const waiting: (() => void)[] = []
    const issues = vi.fn(async () => {
      await new Promise<void>(resolve => {
        waiting.push(resolve)
      })
      return { viewer: 'ada', items: [] }
    })
    const items = issuesOf({ issues, act: async () => undefined, issue: async () => ({ viewer: 'ada', item: null }), detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }), timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    const done = async (): Promise<void> => undefined

    const running = items.refresh('main/issues')
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    await items.act('main/issues', 4, 9, { type: 'state', open: false }, { action: done, item: done, timeline: done, pipelines: done })
    expect(issues).toHaveBeenCalledTimes(1)
    waiting[0]()
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    waiting[1]()
    await running

    expect(issues).toHaveBeenCalledTimes(2)
    expect(items.state()[0].loading).toBe(false)
  })

  it('reads the items once more after an action even when a read of the configuration before ends first', async () => {
    const waiting: (() => void)[] = []
    const issues = vi.fn(async () => {
      await new Promise<void>(resolve => {
        waiting.push(resolve)
      })
      return { viewer: 'ada', items: [] }
    })
    const items = issuesOf({ issues, act: async () => undefined, issue: async () => ({ viewer: 'ada', item: null }), detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }), timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    const done = async (): Promise<void> => undefined

    const outdated = items.refresh('main/issues')
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    configureIssues(items)
    const running = items.refresh('main/issues')
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    await items.act('main/issues', 4, 9, { type: 'state', open: false }, { action: done, item: done, timeline: done, pipelines: done })
    waiting[0]()
    await outdated
    expect(issues).toHaveBeenCalledTimes(2)
    waiting[1]()
    await vi.waitFor(() => expect(waiting).toHaveLength(3))
    waiting[2]()
    await running

    expect(issues).toHaveBeenCalledTimes(3)
  })

  it('tells a comment sent at once done once its timeline is read again, and one kept in the review once its item is too', async () => {
    const waiting: (() => void)[] = []
    const issue = vi.fn(async () => {
      await new Promise<void>(resolve => {
        waiting.push(resolve)
      })
      return { viewer: 'ada', item: { number: 4, body: '' } }
    })
    const items = issuesOf({ issue, detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }), act: async () => undefined, timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    const order = async (pending: boolean): Promise<string[]> => {
      const sent: string[] = []
      const keep = (type: string) => async (payload: object): Promise<void> => {
        if (!('cached' in payload && payload.cached)) {
          sent.push(type)
        }
      }
      const done = items.act('main/issues', 4, 9, { type: 'comment', body: 'Hi', internal: false, discussionId: null, thread: false, pending, resolve: null }, { action: keep('action'), item: keep('item'), timeline: keep('timeline'), pipelines: keep('pipelines') })
      await vi.waitFor(() => expect(sent).toContain('timeline'))
      await vi.waitFor(() => expect(waiting).not.toHaveLength(0))
      waiting.splice(0).forEach(resolve => resolve())
      await done
      return sent
    }

    expect(await order(false)).toEqual(['timeline', 'action', 'item'])
    expect(await order(true)).toEqual(['timeline', 'item', 'action'])
  })

  it('tells why an action was refused, and reads the item again all the same', async () => {
    const items = issuesOf({
      issue: async () => ({ viewer: 'ada', item: null }),
      detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }),
      act: async () => {
        throw new ForgeError(422, 'GitHub: not allowed')
      },
      timeline: async () => ({ events: [], before: null, remaining: 0 })
    })
    const sent: string[] = []

    await items.act('main/issues', 4, 9, { type: 'title', title: 'New' }, {
      action: async payload => void sent.push(`action ${payload.id} ${payload.error}`),
      item: async () => void sent.push('item'),
      timeline: async () => void sent.push('timeline'),
      pipelines: async () => void sent.push('pipelines')
    })

    expect(sent[0]).toBe('action 9 GitHub: not allowed')
    expect(sent.slice(1).sort()).toEqual(['item', 'timeline'])
  })

  it('reads the last page of pipelines of a pull request, answering them kept at once the next time', async () => {
    const pipelines = vi.fn(async () => ({ pipelines: [{ id: 'P_1' }], more: true, startable: true }))
    const detail = vi.fn()
    const items = issuesOf({ pipelines, detail })

    expect(await answers(reply => items.pipelines('main/issues', 4, reply))).toEqual([{ key: 'main/issues', target: 4, cached: false, error: null, pipelines: [{ id: 'P_1' }], count: LIST_PAGE_SIZE, more: true, startable: true }])
    expect(pipelines).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, 4, LIST_PAGE_SIZE)
    expect(detail).not.toHaveBeenCalled()
    expect((await answers<{ cached: boolean }>(reply => items.pipelines('main/issues', 4, reply))).map(payload => payload.cached)).toEqual([true, false])
    expect(await answers(reply => items.pipelines('main/other', 4, reply))).toEqual([{ key: 'main/other', target: 4, cached: false, error: 'no integration main/other', pipelines: [], count: LIST_PAGE_SIZE, more: false, startable: false }])
  })

  it('keeps apart the pipelines of a pull request, of a branch named by the same number and of the whole repository', async () => {
    const pipelines = vi.fn(async (_repository: unknown, _token: unknown, target: unknown) => ({ pipelines: [{ id: `P_${typeof target}_${String(target)}` }], more: false, startable: true }))
    const items = issuesOf({ pipelines })
    const first = async (target: number | string | null): Promise<unknown> => (await answers<{ cached: boolean, pipelines: { id: string }[] }>(reply => items.pipelines('main/issues', target, reply))).map(payload => [payload.cached, payload.pipelines[0].id])

    for (const target of [4, '4', null]) {
      expect(await first(target)).toEqual([[false, `P_${typeof target}_${String(target)}`]])
    }
    expect(await first('4')).toEqual([[true, 'P_string_4'], [false, 'P_string_4']])
  })

  it('reads as many pipelines as asked, by default as many as read last, after an action too', async () => {
    const pipelines = vi.fn(async () => ({ pipelines: [{ id: 'P_1' }], more: true }))
    const items = issuesOf({ pipelines, issue: async () => ({ viewer: 'ada', item: { number: 4, body: '' } }), detail: async () => ({ id: 'I_4', html: '', permissions: {}, pullRequest: null }), act: async () => undefined, timeline: async () => ({ events: [], before: null, remaining: 0 }) })
    const counts = (): unknown[] => pipelines.mock.calls.map(call => (call as unknown[])[3])

    await answers(reply => items.pipelines('main/issues', 4, reply))
    expect((await answers<{ count: number }>(reply => items.pipelines('main/issues', 4, reply, 60))).map(payload => payload.count)).toEqual([LIST_PAGE_SIZE, 60])
    await answers(reply => items.pipelines('main/issues', 4, reply))
    await answers(reply => items.pipelines('main/issues', 4, reply, -1))
    const done = async (): Promise<void> => undefined
    await items.act('main/issues', 4, 9, { type: 'state', open: false }, { action: done, item: done, timeline: done, pipelines: done })

    expect(counts()).toEqual([LIST_PAGE_SIZE, 60, 60, 60, 60])
  })

  it('reads the log of a job, or tells why it could not', async () => {
    const jobLog = vi.fn()
      .mockResolvedValueOnce({ sections: [{ title: 'Build', log: 'done', duration: 3, state: 'success' }], truncated: true, later: true })
      .mockRejectedValueOnce(new ForgeError(404, 'GitHub 404: Not Found'))
    const items = issuesOf({ jobLog })

    expect(await answers(reply => items.jobLog('main/issues', 4, '51', reply))).toEqual([{ key: 'main/issues', target: 4, job: '51', error: null, sections: [{ title: 'Build', log: 'done', duration: 3, state: 'success' }], truncated: true, later: true }])
    expect(jobLog).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, null, '51')
    expect(await answers(reply => items.jobLog('main/issues', 4, '52', reply))).toEqual([{ key: 'main/issues', target: 4, job: '52', error: 'GitHub 404: Not Found', sections: null, truncated: false, later: false }])
  })
})

describe('the pipelines of a branch', () => {
  /**
   * Builds the items of one integration of pull requests whose forge answers with the functions given.
   * @param forge The functions of the forge.
   * @returns The items, configured.
   */
  function pullsOf (forge: Record<string, unknown>): DevtoolForgeItems {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig, {}, { 'main/pulls': 'token' })
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge })
    return items
  }

  const start = { type: 'startPipeline', branch: 'main', workflow: '1', inputs: {} } as const

  it('are acted on, then read again as many as before, the end told once they are, even when that read fails', async () => {
    const actOnPipelines = vi.fn(async () => undefined)
    const pipelines = vi.fn(async (_repository: unknown, _token: unknown, _target: unknown, _count: number) => ({ pipelines: [], more: false, startable: true }))
    const items = pullsOf({ actOnPipelines, pipelines })
    const sent: unknown[] = []
    const reply = { action: async (payload: unknown) => void sent.push(payload), pipelines: async (payload: { cached: boolean, error: string | null }) => void sent.push([payload.cached, payload.error]) }
    await answers(read => items.pipelines('main/pulls', 'main', read, 60))

    await items.actOnPipelines('main/pulls', 'main', 5, start, reply)
    expect(actOnPipelines).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, 'token', start)
    expect(pipelines.mock.calls.map(([, , target, count]) => [target, count])).toEqual([['main', 60], ['main', 60]])
    expect(sent.splice(0)).toEqual([[false, null], { key: 'main/pulls', number: null, id: 5, error: null }])

    pipelines.mockRejectedValueOnce(new ForgeError(502, 'GitHub 502: Bad Gateway'))
    await items.actOnPipelines('main/pulls', 'main', 6, start, reply)
    expect(sent).toEqual([[false, 'GitHub 502: Bad Gateway'], { key: 'main/pulls', number: null, id: 6, error: null }])
  })

  it('are not read again when the forge refuses what is done to them, or without the integration', async () => {
    const pipelines = vi.fn()
    const items = pullsOf({
      pipelines,
      actOnPipelines: async () => {
        throw new ForgeError(403, 'GitHub: not allowed')
      }
    })
    const sent: unknown[] = []
    const reply = { action: async (payload: unknown) => void sent.push(payload), pipelines: vi.fn() }

    await items.actOnPipelines('main/pulls', null, 7, start, reply)
    await items.actOnPipelines('main/other', null, 8, start, reply)

    expect(sent).toEqual([{ key: 'main/pulls', number: null, id: 7, error: 'GitHub: not allowed' }, { key: 'main/other', number: null, id: 8, error: expect.stringContaining('main/other') as unknown }])
    expect(pipelines).not.toHaveBeenCalled()
  })

  it('may be started from the workflows the forge lists for it, or it is told why they could not be read', async () => {
    const workflows = vi.fn().mockResolvedValueOnce([{ id: '1', name: 'Deploy', inputs: [] }]).mockResolvedValueOnce(null).mockRejectedValueOnce(new ForgeError(502, 'GitHub 502: Bad Gateway'))
    const items = pullsOf({ workflows })

    expect(await items.workflows('main/pulls', 1, 'main')).toEqual({ key: 'main/pulls', id: 1, workflows: [{ id: '1', name: 'Deploy', inputs: [] }], error: null })
    expect(workflows).toHaveBeenCalledWith({ host: 'github.com', path: 'example/api' }, 'token', 'main')
    expect(await items.workflows('main/pulls', 2, 'main')).toEqual({ key: 'main/pulls', id: 2, workflows: null, error: null })
    expect(await items.workflows('main/pulls', 3, 'main')).toEqual({ key: 'main/pulls', id: 3, workflows: null, error: 'GitHub 502: Bad Gateway' })
  })
})

describe('a person of the forge', () => {
  /**
   * Builds the items of one integration whose forge answers persons with a function.
   * @param user What the forge answers for a username.
   * @returns The items, and the usernames the forge was asked for.
   */
  function withForge (user: (username: string) => Promise<unknown>): { items: DevtoolForgeItems, asked: string[] } {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token' })
    const asked: string[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { user: async (_repository: unknown, _token: unknown, username: string) => (asked.push(username), user(username)) }
    })
    return { items, asked }
  }

  it('reads a person once, then answers it at once', async () => {
    const grace = { username: 'grace', name: 'Grace', avatarUrl: null, url: null, bio: null, work: null, location: null, pronouns: null, status: null }
    const { items, asked } = withForge(async () => grace)

    expect(await items.user('main/pulls', 'grace')).toEqual({ key: 'main/pulls', username: 'grace', user: grace, error: null })
    expect(await items.user('main/pulls', 'grace')).toEqual({ key: 'main/pulls', username: 'grace', user: grace, error: null })
    expect(asked).toEqual(['grace'])
  })

  it('reads a person again after a failure, and keeps a person the forge does not know', async () => {
    let fails = true
    const { items, asked } = withForge(async username => {
      if (fails) {
        fails = false
        throw new ForgeError(502, 'unavailable')
      }
      return username === 'ghost' ? null : { username }
    })

    const failed = await items.user('main/pulls', 'ghost')
    expect(failed.user).toBeNull()
    expect(failed.error).toContain('unavailable')
    expect(await items.user('main/pulls', 'ghost')).toMatchObject({ user: null, error: null })
    expect(await items.user('main/pulls', 'ghost')).toMatchObject({ user: null, error: null })
    expect(asked).toEqual(['ghost', 'ghost'])
  })

  it('refuses what is no username, and an integration it does not know, without asking the forge', async () => {
    const { items, asked } = withForge(async () => null)

    expect(await items.user('main/pulls', '../user')).toMatchObject({ user: null, error: '../user is not a username' })
    expect(await items.user('main/pulls', 42)).toMatchObject({ username: '', user: null, error: ' is not a username' })
    expect(await items.user('main/other', 'grace')).toMatchObject({ user: null, error: 'no integration main/other' })
    expect(asked).toEqual([])
  })
})

describe('what a link of the forge leads to', () => {
  /**
   * Builds the items of one integration whose forge gives any issue and commit of the repositories it is asked for.
   * @returns The items, and the addresses of the repositories the forge was asked for with the token used.
   */
  function withForge (): { items: DevtoolForgeItems, asked: unknown[] } {
    const issues = { slug: 'issues', name: 'Issues', type: 'issues', url: 'https://gitlab.example.dev/acme/shop', provider: { name: 'gitlab', label: 'GitLab' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [issues], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/issues': 'token' })
    const asked: unknown[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'gitlab.example.dev', path: 'acme/shop', webUrl: 'https://gitlab.example.dev/acme/shop' },
      forge: {
        issue: async (repository: { webUrl: string }, token: string, number: number) => {
          asked.push([repository.webUrl, token, number])
          return { viewer: null, item: { title: 'Broken cart', state: 'closed', author: { name: 'Ada' }, labels: [] } }
        },
        commit: async (_repository: unknown, _token: unknown, sha: string) => {
          if (sha !== '1a2b3c4') {
            throw new ForgeError(404, 'no such commit')
          }
          return { subject: 'fix: cart', author: 'Ada', date: 1000 }
        }
      }
    })
    return { items, asked }
  }

  it('reads it in its own repository, with the token of the integration', async () => {
    const { items, asked } = withForge()
    const target = { path: 'tools/lib/core', kind: 'issues', id: '12' } as const

    expect(await items.target('main/issues', target)).toEqual({ key: 'main/issues', target, card: { title: 'Broken cart', state: 'closed', author: 'Ada', labels: [], date: null } })
    expect(asked).toEqual([['https://gitlab.example.dev/tools/lib/core', 'token', 12]])
  })

  it('reads a commit, and tells nothing of one the forge does not hold', async () => {
    const { items } = withForge()
    const target = { path: 'acme/shop', kind: 'commits', id: '1a2b3c4' } as const
    const missing = { ...target, id: 'ffffff0' }

    expect(await items.target('main/issues', target)).toEqual({ key: 'main/issues', target, card: { title: 'fix: cart', state: null, author: 'Ada', labels: [], date: 1000 } })
    expect(await items.target('main/issues', missing)).toEqual({ key: 'main/issues', target: missing, card: null })
  })

  it('never asks the forge for a path leading out of its repositories', async () => {
    const { items, asked } = withForge()

    for (const path of ['../user', 'acme/..', 'acme/../../user', 'acme', 'acme/shop?x=1', 'acme//shop']) {
      expect(await items.target('main/issues', { path, kind: 'issues', id: '1' })).toMatchObject({ card: null })
    }
    expect(await items.target('main/issues', { path: 'acme/shop', kind: 'issues', id: '1/../2' })).toMatchObject({ card: null })
    expect(asked).toEqual([])
  })
})

describe('an issue opened from the devtool', () => {
  /**
   * Builds the items of a repository listing pull requests and issues, whose forge opens issues with a function.
   * @param createIssue What the forge does when asked to open an issue.
   * @returns The items, and the issues the forge was asked to open.
   */
  function withForge (createIssue: () => Promise<unknown>): { items: DevtoolForgeItems, asked: unknown[][] } {
    const integration = (slug: string, type: string): IntegrationDefinition => ({ slug, name: slug, type, url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [integration('pulls', 'pullRequests'), integration('issues', 'issues')], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token', 'main/issues': 'token' })
    const asked: unknown[][] = []
    vi.spyOn(items, 'refresh').mockResolvedValue()
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { createIssue: async (...args: unknown[]) => (asked.push(args.slice(2)), createIssue()) }
    })
    return { items, asked }
  }

  /**
   * Writes what an issue is opened with, nothing set but its title and its description.
   * @param changes What it is opened with besides.
   * @returns What the issue is opened with, as the interface sends it.
   */
  function input (changes: Record<string, unknown> = {}): Record<string, unknown> {
    return { title: 'Broken link', body: '> quote', type: '', confidential: false, assignees: [], labels: [], milestone: null, startDate: null, dueDate: null, weight: null, healthStatus: null, status: null, iteration: null, parent: null, linkedItems: { ids: [], type: 'related' }, contacts: [], projects: [], customFields: [], template: null, ...changes }
  }

  it('opens the issue with its title trimmed, then reads the issues again', async () => {
    const { items, asked } = withForge(async () => ({ number: 12, url: 'https://github.com/example/api/issues/12' }))

    expect(await items.createIssue('main/issues', 3, input({ title: '  Broken link ', linkedItems: { ids: ['w7'], type: 'blocks' } }))).toEqual({ key: 'main/issues', id: 3, issue: { number: 12, url: 'https://github.com/example/api/issues/12' }, error: null })
    expect(asked).toEqual([[input({ linkedItems: { ids: ['w7'], type: 'blocks' } })]])
    expect(items.refresh).toHaveBeenCalledWith('main/issues')
  })

  it('tells why the forge refused the issue, without reading the issues again', async () => {
    const { items } = withForge(async () => {
      throw new ForgeError(403, 'forbidden')
    })

    const refused = await items.createIssue('main/issues', 3, input())
    expect(refused.issue).toBeNull()
    expect(refused.error).toContain('forbidden')
    expect(items.refresh).not.toHaveBeenCalled()
  })

  it.each([
    [input({ title: '  ' }), 'An issue needs a title'],
    [input({ title: 'x'.repeat(256) }), 'The title of an issue holds at most 255 characters'],
    [input({ body: 42 }), 'The description of an issue is a text of at most 1048576 characters'],
    [input({ type: null }), 'The type of the issue cannot be read'],
    [input({ labels: [''] }), 'The labels of the issue cannot be read'],
    [input({ assignees: Array.from({ length: 101 }, (_, index) => `user${index}`) }), 'The assignees of the issue cannot be read'],
    [input({ dueDate: '31/12/2026' }), 'The dueDate of the issue cannot be read'],
    [input({ confidential: 'yes' }), 'Whether the issue is confidential cannot be read'],
    [input({ weight: -1 }), 'The weight of an issue is a whole number from 0'],
    [input({ weight: 1.5 }), 'The weight of an issue is a whole number from 0'],
    [input({ healthStatus: 'fine' }), 'The health status of the issue cannot be read'],
    [input({ linkedItems: { ids: [7], type: 'related' } }), 'The issues linked to the issue cannot be read'],
    [input({ linkedItems: { ids: [], type: 'duplicates' } }), 'The issues linked to the issue cannot be read'],
    [input({ customFields: [{ id: 'f1', type: 'number', value: 'two' }] }), 'The custom fields of the issue cannot be read'],
    ['Broken link', 'No issue to open']
  ])('refuses %j without asking the forge', async (sent, error) => {
    const { items, asked } = withForge(async () => ({ number: 1, url: '' }))

    expect(await items.createIssue('main/issues', 1, sent)).toMatchObject({ issue: null, error })
    expect(asked).toEqual([])
  })

  it('refuses an issue on an integration listing no issues, without asking the forge', async () => {
    const { items, asked } = withForge(async () => ({ number: 1, url: '' }))

    expect(await items.createIssue('main/pulls', 3, input())).toMatchObject({ issue: null, error: 'no integration main/pulls listing issues' })
    expect(asked).toEqual([])
  })
})

describe('a pull request opened from the devtool', () => {
  /**
   * Builds the items of a repository listing pull requests and issues, whose forge reads the form of pull requests
   * and opens them with functions.
   * @param forge What the forge does when asked for the form, and to open a pull request.
   * @param forge.pullRequestForm Reads the form.
   * @param forge.createPullRequest Opens a pull request.
   * @returns The items, and the arguments the forge was asked with.
   */
  function withForge (forge: { pullRequestForm?: () => Promise<unknown>, createPullRequest?: () => Promise<unknown> }): { items: DevtoolForgeItems, asked: unknown[][] } {
    const integration = (slug: string, type: string): IntegrationDefinition => ({ slug, name: slug, type, url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [integration('pulls', 'pullRequests'), integration('issues', 'issues')], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token', 'main/issues': 'token' })
    const asked: unknown[][] = []
    vi.spyOn(items, 'refresh').mockResolvedValue()
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: {
        pullRequestForm: async (...args: unknown[]) => (asked.push(args.slice(2)), forge.pullRequestForm?.()),
        createPullRequest: async (...args: unknown[]) => (asked.push(args.slice(2)), forge.createPullRequest?.()),
        fileSide: async (_repository: unknown, _token: unknown, commit: string) => ({ kind: 'bytes', bytes: Buffer.from(`at ${commit}\n`) })
      }
    })
    return { items, asked }
  }

  /**
   * Writes what a pull request is opened with, from a branch to another with a title.
   * @param changes What it is opened with besides.
   * @returns What the pull request is opened with, as the interface sends it.
   */
  function input (changes: Record<string, unknown> = {}): Record<string, unknown> {
    return { source: 'fix-login', target: 'main', title: 'Fix login', body: '', draft: false, assignees: [], reviewers: [], labels: [], milestone: null, removeSourceBranch: false, squash: false, mergeAfter: null, template: null, ...changes }
  }

  it('reads the form, and keeps the comparison so that the diff of each of its files is read', async () => {
    const comparison = { base: 'b0', head: 'c2', commits: [], files: [{ status: 'M', path: 'a.ts', from: null, additions: 1, deletions: 1, fingerprint: 'f', viewed: null }], truncated: false }
    const { items, asked } = withForge({ pullRequestForm: async () => ({ canCreate: true, defaultBranch: 'main', source: 'fix-login', target: 'main', comparison }) })

    expect(await items.pullRequestForm('main/pulls', 2, 'fix-login', null)).toMatchObject({ key: 'main/pulls', id: 2, canCreate: true, error: null })
    expect(asked).toEqual([['fix-login', null]])
    const diff = await items.diff('main/pulls', FORGE_COMPARED_BRANCHES, forgeComparisonTarget(comparison), 'a.ts')
    expect(diff).toMatchObject({ number: FORGE_COMPARED_BRANCHES, path: 'a.ts', error: null })
    expect(JSON.stringify(diff.content)).toContain('at b0')
  })

  it('refuses a branch that is not one, or an integration listing no pull requests, without asking the forge', async () => {
    const { items, asked } = withForge({ pullRequestForm: async () => ({}) })

    expect(await items.pullRequestForm('main/pulls', 1, 'fix login', null)).toMatchObject({ canCreate: false, error: 'The branches of the pull request cannot be read' })
    expect(await items.pullRequestForm('main/pulls', 1, null, 42)).toMatchObject({ error: 'The branches of the pull request cannot be read' })
    expect(await items.pullRequestForm('main/issues', 1, null, null)).toMatchObject({ error: 'no integration of pull requests main/issues' })
    expect(asked).toEqual([])
  })

  it('opens the pull request, tells what the forge refused to set, then reads the pull requests again', async () => {
    const { items, asked } = withForge({ createPullRequest: async () => ({ number: 7, url: 'https://github.com/example/api/pull/7', failures: ['Reviewers: refused'] }) })

    expect(await items.createPullRequest('main/pulls', 3, input({ title: ' Fix login ', reviewers: ['ada'] }), null)).toEqual({
      key: 'main/pulls',
      id: 3,
      pullRequest: { number: 7, url: 'https://github.com/example/api/pull/7' },
      failures: ['Reviewers: refused'],
      error: null
    })
    expect(await items.createPullRequest('main/pulls', 4, input(), 7)).toMatchObject({ pullRequest: { number: 7 } })
    expect(asked).toEqual([[input({ reviewers: ['ada'] }), null], [input(), 7]])
    expect(items.refresh).toHaveBeenCalledWith('main/pulls')
  })

  it('tells why the forge refused the pull request, without reading the pull requests again', async () => {
    const { items } = withForge({
      createPullRequest: async () => {
        throw new ForgeError(422, 'GitLab 422: Another open merge request already exists for this source branch: !40')
      }
    })

    const refused = await items.createPullRequest('main/pulls', 3, input(), null)
    expect(refused).toMatchObject({ pullRequest: null, failures: [] })
    expect(refused.error).toContain('Another open merge request already exists')
    expect(items.refresh).not.toHaveBeenCalled()
  })

  it.each([
    [input({ source: 'main' }), 'The source and target branches are the same'],
    [input({ source: 'fix login' }), 'The branches of the pull request cannot be read'],
    [input({ target: '' }), 'The branches of the pull request cannot be read'],
    [input({ title: '  ' }), 'A pull request needs a title'],
    [input({ title: 'x'.repeat(256) }), 'The title of a pull request holds at most 255 characters'],
    [input({ body: null }), 'The description of a pull request is a text of at most 1048576 characters'],
    [input({ reviewers: [''] }), 'The reviewers of the pull request cannot be read'],
    [input({ labels: 'bug' }), 'The labels of the pull request cannot be read'],
    [input({ milestone: '' }), 'The milestone of the pull request cannot be read'],
    [input({ template: 3 }), 'The template of the pull request cannot be read'],
    [input({ draft: 'yes' }), 'The options of the pull request cannot be read'],
    [input({ mergeAfter: '24/12/2026' }), 'The time before which the pull request is not merged cannot be read'],
    [input({ mergeAfter: '2026-13-45T99:99' }), 'The time before which the pull request is not merged cannot be read'],
    ['Fix login', 'No pull request to open']
  ])('refuses %j without asking the forge', async (sent, error) => {
    const { items, asked } = withForge({ createPullRequest: async () => ({ number: 1, url: '', failures: [] }) })

    expect(await items.createPullRequest('main/pulls', 1, sent, null)).toMatchObject({ pullRequest: null, error })
    expect(asked).toEqual([])
  })

  it('refuses to set again the fields of a pull request whose number is not one', async () => {
    const { items, asked } = withForge({ createPullRequest: async () => ({ number: 1, url: '', failures: [] }) })

    expect(await items.createPullRequest('main/pulls', 1, input(), -2)).toMatchObject({ error: 'The pull request opened before cannot be read' })
    expect(asked).toEqual([])
  })
})

describe('the branch of an issue', () => {
  it('asks the forge for the branch of an issue, and refuses an issue that is not one or a list of pull requests', async () => {
    const integration = (slug: string, type: string): IntegrationDefinition => ({ slug, name: slug, type, url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [integration('pulls', 'pullRequests'), integration('issues', 'issues')], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token', 'main/issues': 'token' })
    const asked: unknown[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { createIssueBranch: async (_repository: unknown, _token: unknown, number: number) => (asked.push(number), { branch: `${number}-fix`, created: true }) }
    })

    expect(await items.createIssueBranch('main/issues', 1, 12)).toEqual({ key: 'main/issues', id: 1, branch: '12-fix', created: true, error: null })
    expect(await items.createIssueBranch('main/issues', 2, 1.5)).toMatchObject({ branch: null, error: 'The issue cannot be read' })
    expect(await items.createIssueBranch('main/issues', 3, '12')).toMatchObject({ branch: null, error: 'The issue cannot be read' })
    expect(await items.createIssueBranch('main/pulls', 4, 12)).toMatchObject({ branch: null, error: 'no integration main/pulls listing issues' })
    expect(asked).toEqual([12])
  })
})

describe('the pull requests holding a commit', () => {
  it('asks the forge for a hash, and refuses anything else or an unknown integration without asking it', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token' })
    const asked: string[] = []
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { commitRequests: async (_repository: unknown, _token: unknown, sha: string) => (asked.push(sha), sha === 'dead' ? Promise.reject(new ForgeError(502, 'unavailable')) : [6, 5]) }
    })

    expect(await items.commitRequests('main/pulls', 1, '4b2ffcb4')).toEqual({ key: 'main/pulls', id: 1, sha: '4b2ffcb4', numbers: [6, 5], error: null })
    const failed = await items.commitRequests('main/pulls', 2, 'dead')
    expect(failed.numbers).toEqual([])
    expect(failed.error).toContain('unavailable')
    expect(await items.commitRequests('main/pulls', 3, 'HEAD~1')).toMatchObject({ numbers: [], error: 'HEAD~1 is not the hash of a commit' })
    expect(await items.commitRequests('main/other', 4, '4b2ffcb4')).toMatchObject({ error: 'no integration main/other' })
    expect(asked).toEqual(['4b2ffcb4', 'dead'])
  })
})

describe('the versions of a comment', () => {
  it('reads them each time, and tells why they could not be read', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, { 'main/pulls': 'token' })
    const version = { editor: null, at: '2026-12-01T10:00:00Z', body: 'First' }
    let reads = 0
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { noteVersions: async () => (reads += 1) === 3 ? Promise.reject(new ForgeError(502, 'unavailable')) : [version] }
    })

    expect(await items.noteVersions('main/pulls', 'IC_1')).toEqual({ key: 'main/pulls', noteId: 'IC_1', versions: [version], error: null })
    expect(await items.noteVersions('main/pulls', 'IC_1')).toEqual({ key: 'main/pulls', noteId: 'IC_1', versions: [version], error: null })
    const failed = await items.noteVersions('main/pulls', 'IC_1')
    expect(failed.versions).toEqual([])
    expect(failed.error).toContain('unavailable')
    expect(await items.noteVersions('main/pulls', 7)).toMatchObject({ noteId: '', error: 'no comment' })
    expect(await items.noteVersions('main/other', 'IC_1')).toMatchObject({ error: 'no integration main/other' })
    expect(reads).toBe(3)
  })
})

/**
 * Starts a read that answers through a callback, and gives every answer it sent.
 * @param read Starts the read with the callback.
 * @returns The answers, in order.
 */
async function answers<T = unknown> (read: (reply: (payload: T) => Promise<void>) => Promise<void>): Promise<T[]> {
  const sent: T[] = []
  await read(async payload => void sent.push(payload))
  return sent
}

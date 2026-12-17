import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ForgeError, type MediaChange } from '@appsys-sas/devtool-git'
import type { ForgeItemsPayload, IntegrationDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DEFAULT_AGENT_ACTIONS, DEFAULT_FORGE_FILTERS, logger, OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandAutomation } from '../../src/command-automation.js'
import { integrationAutomationKey } from '../../src/configure.js'
import { DevtoolForgeItems } from '../../src/forge-items.js'
import { GitMediaShelf } from '../../src/git-media.js'

/** The settings of the devtool the items read: no repository of the Git page. */
const NO_GIT = { git: { repositories: [], ignore: [] } }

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
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({ repository: { host: 'github.com', path: 'example/api' }, forge: { pullRequests: list, issues: list } })

    await items.refresh('main/items')

    return asked
  }

  it('reads the open items only unless a filter or an action of agents names another state', async () => {
    expect(await statesRead({ filters: [...DEFAULT_FORGE_FILTERS.pullRequests], agentActions: [...DEFAULT_AGENT_ACTIONS.pullRequests] })).toEqual([['open']])
    expect(await statesRead({ type: 'issues', filters: [...DEFAULT_FORGE_FILTERS.issues], agentActions: [...DEFAULT_AGENT_ACTIONS.issues] })).toEqual([['open']])
  })

  it('reads the open items apart from once each other state the filters and the actions of agents name', async () => {
    const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const explain = { ...DEFAULT_AGENT_ACTIONS.pullRequests[0], criteria: { ...OPEN_ITEMS, states: ['closed' as const, 'merged' as const] } }
    expect(await statesRead({ filters: [merged, ...DEFAULT_FORGE_FILTERS.pullRequests], agentActions: [explain] })).toEqual([['open'], ['merged', 'closed']])
    const closed = { slug: 'closed', name: 'Closed', badge: false, criteria: { ...OPEN_ITEMS, states: ['closed' as const] } }
    expect(await statesRead({ type: 'issues', filters: [closed] })).toEqual([['open'], ['closed']])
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
    const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [merged], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config, {}, {})
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { pullRequests: async (_repository: unknown, _token: unknown, states: string[]) => answer(states) }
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
    const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const integration = (filters: unknown[]): IntegrationDefinition => ({ slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters, agentActions: [], refresh: 0 }) as unknown as IntegrationDefinition
    const config = (filters: unknown[]): RuntimeConfig => ({ adt: NO_GIT, projects: { main: { slug: 'main', path: folder, integrations: [integration(filters)], directories: {} } } }) as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '', media: new GitMediaShelf() })
    items.configure(config([merged]), {}, {})
    vi.spyOn(items as unknown as { forgeOf: () => unknown }, 'forgeOf').mockReturnValue({
      repository: { host: 'github.com', path: 'example/api' },
      forge: { pullRequests: async (_repository: unknown, _token: unknown, states: string[]) => ({ viewer: 'ada', items: states.includes('open') ? [pullRequest(1, 'open', '2026-12-01T09:00:00Z')] : [pullRequest(2, 'merged', '2026-12-01T10:00:00Z')] }) }
    })
    await items.refresh('main/pulls')
    expect(published[0]?.items.map(item => item.number)).toEqual([2, 1])

    items.configure(config([]), {}, {})

    expect(published[0]).toMatchObject({ viewer: 'ada', loading: false })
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

describe('the files of a pull request', () => {
  it('reads the pull requests of a repository of the Git page, and the diff of a file only among the files read last', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] } }, projects: {} } as unknown as RuntimeConfig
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
    expect(await items.changes(key, 7, null)).toMatchObject({ key, number: 7, commit: null, base: 'b0', head: 'h1', error: null })
    expect((await items.diff(key, 7, null, 'other.ts')).error).toMatch(/not among the files read last/)
    expect((await items.diff(key, 7, null, 'new.ts')).content).toEqual({ kind: 'text', before: 'b0', after: 'h1' })
    expect(sides).toEqual(['b0:old.ts', 'h1:new.ts'])
    expect((await items.changes('main/issues', 7, null)).error).toMatch(/no integration of pull requests/)
  })

  it('opens a medium of a pull request with the token of the integration as it reads now, forgetting a token refused, and never once the integration changed or left', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { adt: { git: { repositories: [{ path: folder, integrations: [pulls], restore: null }], ignore: [] } }, projects: {} } as unknown as RuntimeConfig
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
    items.configure({ ...config, adt: { git: { repositories: [], ignore: [] } } } as unknown as RuntimeConfig, {}, {})
    expect(await after.open()).toBeNull()
    expect(fileStream).toHaveBeenCalledTimes(2)
  })
})

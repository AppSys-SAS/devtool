import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ForgeError } from '@appsys-sas/devtool-git'
import type { ForgeItemsPayload, IntegrationDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DEFAULT_AGENT_ACTIONS, DEFAULT_FORGE_FILTERS, logger, OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationAutomationKey } from '../../src/configure.js'
import { DevtoolForgeItems } from '../../src/forge-items.js'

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
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '' })
    items.configure(config, { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }, { 'main/pulls': '{{ $(echo secret-1 >&2; exit 2) }}' })

    await items.refresh('main/pulls')

    expect(published.find(state => state.key === 'main/pulls')?.error).toBe('the token cannot be read: a command failed with exit code 2')
    expect(JSON.stringify([published, vi.mocked(logger.warn).mock.calls])).not.toMatch(/secret|echo/)
  })

  it('keeps the token read for a new configuration when a read started before it fails', async () => {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 } as unknown as IntegrationDefinition
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '' })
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
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const automations = { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }
    let refreshing = false
    const items: DevtoolForgeItems = new DevtoolForgeItems({
      publish: async () => {
        if (refreshing) {
          refreshing = false
          items.configure(config, automations, { 'main/pulls': 'new-token' })
        }
      },
      readAuth: async () => ''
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
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '' })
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
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [read], directories: {} } } } as unknown as RuntimeConfig
    const items = new DevtoolForgeItems({ publish: async () => undefined, readAuth: async () => '' })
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

  it('reads once each state the filters and the actions of agents name, open first', async () => {
    const merged = { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged' as const] } }
    const explain = { ...DEFAULT_AGENT_ACTIONS.pullRequests[0], criteria: { ...OPEN_ITEMS, states: ['closed' as const, 'merged' as const] } }
    expect(await statesRead({ filters: [merged, ...DEFAULT_FORGE_FILTERS.pullRequests], agentActions: [explain] })).toEqual([['open', 'merged', 'closed']])
    const closed = { slug: 'closed', name: 'Closed', badge: false, criteria: { ...OPEN_ITEMS, states: ['closed' as const] } }
    expect(await statesRead({ type: 'issues', filters: [closed] })).toEqual([['open', 'closed']])
  })
})

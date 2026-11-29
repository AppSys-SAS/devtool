import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ForgeItemsPayload, IntegrationDefinition, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { logger } from '@appsys-sas/devtool-shared'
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
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', provider: { name: 'github', label: 'GitHub' }, refresh: 0 } as IntegrationDefinition
    const config = { projects: { main: { slug: 'main', path: folder, integrations: [pulls], directories: {} } } } as unknown as RuntimeConfig
    let published: ForgeItemsPayload[] = []
    const items = new DevtoolForgeItems({ publish: async payload => void (published = payload), readAuth: async () => '' })
    items.configure(config, { [integrationAutomationKey('main/pulls')]: { unless: null, opAccount: null, answers: [] } }, { 'main/pulls': '{{ $(echo secret-1 >&2; exit 2) }}' })

    await items.refresh('main/pulls')

    expect(published.find(state => state.key === 'main/pulls')?.error).toBe('the token cannot be read: a command failed with exit code 2')
    expect(JSON.stringify([published, vi.mocked(logger.warn).mock.calls])).not.toMatch(/secret|echo/)
  })
})

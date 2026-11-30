import { logger } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpHost } from '../../src/host.js'
import { terminalTools } from '../../src/terminals.js'
import type { McpCall } from '../../src/tool.js'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('restore_folder', () => {
  it('logs a reload of the configuration that fails once the restore command ended, never leaving it unhandled', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    let onExit = (): void => undefined
    const host = {
      config: { projects: { main: { name: 'Main', path: '/tmp/main', missing: true, restore: { name: 'Clone', args: ['git', 'clone'] }, restoreRule: { level: 'allow', from: 'test' }, directories: {} } } },
      newCommandStream: vi.fn(async (_data: unknown, hooks: { onExit: () => void }) => {
        onExit = hooks.onExit
        return { slug: 'clone', name: 'Clone Main', projectSlug: 'main', directorySlug: null, running: true, exitCode: null, cwd: '/tmp', args: [], output: '', outputStart: 0, portConflict: null }
      }),
      reconfigure: vi.fn(async () => Promise.reject(new Error('the certificate cannot be read')))
    } as unknown as McpHost
    const call = { describe: vi.fn(), authorize: vi.fn(async () => ({ decision: 'allow', inputs: null })), client: null } as unknown as McpCall

    await terminalTools(host).find(tool => tool.name === 'restore_folder')!.run({ section: 'main' }, call)
    onExit()

    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith('MCP', 'Config', 'Not reloaded: the certificate cannot be read')
    })
  })
})

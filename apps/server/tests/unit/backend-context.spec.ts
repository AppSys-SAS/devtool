import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import treeKill from 'tree-kill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackendContext } from '../../src/environment.js'

vi.mock('@appsys-sas/devtool-environment', async original => ({ ...await original<typeof import('@appsys-sas/devtool-environment')>(), DEVELOPER_ANSWER_MS: 2000, STDIO_GRACE_MS: 100 }))
vi.mock('tree-kill', async original => ({ default: vi.fn((await original<{ default: typeof treeKill }>()).default) }))

let folder: string

beforeEach(async () => {
  vi.mocked(treeKill).mockClear()
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-backend-context-'))
  vi.stubEnv('ADT_CONFIG_FOLDER', folder)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('createBackendContext', () => {
  it('reads a value block from a command, stopping one that does not answer within the time the developer has', async () => {
    const context = createBackendContext({}, async () => '')
    expect(await context.resolve('{{ $(echo token) }}')).toBe('token')

    await expect(context.resolve('{{ $(sleep 5; echo late) }}')).rejects.toThrow('did not end within')
    expect(treeKill).toHaveBeenCalledTimes(1)
  })

  it('gives the value of a command once it ended, leaving alone a process it left running with its output open', async () => {
    const context = createBackendContext({}, async () => '')
    const pidFile = path.join(folder, 'detached')

    try {
      expect(await context.resolve(`{{ $(sleep 30 & echo $! > "${pidFile}"; echo value) }}`)).toBe('value')
      expect(treeKill).not.toHaveBeenCalled()
      const pid = Number((await fs.readFile(pidFile, 'utf-8')).trim())
      expect(pid).toBeGreaterThan(0)
      expect(() => process.kill(pid, 0)).not.toThrow()
    } finally {
      const pid = Number((await fs.readFile(pidFile, 'utf-8').catch(() => '')).trim())
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          void pid
        }
      }
    }
  })

  it('describes a value block it cannot read without quoting the command, its output or the file', async () => {
    const context = createBackendContext({}, async () => '')

    await expect(context.resolve('{{ $(echo secret-1 >&2; exit 4) }}')).rejects.toThrow(/^a command failed with exit code 4$/)
    await expect(context.resolve('{{ file://secret-2.txt }}')).rejects.toThrow(/^a file is missing$/)
  })

  it('kills the processes a value block command started once it does not answer in time', async () => {
    const context = createBackendContext({}, async () => '')
    const pidFile = path.join(folder, 'child')

    await expect(context.resolve(`{{ $(sleep 30 & echo $! > "${pidFile}"; wait) }}`)).rejects.toThrow('did not end within')
    const child = Number((await fs.readFile(pidFile, 'utf-8')).trim())
    expect(child).toBeGreaterThan(0)
    await vi.waitFor(() => {
      expect(() => process.kill(child, 0)).toThrow()
    })
  })
})

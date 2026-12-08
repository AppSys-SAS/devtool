import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { McpSettings } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolApprovals, type McpPermission } from '../../src/approvals.js'

let folder: string

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'approvals-check-'))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

/**
 * Builds the approvals of a devtool whose interface is open, the agent `agent` accepted by the configuration.
 * @returns The approvals, with the session `s1` of the agent open.
 */
async function approvalsOfAgent (): Promise<DevtoolApprovals> {
  const approvals = new DevtoolApprovals({ publish: async () => undefined, interfaces: () => 1, port: () => 0 })
  await approvals.configure({ clients: { allow: ['agent'], deny: [], level: 'ask' }, timeout: 120, notifications: false } as unknown as McpSettings, folder)
  await approvals.openSession('s1', 'agent', null, null)
  return approvals
}

/**
 * Gives the requests waiting for a person.
 * @param approvals The approvals.
 * @returns Their identifiers.
 */
function waiting (approvals: DevtoolApprovals): string[] {
  return [...(approvals as unknown as { _pending: Map<string, unknown> })._pending.keys()]
}

/**
 * Builds a call to run a command, asking a person and grantable for the session.
 * @param check Its check, if any.
 * @returns The permission.
 */
function runPermission (check?: () => void): McpPermission {
  return { action: 'run', rule: { level: 'ask', from: 'test' }, title: 'Run dev', grantKey: 'run:main/api/dev', check }
}

describe('DevtoolApprovals check', () => {
  it('keeps no answer for the session when the check fails once the person answered, the next call asking again', async () => {
    const approvals = await approvalsOfAgent()
    const first = approvals.authorize('s1', 'run_command', runPermission(() => {
      throw new Error('the command changed')
    }))
    await vi.waitFor(() => expect(waiting(approvals)).toHaveLength(1))
    approvals.answer(waiting(approvals)[0], 'session', null)
    await expect(first).rejects.toThrow('the command changed')

    const second = approvals.authorize('s1', 'run_command', runPermission())
    await vi.waitFor(() => expect(waiting(approvals)).toHaveLength(1))
    approvals.answer(waiting(approvals)[0], 'session', null)
    expect((await second).decision).toBe('session')
  })

  it('checks a call a grant decides too, failing it', async () => {
    const approvals = await approvalsOfAgent()
    const first = approvals.authorize('s1', 'run_command', runPermission())
    await vi.waitFor(() => expect(waiting(approvals)).toHaveLength(1))
    approvals.answer(waiting(approvals)[0], 'session', null)
    await first
    await expect(approvals.authorize('s1', 'run_command', runPermission(() => {
      throw new Error('the command changed')
    }))).rejects.toThrow('the command changed')
    expect(waiting(approvals)).toHaveLength(0)
  })
})

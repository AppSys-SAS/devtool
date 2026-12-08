import { describe, expect, it, vi } from 'vitest'
import type { McpPermission } from '../../src/approvals.js'
import type { McpHost } from '../../src/host.js'
import { terminalTools } from '../../src/terminals.js'
import type { McpCall } from '../../src/tool.js'

const RULES = { read: { level: 'allow', from: 'test' }, run: { level: 'ask', from: 'test' }, control: { level: 'ask', from: 'test' } }

/**
 * Builds a configuration whose section `main` holds the project `api` and its main command `dev`.
 * @param env - The environment of the command.
 * @returns The configuration.
 */
function configWith (env: Record<string, string>): Record<string, unknown> {
  const dev = { slug: 'dev', name: 'Dev', args: ['serve'], env, shell: null, killSignal: null, notifications: false, detached: false, mcp: RULES, script: null }
  return {
    adt: { mcp: { terminals: RULES } },
    projects: {
      main: {
        slug: 'main',
        name: 'Main',
        mcp: RULES,
        directories: { api: { slug: 'api', name: 'API', path: '/work/api', missing: false, mcp: RULES, defaultAction: { shortcut: { type: 'command', slug: 'dev' } }, extras: { dev } } }
      }
    }
  }
}

/** A server holding a configuration, the automation of its commands kept apart as the server keeps it. */
type HostWithAutomation = McpHost & { automation: string }

/**
 * Builds a server holding the configuration given, the main terminal of `api` stopped when asked.
 * @param stopped - Whether the main terminal of `api` exists, stopped.
 * @returns The server and its main terminal.
 */
function hostWith (stopped: boolean): { host: HostWithAutomation, terminal: { update: ReturnType<typeof vi.fn> } } {
  const terminal = { slug: 't1', name: 'API', projectSlug: 'main', directorySlug: 'api', primary: true, running: false, command: 'dev', origin: null, exitCode: 0, cwd: '/work/api', args: [], runningArgs: null, outdated: null, portConflict: null, output: [], outputStart: 0, update: vi.fn(async () => undefined) }
  const host = {
    config: configWith({ API: 'one' }),
    automation: 'answer one',
    streams: stopped ? [terminal] : [],
    newCommandStream: vi.fn(async () => terminal),
    commandFingerprint (section: string, directory: string, command: string): string | null {
      const projects = host.config.projects as Record<string, { directories: Record<string, { extras: Record<string, unknown> }> }>
      const extra = projects[section]?.directories[directory]?.extras[command]
      return extra ? JSON.stringify({ extra, automation: host.automation }) : null
    }
  } as unknown as HostWithAutomation
  return { host, terminal }
}

/**
 * Builds a call whose request, once answered, first lets the configuration change, then checks the call as the
 * approvals do before keeping an answer.
 * @param change - Changes the configuration while the request waits, if anything.
 * @returns The call.
 */
function callChanging (change: () => void): McpCall {
  return {
    describe: vi.fn(),
    authorize: vi.fn(async (permission: McpPermission) => {
      change()
      permission.check?.()
      return { decision: 'allow', inputs: null }
    }),
    client: 'agent'
  } as unknown as McpCall
}

/**
 * Runs `main/api/dev` through `run_command`.
 * @param host - The server.
 * @param call - The call.
 * @returns What the tool returns.
 */
async function runDev (host: McpHost, call: McpCall): Promise<unknown> {
  return terminalTools(host).find(candidate => candidate.name === 'run_command')!.run({ command: 'main/api/dev' }, call)
}

describe('run_command', () => {
  it('runs nothing once the command changed in the configuration while it was asked, in its main terminal or a new one', async () => {
    for (const stopped of [true, false]) {
      const { host, terminal } = hostWith(stopped)
      const call = callChanging(() => {
        Object.assign(host, { config: configWith({ API: 'two' }) })
      })
      await expect(runDev(host, call)).rejects.toThrow('main/api/dev changed in the configuration while it was asked and was not run: run it again to run it as it is now')
      expect(terminal.update).not.toHaveBeenCalled()
      expect(host.newCommandStream).not.toHaveBeenCalled()
    }
  })

  it('runs nothing once only the automation of the command changed while it was asked', async () => {
    const { host, terminal } = hostWith(true)
    await expect(runDev(host, callChanging(() => {
      host.automation = 'answer two'
    }))).rejects.toThrow('main/api/dev changed in the configuration while it was asked and was not run')
    expect(terminal.update).not.toHaveBeenCalled()
  })

  it('runs the command approved when the configuration kept it', async () => {
    const { host, terminal } = hostWith(true)
    await runDev(host, callChanging(() => undefined))
    expect(terminal.update).toHaveBeenCalledWith({ action: 'start' })

    const fresh = hostWith(false)
    await runDev(fresh.host, callChanging(() => {
      Object.assign(fresh.host, { config: configWith({ API: 'one' }) })
    }))
    expect(fresh.host.newCommandStream).toHaveBeenCalledWith(expect.objectContaining({ env: { API: 'one' }, options: expect.objectContaining({ command: 'dev' }) as unknown }))
  })
})

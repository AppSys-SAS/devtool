import { describe, expect, it } from 'vitest'
import type { CommandAutomation } from '../../src/command-automation.js'
import { DevtoolServer } from '../../src/server.js'

/**
 * Builds a server whose section `main` holds the project `api` and its command `dev`.
 * @param env - The environment of the command.
 * @param automation - What the server does around the command, null for nothing.
 * @returns The server.
 */
function serverWith (env: Record<string, string>, automation: CommandAutomation | null): DevtoolServer {
  return Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
    config: { projects: { main: { directories: { api: { extras: { dev: { slug: 'dev', args: ['serve'], env } } } } } } },
    configWrapper: { automations: automation ? { 'main/api/dev': automation } : {} }
  })
}

/**
 * Builds an automation answering one question.
 * @param pattern The question.
 * @param value The answer.
 * @returns The automation.
 */
function answering (pattern: RegExp, value: string): CommandAutomation {
  return { unless: null, opAccount: null, answers: [{ pattern, value }] }
}

describe('commandFingerprint', () => {
  it('gives the same fingerprint for the same command read again, another one once the command or its automation changes', () => {
    const fingerprint = serverWith({ API: 'one' }, answering(/Name\?/, 'one')).commandFingerprint('main', 'api', 'dev')
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(serverWith({ API: 'one' }, answering(/Name\?/, 'one')).commandFingerprint('main', 'api', 'dev')).toBe(fingerprint)
    expect(serverWith({ API: 'two' }, answering(/Name\?/, 'one')).commandFingerprint('main', 'api', 'dev')).not.toBe(fingerprint)
    expect(serverWith({ API: 'one' }, answering(/Name\?/i, 'one')).commandFingerprint('main', 'api', 'dev')).not.toBe(fingerprint)
    expect(serverWith({ API: 'one' }, answering(/Name\?/, 'two')).commandFingerprint('main', 'api', 'dev')).not.toBe(fingerprint)
    expect(serverWith({ API: 'one' }, null).commandFingerprint('main', 'api', 'dev')).not.toBe(fingerprint)
  })

  it('gives none for a command the configuration does not declare', () => {
    expect(serverWith({ API: 'one' }, null).commandFingerprint('main', 'api', 'test')).toBeNull()
  })
})

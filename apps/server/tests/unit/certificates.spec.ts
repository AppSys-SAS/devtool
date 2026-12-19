import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CertificatePayload, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandAutomation } from '../../src/command-automation.js'
import type { CommandStreamHooks } from '../../src/command-stream.js'
import { DevtoolCertificates } from '../../src/certificates.js'
import { certificateAutomationKey } from '../../src/configure.js'

let folder: string

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'certificates-spec-'))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('renewal of a certificate', () => {
  it('ends a renewal its unless check skips, keeping the certificate, then renews it again when asked', async () => {
    const published: CertificatePayload[][] = []
    let hooks: CommandStreamHooks = {}
    const host = {
      publish: vi.fn(async (payload: CertificatePayload[]) => {
        published.push(payload)
      }),
      run: vi.fn(async (_data: unknown, given: CommandStreamHooks) => {
        hooks = given
      }),
      reload: vi.fn(async () => undefined),
      synchronizedPaths: (files: string[]) => files,
      refreshEnvironment: vi.fn(async () => undefined)
    }
    const certificates = new DevtoolCertificates(host)
    const config = {
      adt: { cacheDir: folder },
      loadBalancers: {
        '.example.dev': {
          crt: path.join(folder, 'example.crt'),
          key: path.join(folder, 'example.key'),
          warn: 30,
          acme: { trigger: 'button', before: 30, env: {}, lego: null, command: ['renew-certificate'] }
        }
      }
    } as unknown as RuntimeConfig
    const automation = { unless: ['certificate-still-valid'], answers: [] } as unknown as CommandAutomation
    await certificates.configure(config, { [certificateAutomationKey('example.dev')]: automation })
    const last = (): CertificatePayload | undefined => published.at(-1)?.[0]

    await certificates.renew('example.dev', 'tag-1')
    expect(host.run).toHaveBeenCalledTimes(1)
    expect(hooks.automation).toBe(automation)
    expect(last()).toMatchObject({ renewal: 'running', skipped: false })

    hooks.onSkip?.()
    await vi.waitFor(() => expect(last()).toMatchObject({ renewal: null, skipped: true }))
    expect(host.reload).not.toHaveBeenCalled()
    expect(host.refreshEnvironment).not.toHaveBeenCalled()

    await certificates.renew('example.dev', 'tag-2')
    expect(host.run).toHaveBeenCalledTimes(2)
    expect(last()).toMatchObject({ renewal: 'running', skipped: false })
    hooks.onExit?.(0)
    await vi.waitFor(() => expect(host.refreshEnvironment).toHaveBeenCalledTimes(1))
    expect(host.reload).toHaveBeenCalledTimes(1)
    expect(host.reload.mock.invocationCallOrder[0]).toBeLessThan(host.refreshEnvironment.mock.invocationCallOrder[0])

    await certificates.renew('example.dev', 'tag-3')
    hooks.onExit?.(1)
    await vi.waitFor(() => expect(last()).toMatchObject({ renewal: null, error: 'renewal exited with code 1' }))
    expect(host.refreshEnvironment).toHaveBeenCalledTimes(1)
  })

  it('lets the terminal of an earlier renewal, started again, never end the renewal running since', async () => {
    const published: CertificatePayload[][] = []
    const given: CommandStreamHooks[] = []
    const host = {
      publish: vi.fn(async (payload: CertificatePayload[]) => {
        published.push(payload)
      }),
      run: vi.fn(async (_data: unknown, hooks: CommandStreamHooks) => {
        given.push(hooks)
      }),
      reload: vi.fn(async () => undefined),
      synchronizedPaths: (files: string[]) => files,
      refreshEnvironment: vi.fn(async () => undefined)
    }
    const certificates = new DevtoolCertificates(host)
    const config = {
      adt: { cacheDir: folder },
      loadBalancers: { '.example.dev': { crt: path.join(folder, 'example.crt'), key: path.join(folder, 'example.key'), warn: 30, acme: { trigger: 'button', before: 30, env: {}, lego: null, command: ['renew-certificate'] } } }
    } as unknown as RuntimeConfig
    await certificates.configure(config, {})
    const last = (): CertificatePayload | undefined => published.at(-1)?.[0]

    await certificates.renew('example.dev', 'first')
    given[0].onSkip?.()
    await vi.waitFor(() => expect(last()).toMatchObject({ renewal: null, skipped: true }))
    await certificates.renew('example.dev', 'second')
    expect(last()).toMatchObject({ renewal: 'running' })

    given[0].onSkip?.()
    given[0].onExit?.(0)
    await new Promise(resolve => {
      setTimeout(resolve, 20)
    })
    expect(last()).toMatchObject({ renewal: 'running', skipped: false })
    expect(host.reload).not.toHaveBeenCalled()

    given[1].onExit?.(0)
    await vi.waitFor(() => expect(host.reload).toHaveBeenCalledTimes(1))
    given[0].onExit?.(0)
    await vi.waitFor(() => expect(host.reload).toHaveBeenCalledTimes(2))
  })
})

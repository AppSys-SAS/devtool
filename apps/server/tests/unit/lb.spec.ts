import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DevtoolConfigure } from '../../src/configure.js'
import { DevtoolLB } from '../../src/lb.js'

const execFileAsync = promisify(execFile)

let folder: string
let lb: DevtoolLB | null = null

/** What the tests read of a load balancer. */
interface LoadBalancerInternals {
  /** The routes, by host. */
  proxy: { accessOf: (host: string) => unknown }
  /** The certificates served, by domain. */
  certificates: Record<string, unknown>
  /** The certificate of the secure server. */
  defaultCertificate: unknown
  /** The secure server, closed after each test. */
  secureServer: { close: () => void } | null
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-lb-'))
})

afterEach(async () => {
  ;(lb as unknown as LoadBalancerInternals | null)?.secureServer?.close()
  lb = null
  await fs.rm(folder, { recursive: true, force: true })
})

describe('DevtoolLB', () => {
  it('keeps the routes and certificates it serves when a certificate of a new configuration cannot be read', async () => {
    const crt = path.join(folder, 'example.crt')
    const key = path.join(folder, 'example.key')
    await execFileAsync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-subj', '/CN=old.example.dev'])
    const configure = new DevtoolConfigure({ adt: { host: 'old.example.dev' }, loadBalancers: { 'example.dev': { crt, key } } })
    await configure.reconfigure()
    const served = configure.runtimeConfig
    lb = await DevtoolLB.create({ config: served, serviceHeaders: {} })
    const internals = lb as unknown as LoadBalancerInternals
    const certificates = internals.certificates
    const defaultCertificate = internals.defaultCertificate
    expect(Object.keys(certificates)).toEqual(['.example.dev'])

    const next = { ...served, adt: { ...served.adt, host: 'new.example.dev' }, loadBalancers: { '.example.dev': { crt: 'not a certificate', key: 'not a key' } } } as unknown as RuntimeConfig
    await expect(lb.reload(next, {})).rejects.toThrow()

    expect(internals.proxy.accessOf('old.example.dev')).toBe('local')
    expect(internals.proxy.accessOf('new.example.dev')).toBeNull()
    expect(internals.certificates).toBe(certificates)
    expect(internals.defaultCertificate).toBe(defaultCertificate)
  })
})

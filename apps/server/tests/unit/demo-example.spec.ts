import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadMergedConfig, resolveDefaultConfigPaths } from '@appsys-sas/devtool-config'
import { readEnvironmentOptions } from '@appsys-sas/devtool-environment'
import { isRuntimeFile } from '../../../../docs/.vitepress/example-runtime-files.js'
import { DevtoolConfigure } from '../../src/configure.js'
import { createRuntimeConfig } from '../../src/index.js'

const EXAMPLE = path.resolve(import.meta.dirname, '../../../../docs/examples/demo')
const OPTIONS = { serverPort: undefined, loadBalancerPort: undefined, dnsPort: undefined, ssl: null, uiPath: null }

let copy: string

/**
 * Loads the configuration of the example copy as the server does.
 * @returns The configuration, reconfigured.
 */
async function loadExample (): Promise<DevtoolConfigure> {
  const { config, loadedPaths, sources, localPath } = await loadMergedConfig(resolveDefaultConfigPaths(path.join(copy, 'devtool')))
  const configure = new DevtoolConfigure(createRuntimeConfig(config, OPTIONS), {
    sources,
    localPath,
    sharedPath: loadedPaths.find(loadedPath => loadedPath !== localPath) ?? null
  })
  await configure.reconfigure()
  return configure
}

beforeAll(async () => {
  copy = await fs.mkdtemp(path.join(os.tmpdir(), 'demo-example-'))
  await fs.cp(EXAMPLE, copy, { recursive: true, filter: source => !isRuntimeFile(path.relative(EXAMPLE, source)) })
  execFileSync('sh', [path.join(copy, 'tools/stack/setup.sh'), 'certs'], { stdio: 'ignore' })
  vi.stubEnv('ADT_CONFIG_FOLDER', path.join(copy, 'devtool'))
}, 60_000)

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(copy, { recursive: true, force: true })
})

describe('the demo example', () => {
  it('loads every file of its configuration without a warning, with or without the 1Password account of the developer', async () => {
    vi.stubEnv('DEMO_1PASSWORD', undefined)
    expect((await loadExample()).warnings).toEqual([])

    vi.stubEnv('DEMO_1PASSWORD', 'example.1password.invalid')
    expect((await loadExample()).warnings).toEqual([])
    vi.stubEnv('DEMO_1PASSWORD', undefined)
  })

  it('declares a valid environment', async () => {
    const { config } = await loadMergedConfig(resolveDefaultConfigPaths(path.join(copy, 'devtool')))

    const environment = readEnvironmentOptions(config.environment)

    expect(environment?.backends).toHaveLength(7)
    expect(environment?.items).toHaveLength(18)
    expect(environment?.defaultBackend).toBe('team')
  })
})

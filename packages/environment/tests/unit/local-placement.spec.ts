import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BackendContext, EnvironmentBackend } from '../../src/backends/backend.js'
import { IgnoredKeys } from '../../src/config-merge.js'
import { Environment, type EnvironmentItem, TransferCancelledError } from '../../src/environment.js'

const ITEM_PATH = 'devtool/config.yml'
const item: EnvironmentItem = { kind: 'file', path: ITEM_PATH, backend: 'team', encryption: null, groups: { pull: null, push: null }, ignore: null }

let folder: string

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-local-placement-'))
  await fs.mkdir(path.join(folder, 'env', 'devtool'), { recursive: true })
  await fs.writeFile(path.join(folder, 'env', ITEM_PATH), 'old: 1\n')
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

/**
 * Builds an environment of the configuration file, its backend holding a new copy, placing local copies through a
 * given placement.
 * @param placeLocal - The placement of the local copies.
 * @param pulled - The item.
 * @param remote - The copy of the backend.
 * @returns The environment.
 */
function environmentPlacing (placeLocal: BackendContext['placeLocal'], pulled = item, remote = 'new: 2\n'): Environment {
  const backend: EnvironmentBackend = {
    list: async () => [{ path: pulled.path, size: remote.length, updatedAt: new Date('2026-01-01T00:00:00Z'), version: 'v2' }],
    download: async () => Readable.from([Buffer.from(remote)]),
    upload: async () => undefined,
    remove: async () => undefined,
    close: async () => undefined
  }
  const context: BackendContext = { resolve: async text => text, askSecret: async () => '', cacheDir: folder, configFolder: folder, auth: null, placeLocal }
  const options = { folder: path.join(folder, 'env'), backends: [], defaultBackend: 'team', items: [pulled], configFiles: [], autoPulls: [], sections: { by: 'folder' as const, names: new Map<string, string>() }, s3: null }
  return new Environment(new Map([['team', backend]]), options, context)
}

describe('the placement of a local copy', () => {
  it('replaces the local copy of a pulled file only inside the placement the context gives, once downloaded', async () => {
    const seen: string[] = []
    const environment = environmentPlacing(async place => {
      seen.push(await fs.readFile(path.join(folder, 'env', ITEM_PATH), 'utf-8'))
      const placed = await place()
      seen.push(await fs.readFile(path.join(folder, 'env', ITEM_PATH), 'utf-8'))
      return placed
    })

    expect(await environment.pull({ item, tables: null })).toMatchObject({ done: true })
    expect(seen).toEqual(['old: 1\n', 'new: 2\n'])
    expect(await fs.readdir(path.join(folder, 'env', 'devtool'))).toEqual(['config.yml'])
  })

  it.each([
    ['whole', undefined],
    ['key by key', []]
  ])('leaves the local copy of a %s pull cancelled while waiting for its placement, cancelled and without temporary file', async (_label, keys) => {
    const cancel = new AbortController()
    const environment = environmentPlacing(async place => {
      cancel.abort()
      return place()
    })

    await expect(environment.pull({ item, tables: null, keys, signal: cancel.signal })).rejects.toBeInstanceOf(TransferCancelledError)
    expect(await fs.readFile(path.join(folder, 'env', ITEM_PATH), 'utf-8')).toBe('old: 1\n')
    expect(await fs.readdir(path.join(folder, 'env', 'devtool'))).toEqual(['config.yml'])
  })

  it('merges a file pulled key by key with its local copy as it is once placed, keeping an ignored value written meanwhile', async () => {
    const ignoring: EnvironmentItem = { ...item, ignore: new IgnoredKeys(['token']) }
    const localPath = path.join(folder, 'env', ITEM_PATH)
    await fs.writeFile(localPath, 'old: 1\ntoken: before\n')
    const environment = environmentPlacing(async place => {
      await fs.writeFile(localPath, 'old: 1\ntoken: refreshed\n')
      return place()
    }, ignoring)

    expect(await environment.pull({ item: ignoring, tables: null })).toMatchObject({ done: true })
    expect(await fs.readFile(localPath, 'utf-8')).toBe('token: refreshed\nnew: 2\n')
  })

  it('refuses a pull key by key whose chosen key changed shape while waiting for its placement, leaving the local copy', async () => {
    const localPath = path.join(folder, 'env', ITEM_PATH)
    await fs.writeFile(localPath, 'section: 1\n')
    const environment = environmentPlacing(async place => {
      await fs.writeFile(localPath, 'section:\n  value: 1\n')
      return place()
    }, item, 'section:\n  value: 2\n')

    await expect(environment.pull({ item, tables: null, keys: [{ path: ['section'], side: 'remote' }] })).rejects.toThrow('section changed since the keys were chosen, choose them again')
    expect(await fs.readFile(localPath, 'utf-8')).toBe('section:\n  value: 1\n')
  })

  it('removes the folders the first pull of an item created when it is cancelled while waiting for its placement', async () => {
    const fresh: EnvironmentItem = { ...item, path: 'fresh/sub/config.yml' }
    const cancel = new AbortController()
    const environment = environmentPlacing(async place => {
      cancel.abort()
      return place()
    }, fresh)

    await expect(environment.pull({ item: fresh, tables: null, signal: cancel.signal })).rejects.toBeInstanceOf(TransferCancelledError)
    expect((await fs.readdir(path.join(folder, 'env'))).filter(name => !name.startsWith('.'))).toEqual(['devtool'])
  })
})

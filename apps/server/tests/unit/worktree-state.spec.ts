import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@appsys-sas/devtool-shared'
import { isPortFree, WorktreeState } from '../../src/worktree-state.js'

const RANGE = { from: 21000, to: 21003 }
const REPO = '/repo/.git'

let folder: string
let file: string

/**
 * Builds a request of a port.
 * @param worktree - The folder of the worktree.
 * @param key - `<project>:<name>`.
 * @returns The request.
 */
function request (worktree: string, key: string): { repository: string, worktree: string, key: string } {
  return { repository: REPO, worktree, key }
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-state-spec-'))
  file = path.join(folder, 'config', 'worktrees.json')
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('WorktreeState ports', () => {
  it('gives each request the first free port of the range left by the reserved and taken ones, and keeps it', async () => {
    const taken = new Set([21001])
    const state = new WorktreeState(file, true, async port => !taken.has(port))
    const ports = await state.allocate(RANGE, new Map([[REPO, new Set(['/wt/a'])]]), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set([21000]))
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21002, 'web:http': 21003 } } })
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ports, servedBy: {} })

    const again = new WorktreeState(file, true, async () => true)
    expect(await again.allocate(RANGE, new Map([[REPO, new Set(['/wt/a'])]]), [request('/wt/a', 'api:http')], new Set())).toEqual(ports)
  })

  it('leaves a request without port once the range is full', async () => {
    const state = new WorktreeState(null, true, async () => true)
    const ports = await state.allocate({ from: 21000, to: 21000 }, new Map(), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set())
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
  })

  it('forgets the ports and services of the worktrees gone from the repositories listed, and keeps those of the other repositories', async () => {
    const state = new WorktreeState(file, true, async () => true)
    await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http'), { repository: '/other/.git', worktree: '/wt/o', key: 'x:y' }], new Set())
    await state.serve('main:api:web', { repository: REPO, worktree: '/wt/a' })
    const ports = await state.allocate(RANGE, new Map([[REPO, new Set(['/wt/b'])]]), [request('/wt/b', 'api:http')], new Set())
    expect(ports).toEqual({ '/other/.git': { '/wt/o': { 'x:y': 21001 } }, [REPO]: { '/wt/b': { 'api:http': 21000 } } })
    expect(await state.servedBy()).toEqual({})
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ servedBy: {} })
  })

  it('gives no port when it only reads, and reads again what another process wrote', async () => {
    const reader = new WorktreeState(file, false, async () => true)
    expect(await reader.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())).toEqual({})
    await expect(fs.stat(file)).rejects.toThrow()

    await new WorktreeState(file, true, async () => true).allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())
    expect(await reader.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
  })

  it('starts again from an unreadable file, and keeps its state in memory when the file cannot be written', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, '{ not json')
    const state = new WorktreeState(file, true, async () => true)
    expect(await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })

    const blocked = new WorktreeState(path.join(file, 'below'), true, async () => true)
    expect(await blocked.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
    expect(await blocked.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
    expect(logger.warn).toHaveBeenCalledWith('Server', 'Worktrees', expect.stringContaining('cannot be written'))
  })

  it('gives another port to a request holding a port now reserved, or out of the range', async () => {
    const state = new WorktreeState(null, true, async () => true)
    await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set())
    const ports = await state.allocate({ from: 21001, to: 21003 }, new Map(), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set([21001]))
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21002, 'web:http': 21003 } } })
  })

  it('reads what another process sharing the file gave before giving a port', async () => {
    const first = new WorktreeState(file, true, async () => true)
    const second = new WorktreeState(file, true, async () => true)
    await second.servedBy()
    await first.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())
    const ports = await second.allocate(RANGE, new Map(), [request('/wt/b', 'api:http')], new Set())
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 }, '/wt/b': { 'api:http': 21001 } } })
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ ports })
  })

  it('gives different ports to requests made at the same time', async () => {
    const state = new WorktreeState(null, true, async () => true)
    const [first, second] = await Promise.all([
      state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set()),
      state.allocate(RANGE, new Map(), [request('/wt/b', 'api:http')], new Set())
    ])
    expect(first[REPO]['/wt/a']['api:http']).toBe(21000)
    expect(second[REPO]['/wt/b']['api:http']).toBe(21001)
  })
})

describe('WorktreeState services', () => {
  it('keeps the worktree serving a service until it is given back', async () => {
    const state = new WorktreeState(file, true)
    await state.serve('main:api:web', { repository: REPO, worktree: '/wt/a' })
    expect(await new WorktreeState(file, true).servedBy()).toEqual({ 'main:api:web': { repository: REPO, worktree: '/wt/a' } })
    await state.serve('main:api:web', null)
    expect(await state.servedBy()).toEqual({})
  })
})

describe('isPortFree', () => {
  it('tells a port taken on the loopback only, or on every interface, from a free one', async () => {
    for (const host of ['127.0.0.1', '0.0.0.0']) {
      const server = net.createServer()
      await new Promise<void>(resolve => {
        server.listen({ port: 0, host }, resolve)
      })
      const { port } = server.address() as net.AddressInfo
      expect(await isPortFree(port)).toBe(false)
      await new Promise(resolve => {
        server.close(resolve)
      })
      expect(await isPortFree(port)).toBe(true)
    }
  })
})

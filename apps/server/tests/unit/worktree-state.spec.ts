import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@appsys-sas/devtool-shared'
import { DevtoolServer } from '../../src/server.js'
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
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ports, servedBy: {}, revisions: {} })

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

  it('starts again from a file that is not JSON, writing it again', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, '{ not json')
    const state = new WorktreeState(file, true, async () => true)
    const ports = await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http')], new Set())
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
    expect(logger.warn).toHaveBeenCalledWith('Server', 'Worktrees', expect.stringContaining('is not JSON'))
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ports, servedBy: {}, revisions: {} })
  })

  it('gives another port to a request holding a port now reserved, or out of the range', async () => {
    const state = new WorktreeState(null, true, async () => true)
    await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set())
    const ports = await state.allocate({ from: 21001, to: 21003 }, new Map([[REPO, new Set(['/wt/a'])]]), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set([21001]))
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21002, 'web:http': 21003 } } })
  })

  it('keeps the ports of the repositories of another configuration, even out of the range or reserved here', async () => {
    const other = { repository: '/other/.git', worktree: '/wt/o', key: 'x:y' }
    const state = new WorktreeState(null, true, async () => true)
    await state.allocate({ from: 30000, to: 30001 }, new Map(), [other], new Set())
    const ports = await state.allocate(RANGE, new Map([[REPO, new Set(['/wt/a'])]]), [request('/wt/a', 'api:http')], new Set([30000]))
    expect(ports['/other/.git']).toEqual({ '/wt/o': { 'x:y': 30000 } })
  })

  it('fails a change the file cannot take, leaving the file and what is read from it as they were', async () => {
    const a = { repository: REPO, worktree: '/wt/a' }
    const state = new WorktreeState(file, true, async () => true)
    await state.serve('main:api:web', a)
    await fs.chmod(path.dirname(file), 0o500)
    try {
      await expect(state.serve('main:api:web', null)).rejects.toThrow('EACCES')
      expect(await state.servedBy()).toEqual({ 'main:api:web': a })
    } finally {
      await fs.chmod(path.dirname(file), 0o700)
    }
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ servedBy: { 'main:api:web': a } })
    expect(await fs.readdir(path.dirname(file))).toEqual(['worktrees.json'])
  })

  it('fails a change whose file cannot be replaced once the lock is held, a later change keeping what another process wrote', async () => {
    const first = new WorktreeState(file, true)
    const second = new WorktreeState(file, true)
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
    await expect(first.serve('main:api:web', { repository: REPO, worktree: '/wt/a' })).rejects.toThrow('cannot be written')
    expect(rename).toHaveBeenCalledTimes(1)

    await second.serve('main:api:other', { repository: REPO, worktree: '/wt/b' })
    await first.serve('main:api:third', { repository: REPO, worktree: '/wt/c' })
    expect((JSON.parse(await fs.readFile(file, 'utf8')) as { servedBy: unknown }).servedBy).toEqual({ 'main:api:other': { repository: REPO, worktree: '/wt/b' }, 'main:api:third': { repository: REPO, worktree: '/wt/c' } })
    expect(await fs.readdir(path.dirname(file))).toEqual(['worktrees.json'])
  })

  it('waits for the lock another process holds, and fails naming the lock once it is held too long', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const lock = `${file}.lock`
    await fs.writeFile(lock, '1')
    const state = new WorktreeState(file, true, async () => true, 1000)
    let done = false
    const serving = state.serve('main:api:web', null).then(() => {
      done = true
    })
    await delay(200)
    expect(done).toBe(false)
    await fs.rm(lock)
    await serving
    await expect(fs.stat(lock)).rejects.toThrow()

    await fs.writeFile(lock, '1')
    const old = new Date(Date.now() - 60_000)
    await fs.utimes(lock, old, old)
    await expect(state.serve('main:api:web', { repository: REPO, worktree: '/wt/a' })).rejects.toThrow(lock)
    expect(await fs.readFile(lock, 'utf8')).toBe('1')
    expect(await state.servedBy()).toEqual({})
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

  it('gives the worktree serving before with the revision of the change, and changes nothing once another change came after the revision given', async () => {
    const state = new WorktreeState(null, true)
    const a = { repository: REPO, worktree: '/wt/a' }
    const b = { repository: REPO, worktree: '/wt/b' }
    const first = await state.serve('main:api:web', a)
    expect(first).toEqual({ previous: null, revision: expect.any(String) as string })
    const second = await state.serve('main:api:web', null)
    expect(second?.previous).toEqual(a)
    expect(await state.serve('main:api:web', b, first!.revision)).toBeNull()
    expect(await state.servedBy()).toEqual({})
    expect(await state.serve('main:api:web', b, second!.revision)).toMatchObject({ previous: null })
    expect(await state.servedBy()).toEqual({ 'main:api:web': b })
  })
})

describe('serving the hosts of a service from a worktree', () => {
  const copy = { worktree: { name: 'feature', repository: REPO, path: '/wt/feature', base: 'main' }, directories: { app: { loadBalancer: { web: { sharedHosts: ['shop.example.dev'] } } } } }
  const other = { ...copy, worktree: { ...copy.worktree, name: 'other', path: '/wt/other' } }
  const projects = { 'main': { directories: { app: { loadBalancer: { web: {} } } } }, 'main@feature': copy, 'main@other': other }

  /**
   * Builds a server holding the configuration of a section and its copies in worktrees, whose load balancer serves
   * the worktree chosen for its service each time the configuration applies.
   * @param state - The state of the worktrees.
   * @param reconfigure - What applying the configuration does first, failing as the load balancer does.
   * @returns The server.
   */
  function serverWith (state: WorktreeState, reconfigure: () => Promise<void>): DevtoolServer {
    const server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, { config: { projects }, worktreeState: state, lb: {} })
    return Object.assign(server, {
      reconfigure: async () => {
        await reconfigure()
        const serving = (await state.servedBy())['main:app:web'] as { worktree: string } | undefined
        const servedBy = [copy, other].find(candidate => candidate.worktree.path === serving?.worktree)?.worktree.name ?? null
        Object.assign(server, { _servedConfig: { projects: { ...projects, main: { directories: { app: { loadBalancer: { web: { servedBy } } } } } } } })
      }
    })
  }

  it('puts back the worktree serving before when the load balancer cannot apply the change, and fails as it does', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the load balancer cannot listen')).mockResolvedValue(undefined)
    await expect(serverWith(state, reconfigure).serveFromWorktree('main', 'app', 'web', 'feature')).rejects.toThrow('the load balancer cannot listen')
    expect(await state.servedBy()).toEqual({})
    expect(reconfigure).toHaveBeenCalledTimes(2)
  })

  it('keeps a change made while the load balancer was failing to apply the previous one, a choice of the same worktree or a give-back included', async () => {
    const feature = { repository: REPO, worktree: '/wt/feature' }
    const cases: { before: typeof feature | null, worktree: string | null, other: typeof feature | null }[] = [
      { before: null, worktree: 'feature', other: { repository: REPO, worktree: '/wt/other' } },
      { before: null, worktree: 'feature', other: feature },
      { before: feature, worktree: null, other: null }
    ]
    for (const { before, worktree, other } of cases) {
      const state = new WorktreeState(null, true)
      if (before) {
        await state.serve('main:app:web', before)
      }
      const reconfigure = vi.fn<() => Promise<void>>().mockImplementationOnce(async () => {
        await state.serve('main:app:web', other)
        throw new Error('the load balancer cannot listen')
      }).mockResolvedValue(undefined)
      await expect(serverWith(state, reconfigure).serveFromWorktree('main', 'app', 'web', worktree)).rejects.toThrow('the load balancer cannot listen')
      expect(await state.servedBy()).toEqual(other ? { 'main:app:web': other } : {})
    }
  })

  it('tells whether the load balancer of this process applied the change, or only keeps it for a load balancer running apart', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn(async () => undefined)
    const server = serverWith(state, reconfigure)
    const internals = server as unknown as { lb: unknown }
    expect(await server.serveFromWorktree('main', 'app', 'web', 'feature')).toEqual({ applied: true, servedBy: 'feature' })
    internals.lb = null
    expect(await server.serveFromWorktree('main', 'app', 'web', null)).toEqual({ applied: false, servedBy: null })
    expect(await state.servedBy()).toEqual({})

    const notifyUser = vi.fn(async () => undefined)
    Object.assign(server, { notifyUser })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', message: 'main:app:web: kept for the load balancer running apart, which serves it once it reads it and logs its own failures' }))
  })

  it('tells who the load balancer serves once another change was applied before it read the choice', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockImplementationOnce(async () => {
      await state.serve('main:app:web', null)
    }).mockResolvedValue(undefined)
    const notifyUser = vi.fn(async () => undefined)
    const server = Object.assign(serverWith(state, reconfigure), { notifyUser })
    expect(await server.serveFromWorktree('main', 'app', 'web', 'feature')).toEqual({ applied: true, servedBy: null })

    reconfigure.mockImplementationOnce(async () => {
      await state.serve('main:app:web', { repository: REPO, worktree: '/wt/other' })
    })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', message: 'main:app:web: served by other, another change applied since' }))
  })

  it('puts back the worktree the load balancer serves, never a choice kept since that it never applied', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    expect(await server.serveFromWorktree('main', 'app', 'web', 'feature')).toEqual({ applied: true, servedBy: 'feature' })
    await state.serve('main:app:web', { repository: REPO, worktree: '/wt/other' })

    reconfigure.mockRejectedValueOnce(new Error('the load balancer cannot listen'))
    await expect(server.serveFromWorktree('main', 'app', 'web', null)).rejects.toThrow('the load balancer cannot listen')
    expect(await state.servedBy()).toEqual({ 'main:app:web': { repository: REPO, worktree: '/wt/feature' } })
  })

  it('puts back the choice kept before when the load balancer runs apart, which this process never serves', async () => {
    const state = new WorktreeState(null, true)
    await state.serve('main:app:web', { repository: REPO, worktree: '/wt/feature' })
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the configuration cannot be read')).mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    Object.assign(server, { lb: null })
    await expect(server.serveFromWorktree('main', 'app', 'web', null)).rejects.toThrow('the configuration cannot be read')
    expect(await state.servedBy()).toEqual({ 'main:app:web': { repository: REPO, worktree: '/wt/feature' } })
  })

  it('tells the interfaces why a service asked from an interface could not be served', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the load balancer cannot listen')).mockResolvedValue(undefined)
    const notifyUser = vi.fn(async () => undefined)
    const server = Object.assign(serverWith(state, reconfigure), { notifyUser })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ client: 'devtool', level: 'error', message: 'Not served: the load balancer cannot listen' }))
    expect(await state.servedBy()).toEqual({})
  })

  it('refuses a worktree whose name names another folder than the one allowed', async () => {
    const state = new WorktreeState(null, true)
    await expect(serverWith(state, vi.fn(async () => undefined)).serveFromWorktree('main', 'app', 'web', 'feature', '/wt/elsewhere')).rejects.toThrow('the worktree feature names another folder since it was allowed: ask again')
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

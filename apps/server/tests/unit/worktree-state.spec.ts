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
/** The keys of shared hosts of services of the section `main`. */
const WEB = 'main:api:web:web.example.dev'
const OTHER = 'main:api:other:other.example.dev'
const THIRD = 'main:api:third:third.example.dev'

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
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ports, servedBy: {}, revisions: {}, dependencies: [] })

    const again = new WorktreeState(file, true, async () => true)
    expect(await again.allocate(RANGE, new Map([[REPO, new Set(['/wt/a'])]]), [request('/wt/a', 'api:http')], new Set())).toEqual(ports)
  })

  it('leaves a request without port once the range is full', async () => {
    const state = new WorktreeState(null, true, async () => true)
    const ports = await state.allocate({ from: 21000, to: 21000 }, new Map(), [request('/wt/a', 'api:http'), request('/wt/a', 'web:http')], new Set())
    expect(ports).toEqual({ [REPO]: { '/wt/a': { 'api:http': 21000 } } })
  })

  it('forgets the ports and shared hosts of the worktrees gone from the repositories listed, and keeps those of the other repositories', async () => {
    const state = new WorktreeState(file, true, async () => true)
    await state.allocate(RANGE, new Map(), [request('/wt/a', 'api:http'), { repository: '/other/.git', worktree: '/wt/o', key: 'x:y' }], new Set())
    await state.serve([WEB], { repository: REPO, worktree: '/wt/a' })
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
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ports, servedBy: {}, revisions: {}, dependencies: [] })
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
    await state.serve([WEB], a)
    await fs.chmod(path.dirname(file), 0o500)
    try {
      await expect(state.serve([WEB], null)).rejects.toThrow('EACCES')
      expect(await state.servedBy()).toEqual({ [WEB]: a })
    } finally {
      await fs.chmod(path.dirname(file), 0o700)
    }
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ servedBy: { [WEB]: a } })
    expect(await fs.readdir(path.dirname(file))).toEqual(['worktrees.json'])
  })

  it('fails a change whose file cannot be replaced once the lock is held, a later change keeping what another process wrote', async () => {
    const first = new WorktreeState(file, true)
    const second = new WorktreeState(file, true)
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
    await expect(first.serve([WEB], { repository: REPO, worktree: '/wt/a' })).rejects.toThrow('cannot be written')
    expect(rename).toHaveBeenCalledTimes(1)

    await second.serve([OTHER], { repository: REPO, worktree: '/wt/b' })
    await first.serve([THIRD], { repository: REPO, worktree: '/wt/c' })
    expect((JSON.parse(await fs.readFile(file, 'utf8')) as { servedBy: unknown }).servedBy).toEqual({ [OTHER]: { repository: REPO, worktree: '/wt/b' }, [THIRD]: { repository: REPO, worktree: '/wt/c' } })
    expect(await fs.readdir(path.dirname(file))).toEqual(['worktrees.json'])
  })

  it('waits for the lock another process holds, and fails naming the lock once it is held too long', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const lock = `${file}.lock`
    await fs.writeFile(lock, '1')
    const state = new WorktreeState(file, true, async () => true, 1000)
    let done = false
    const serving = state.serve([WEB], null).then(() => {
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
    await expect(state.serve([WEB], { repository: REPO, worktree: '/wt/a' })).rejects.toThrow(lock)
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

describe('WorktreeState shared hosts', () => {
  it('keeps the worktree serving each shared host until it is given back, the others left as they are', async () => {
    const state = new WorktreeState(file, true)
    const a = { repository: REPO, worktree: '/wt/a' }
    await state.serve([WEB, OTHER], a)
    expect(await new WorktreeState(file, true).servedBy()).toEqual({ [WEB]: a, [OTHER]: a })
    await state.serve([WEB], null)
    expect(await state.servedBy()).toEqual({ [OTHER]: a })
  })

  it('gives the worktree serving each host before with the revision of the change, and puts nothing back once another change came after it', async () => {
    const state = new WorktreeState(null, true)
    const a = { repository: REPO, worktree: '/wt/a' }
    const b = { repository: REPO, worktree: '/wt/b' }
    const [first] = await state.serve([WEB], a)
    expect(first).toEqual({ key: WEB, previous: null, revision: expect.any(String) as string })
    const changes = await state.serve([WEB, OTHER], null)
    expect(changes.map(change => [change.key, change.previous])).toEqual([[WEB, a], [OTHER, null]])
    expect(await state.putBack(WEB, b, first.revision)).toBe(false)
    expect(await state.servedBy()).toEqual({})
    expect(await state.putBack(WEB, b, changes[0].revision)).toBe(true)
    expect(await state.servedBy()).toEqual({ [WEB]: b })
  })

  it('gives back the hosts a predicate names, in one change', async () => {
    const state = new WorktreeState(null, true)
    const a = { repository: REPO, worktree: '/wt/a' }
    const b = { repository: REPO, worktree: '/wt/b' }
    await state.serve([WEB, OTHER], a)
    await state.serve([THIRD], b)
    expect((await state.giveBack((key, serving) => serving.worktree === '/wt/a' && key !== OTHER)).map(change => change.key)).toEqual([WEB])
    expect(await state.servedBy()).toEqual({ [OTHER]: a, [THIRD]: b })
  })

  it('forgets a worktree serving every host of a service, as kept before hosts were served one by one', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const a = { repository: REPO, worktree: '/wt/a' }
    await fs.writeFile(file, JSON.stringify({ ports: {}, servedBy: { 'main:api:web': a, [OTHER]: a }, revisions: {} }))
    const state = new WorktreeState(file, true)
    expect(await state.servedBy()).toEqual({ [OTHER]: a })
    await state.serve([THIRD], a)
    expect((JSON.parse(await fs.readFile(file, 'utf8')) as { servedBy: unknown }).servedBy).toEqual({ [OTHER]: a, [THIRD]: a })
  })
})

describe('WorktreeState dependencies', () => {
  const a = { repository: REPO, worktree: '/wt/a' }
  const b = { repository: REPO, worktree: '/wt/b' }

  it('keeps one choice per project, place and dependency, replaced by the next one and forgotten when undefined', async () => {
    const state = new WorktreeState(file, true)
    const target = { section: 'main', project: 'web', owner: a, dependency: 'api:service:web' }
    await state.depend([{ ...target, source: null }, { ...target, owner: null, source: b }])
    await state.depend([{ ...target, source: a }, { ...target, source: b }])
    expect(await new WorktreeState(file, true).dependencies()).toEqual([{ ...target, owner: null, source: b }, { ...target, source: b }])
    await state.depend([{ ...target, owner: { ...a }, source: undefined }])
    expect(await state.dependencies()).toEqual([{ ...target, owner: null, source: b }])
  })

  it('forgets the choices made in a worktree gone or naming one, among the repositories listed', async () => {
    const state = new WorktreeState(null, true, async () => true)
    const elsewhere = { repository: '/other/.git', worktree: '/wt/o' }
    await state.depend([
      { section: 'main', project: 'web', owner: a, dependency: 'api:dir', source: null },
      { section: 'main', project: 'web', owner: null, dependency: 'api:dir', source: a },
      { section: 'main', project: 'web', owner: b, dependency: 'api:dir', source: null },
      { section: 'main', project: 'app', owner: null, dependency: 'api:dir', source: elsewhere }
    ])
    await state.allocate(RANGE, new Map([[REPO, new Set(['/wt/b'])]]), [], new Set())
    expect(await state.dependencies()).toEqual([
      { section: 'main', project: 'web', owner: b, dependency: 'api:dir', source: null },
      { section: 'main', project: 'app', owner: null, dependency: 'api:dir', source: elsewhere }
    ])
  })

  it('leaves out a choice of the file missing a field', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const kept = { section: 'main', project: 'web', owner: null, dependency: 'api:dir', source: a }
    await fs.writeFile(file, JSON.stringify({ dependencies: [kept, { ...kept, source: { repository: REPO } }, { ...kept, owner: undefined }, 'api:dir'] }))
    expect(await new WorktreeState(file, true).dependencies()).toEqual([kept])
  })
})

describe('choosing the copy a dependency of a project comes from', () => {
  const feature = { repository: REPO, worktree: '/wt/feature' }
  const listed = { key: 'api:service:web', project: 'api', kind: 'service', name: 'web', value: '', chosen: false, worktrees: ['feature'], unavailable: null }
  const worktreeOf = (name: string, folder: string): Record<string, unknown> => ({ name, repository: REPO, path: folder, base: 'main' })
  const projects = {
    'main': { worktree: null, directories: { web: { dependencies: [{ ...listed, from: null }] }, api: { dependencies: [] } } },
    'main@feature': { worktree: worktreeOf('feature', '/wt/feature'), directories: { web: { dependencies: [{ ...listed, from: 'feature' }] }, api: { dependencies: [] } } },
    'main@bare': { worktree: worktreeOf('bare', '/wt/bare'), directories: { web: { dependencies: [{ ...listed, from: null }] } } }
  }

  /**
   * Builds a server holding a section and its copies in worktrees.
   * @param state - The state of the worktrees.
   * @param reconfigure - What reading the configuration again does.
   * @returns The server.
   */
  function serverWith (state: WorktreeState, reconfigure: () => Promise<void> = async () => undefined): DevtoolServer {
    return Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, { config: { projects }, worktreeState: state, reconfigure })
  }

  it('keeps the copy chosen for the project in its place, and forgets the choice of the default', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn(async () => undefined)
    const server = serverWith(state, reconfigure)
    expect(await server.dependOn('main@feature', 'web', [{ dependency: 'api:service:web', worktree: null }])).toMatchObject([{ key: 'api:service:web' }])
    await server.dependOn('main', 'web', [{ dependency: 'api:service:web', worktree: 'feature' }])
    await server.dependOn('main@bare', 'web', [{ dependency: 'api:service:web', worktree: 'feature' }])
    expect(await state.dependencies()).toEqual([
      { section: 'main', project: 'web', owner: feature, dependency: 'api:service:web', source: null },
      { section: 'main', project: 'web', owner: null, dependency: 'api:service:web', source: feature },
      { section: 'main', project: 'web', owner: { repository: REPO, worktree: '/wt/bare' }, dependency: 'api:service:web', source: feature }
    ])
    await server.dependOn('main@feature', 'web', [{ dependency: 'api:service:web', worktree: 'feature' }])
    await server.dependOn('main', 'web', [{ dependency: 'api:service:web', worktree: null }])
    await server.dependOn('main@bare', 'web', [{ dependency: 'api:service:web', worktree: null }])
    expect(await state.dependencies()).toEqual([])
    expect(reconfigure).toHaveBeenCalledTimes(6)
  })

  it('changes several dependencies at once, each against its own default, or none when one is refused', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn(async () => undefined)
    const server = serverWith(state, reconfigure)
    const dependencies = [{ ...listed, from: 'feature' }, { ...listed, key: 'docs:dir', project: 'docs', kind: 'dir', name: null, from: null, worktrees: [] }]
    Object.assign(server, { config: { projects: { ...projects, 'main@feature': { ...projects['main@feature'], directories: { web: { dependencies }, api: { dependencies: [] } } } } } })
    const toBase = [{ dependency: 'api:service:web', worktree: null }, { dependency: 'docs:dir', worktree: null }]

    await expect(server.dependOn('main@feature', 'web', [...toBase, { dependency: 'docs:dir', worktree: 'feature' }])).rejects.toThrow('the worktree feature holds no copy of docs')
    expect(await state.dependencies()).toEqual([])
    expect(reconfigure).not.toHaveBeenCalled()

    await server.dependOn('main@feature', 'web', toBase)
    expect(await state.dependencies()).toEqual([{ section: 'main', project: 'web', owner: feature, dependency: 'api:service:web', source: null }])
    expect(reconfigure).toHaveBeenCalledTimes(1)
  })

  it('refuses a dependency the project does not list, a worktree holding no copy of its project, or naming another folder', async () => {
    const state = new WorktreeState(null, true)
    const server = serverWith(state)
    await expect(server.dependOn('main', 'web', [{ dependency: 'api:dir', worktree: null }])).rejects.toThrow('main/web takes nothing named api:dir')
    await expect(server.dependOn('main', 'api', [{ dependency: 'api:service:web', worktree: null }])).rejects.toThrow('main/api takes nothing named api:service:web')
    await expect(server.dependOn('main', 'web', [{ dependency: 'api:service:web', worktree: 'bare' }])).rejects.toThrow('the worktree bare holds no copy of api')
    await expect(server.dependOn('main', 'web', [{ dependency: 'api:service:web', worktree: 'feature', folder: '/wt/elsewhere' }])).rejects.toThrow('the worktree feature names another folder since it was allowed: ask again')
    expect(await state.dependencies()).toEqual([])
  })

  it('refuses a choice made in, or naming, a worktree being removed', async () => {
    const state = new WorktreeState(null, true)
    const server = serverWith(state)
    Object.assign(server, { _removingWorktrees: new Set(['/wt/feature']) })
    await expect(server.dependOn('main', 'web', [{ dependency: 'api:service:web', worktree: 'feature' }])).rejects.toThrow('the worktree feature is being removed')
    await expect(server.dependOn('main@feature', 'web', [{ dependency: 'api:service:web', worktree: null }])).rejects.toThrow('the worktree feature is being removed')
    expect(await state.dependencies()).toEqual([])
  })

  it('tells the interfaces why a choice asked from an interface was not made', async () => {
    const notifyUser = vi.fn(async () => undefined)
    const server = Object.assign(serverWith(new WorktreeState(null, true)), { notifyUser })
    await server.onConnectionMessage('worktreeDepend', { section: 'main', directory: 'web', sources: [{ dependency: 'api:service:web', worktree: 'bare' }] }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ client: 'devtool', level: 'error', message: 'main/web: the worktree bare holds no copy of api' }))
  })
})

describe('serving the shared hosts of a service from a worktree', () => {
  const SHOP = 'main:app:web:shop.example.dev'
  const CART = 'main:app:web:cart.example.dev'
  const DOCS = 'main:app:docs:docs.example.dev'
  const shared = ['shop.example.dev', 'Cart.example.dev']
  const copy = { worktree: { name: 'feature', repository: REPO, path: '/wt/feature', base: 'main' }, directories: { app: { loadBalancer: { web: { sharedHosts: shared }, docs: { sharedHosts: ['docs.example.dev'] } } } } }
  const other = { ...copy, worktree: { ...copy.worktree, name: 'other', path: '/wt/other' } }
  const projects = { 'main': { directories: { app: { loadBalancer: { web: { hosts: shared }, docs: { hosts: ['docs.example.dev'] } } } } }, 'main@feature': copy, 'main@other': other }
  const feature = { repository: REPO, worktree: '/wt/feature' }

  /**
   * Builds a server holding the configuration of a section and its copies in worktrees, whose load balancer serves
   * the worktree chosen for each shared host each time the configuration applies.
   * @param state - The state of the worktrees.
   * @param reconfigure - What applying the configuration does first, failing as the load balancer does.
   * @returns The server.
   */
  function serverWith (state: WorktreeState, reconfigure: () => Promise<void>): DevtoolServer {
    const server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, { config: { projects }, worktreeState: state, lb: {} })
    return Object.assign(server, {
      reconfigure: async () => {
        await reconfigure()
        const servedBy = Object.fromEntries(Object.entries(await state.servedBy())
          .filter(([key]) => key.startsWith('main:app:web:'))
          .map(([key, serving]) => [key.slice('main:app:web:'.length), [copy, other].find(candidate => candidate.worktree.path === serving.worktree)!.worktree.name]))
        Object.assign(server, { _servedConfig: { projects: { ...projects, main: { directories: { app: { loadBalancer: { web: { servedBy } } } } } } } })
      }
    })
  }

  it('serves each shared host on its own, every host the copy shares when none is named, and gives back only the hosts of the service', async () => {
    const state = new WorktreeState(null, true)
    const server = serverWith(state, vi.fn(async () => undefined))
    await state.serve([DOCS], feature)
    expect(await server.serveFromWorktree('main', 'app', 'web', ['SHOP.example.dev'], 'feature')).toEqual({ applied: true, servedBy: { 'shop.example.dev': 'feature' } })
    expect(await state.servedBy()).toEqual({ [SHOP]: feature, [DOCS]: feature })
    expect(await server.serveFromWorktree('main', 'app', 'web', null, 'feature')).toEqual({ applied: true, servedBy: { 'shop.example.dev': 'feature', 'cart.example.dev': 'feature' } })
    expect(await server.serveFromWorktree('main', 'app', 'web', ['cart.example.dev'], null)).toEqual({ applied: true, servedBy: { 'cart.example.dev': null } })
    expect(await state.servedBy()).toEqual({ [SHOP]: feature, [DOCS]: feature })
    expect(await server.serveFromWorktree('main', 'app', 'web', null, null)).toEqual({ applied: true, servedBy: { 'shop.example.dev': null } })
    expect(await state.servedBy()).toEqual({ [DOCS]: feature })
  })

  it('refuses a host the copy does not share, and giving back a host the service does not have, changing nothing', async () => {
    const state = new WorktreeState(null, true)
    const server = serverWith(state, vi.fn(async () => undefined))
    await expect(server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev', 'docs.example.dev'], 'feature')).rejects.toThrow('main:app:web has no copy in the worktree feature sharing docs.example.dev')
    await expect(server.serveFromWorktree('main', 'app', 'web', ['docs.example.dev'], null)).rejects.toThrow('main:app:web has no host docs.example.dev')
    expect(await state.servedBy()).toEqual({})
  })

  it('puts back the worktree serving each host before when the load balancer cannot apply the change, and fails as it does', async () => {
    const state = new WorktreeState(null, true)
    await state.serve([CART], { repository: REPO, worktree: '/wt/other' })
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the load balancer cannot listen')).mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    Object.assign(server, { lb: null })
    await expect(server.serveFromWorktree('main', 'app', 'web', null, 'feature')).rejects.toThrow('the load balancer cannot listen')
    expect(await state.servedBy()).toEqual({ [CART]: { repository: REPO, worktree: '/wt/other' } })
    expect(reconfigure).toHaveBeenCalledTimes(2)
  })

  it('puts back every other host, and applies the configuration again, when one host cannot be put back', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the load balancer cannot listen')).mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    Object.assign(server, { lb: null })
    const putBack = state.putBack.bind(state)
    vi.spyOn(state, 'putBack').mockImplementation(async (key, serving, after) => {
      if (key === SHOP) {
        throw new Error('the state file cannot be written')
      }
      return putBack(key, serving, after)
    })
    await expect(server.serveFromWorktree('main', 'app', 'web', null, 'feature')).rejects.toThrow('the load balancer cannot listen')
    expect(await state.servedBy()).toEqual({ [SHOP]: feature })
    expect(reconfigure).toHaveBeenCalledTimes(2)
    expect(logger.warn).toHaveBeenCalledWith('Server', 'Worktrees', `${SHOP} cannot be put back: the state file cannot be written`)
  })

  it('keeps a change made while the load balancer was failing to apply the previous one, a choice of the same worktree or a give-back included', async () => {
    const cases: { before: typeof feature | null, worktree: string | null, other: typeof feature | null }[] = [
      { before: null, worktree: 'feature', other: { repository: REPO, worktree: '/wt/other' } },
      { before: null, worktree: 'feature', other: feature },
      { before: feature, worktree: null, other: null }
    ]
    for (const { before, worktree, other } of cases) {
      const state = new WorktreeState(null, true)
      if (before) {
        await state.serve([SHOP], before)
      }
      const reconfigure = vi.fn<() => Promise<void>>().mockImplementationOnce(async () => {
        await state.serve([SHOP], other)
        throw new Error('the load balancer cannot listen')
      }).mockResolvedValue(undefined)
      await expect(serverWith(state, reconfigure).serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], worktree)).rejects.toThrow('the load balancer cannot listen')
      expect(await state.servedBy()).toEqual(other ? { [SHOP]: other } : {})
    }
  })

  it('tells whether the load balancer of this process applied the change, or only keeps it for a load balancer running apart', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn(async () => undefined)
    const server = serverWith(state, reconfigure)
    const internals = server as unknown as { lb: unknown }
    expect(await server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], 'feature')).toEqual({ applied: true, servedBy: { 'shop.example.dev': 'feature' } })
    internals.lb = null
    expect(await server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], null)).toEqual({ applied: false, servedBy: { 'shop.example.dev': null } })
    expect(await state.servedBy()).toEqual({})

    const notifyUser = vi.fn(async () => undefined)
    Object.assign(server, { notifyUser })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', hosts: ['shop.example.dev'], worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', message: 'main:app:web: kept for the load balancer running apart, which serves it once it reads it and logs its own failures' }))
  })

  it('tells who the load balancer serves each host from once another change was applied before it read the choice', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockImplementationOnce(async () => {
      await state.serve([SHOP], null)
    }).mockResolvedValue(undefined)
    const notifyUser = vi.fn(async () => undefined)
    const server = Object.assign(serverWith(state, reconfigure), { notifyUser })
    expect(await server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], 'feature')).toEqual({ applied: true, servedBy: { 'shop.example.dev': null } })

    reconfigure.mockImplementationOnce(async () => {
      await state.serve([SHOP], { repository: REPO, worktree: '/wt/other' })
    })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', hosts: ['shop.example.dev', 'cart.example.dev'], worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', message: 'main:app:web: shop.example.dev served by other, another change applied since' }))
  })

  it('puts back the worktree the load balancer serves each host from, never a choice kept since that it never applied', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    expect(await server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], 'feature')).toEqual({ applied: true, servedBy: { 'shop.example.dev': 'feature' } })
    await state.serve([SHOP, CART], { repository: REPO, worktree: '/wt/other' })

    reconfigure.mockRejectedValueOnce(new Error('the load balancer cannot listen'))
    await expect(server.serveFromWorktree('main', 'app', 'web', null, null)).rejects.toThrow('the load balancer cannot listen')
    expect(await state.servedBy()).toEqual({ [SHOP]: feature })
  })

  it('puts back the choice kept before when the load balancer runs apart, which this process never serves', async () => {
    const state = new WorktreeState(null, true)
    await state.serve([SHOP], feature)
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the configuration cannot be read')).mockResolvedValue(undefined)
    const server = serverWith(state, reconfigure)
    Object.assign(server, { lb: null })
    await expect(server.serveFromWorktree('main', 'app', 'web', ['shop.example.dev'], null)).rejects.toThrow('the configuration cannot be read')
    expect(await state.servedBy()).toEqual({ [SHOP]: feature })
  })

  it('tells the interfaces why a service asked from an interface could not be served', async () => {
    const state = new WorktreeState(null, true)
    const reconfigure = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the load balancer cannot listen')).mockResolvedValue(undefined)
    const notifyUser = vi.fn(async () => undefined)
    const server = Object.assign(serverWith(state, reconfigure), { notifyUser })
    await server.onConnectionMessage('worktreeServe', { section: 'main', directory: 'app', service: 'web', hosts: ['shop.example.dev'], worktree: 'feature' }, {} as never)
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ client: 'devtool', level: 'error', message: 'Not served: the load balancer cannot listen' }))
    expect(await state.servedBy()).toEqual({})
  })

  it('refuses a worktree whose name names another folder than the one allowed', async () => {
    const state = new WorktreeState(null, true)
    await expect(serverWith(state, vi.fn(async () => undefined)).serveFromWorktree('main', 'app', 'web', null, 'feature', '/wt/elsewhere')).rejects.toThrow('the worktree feature names another folder since it was allowed: ask again')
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

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { DevtoolServer } from '../../src/server.js'
import { WorktreeState } from '../../src/worktree-state.js'

/** A terminal, as much of it as the removal of a worktree uses. */
interface FakeStream {
  name: string
  projectSlug: string | null
  cwd: string
  launchedIn: string | null
  running: boolean
  update: Mock<(update: { action: string }) => Promise<void>>
}

/** The keys of shared hosts of the services of `app`. */
const WEB = 'main:app:web:shop.example.dev'
const API = 'main:app:api:api.example.dev'

let folder: string
let repository: string
let feature: string

/**
 * Runs git in a folder, without the configuration of the machine.
 * @param cwd - The folder.
 * @param args - The arguments of git.
 * @returns What git wrote.
 */
function git (cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
}

/**
 * Builds a running terminal of a section, its command no longer running once stopped.
 * @param name - Its name.
 * @param projectSlug - The section it belongs to.
 * @param cwd - Its folder.
 * @returns The terminal.
 */
function streamOf (name: string, projectSlug: string, cwd: string): FakeStream {
  const stream: FakeStream = {
    name,
    projectSlug,
    cwd,
    launchedIn: null,
    running: true,
    update: vi.fn<(update: { action: string }) => Promise<void>>(async ({ action }) => {
      if (action === 'stop') {
        stream.running = false
      }
    })
  }
  return stream
}

/**
 * Builds a server holding the section `main` and its copy in the worktree `feature`.
 * @param streams - Its terminals.
 * @returns The server.
 */
function serverWith (streams: FakeStream[]): DevtoolServer {
  const worktree = { name: 'feature', branch: 'feat/login', path: feature, repository: path.join(repository, '.git'), base: 'main', source: repository, copy: ['.env'] }
  const projects: Record<string, unknown> = {
    'main': { worktree: null, directories: { app: { loadBalancer: { web: {} } } } },
    'main@feature': { worktree, directories: { app: { loadBalancer: { web: { sharedHosts: ['shop.example.dev'] } } } } }
  }
  return Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
    config: { projects },
    commandStreams: streams,
    worktreeState: new WorktreeState(null, true),
    fileSpaces: { get: (id: string) => (id === 'feature-files' ? { root: path.join(feature, 'shop') } : null), configSnapshot: async () => [] },
    _fileChanges: Promise.resolve(),
    reconfigure: vi.fn(async () => undefined),
    loadConfig: vi.fn(async () => {
      if (!existsSync(feature)) {
        delete projects['main@feature']
      }
    }),
    applyConfig: vi.fn(async () => undefined)
  })
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-removal-spec-')))
  repository = path.join(folder, 'repo')
  feature = path.join(folder, 'feature')
  await fs.mkdir(repository)
  git(repository, 'init', '-q', '-b', 'main')
  await fs.writeFile(path.join(repository, '.gitignore'), '.env\n')
  await fs.writeFile(path.join(repository, 'a.txt'), 'a\n')
  git(repository, 'add', '.')
  git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init')
  git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/login')
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('removing a worktree', () => {
  it('tells the changes it holds, the files git ignores in it and the commands running in its copies', async () => {
    await fs.writeFile(path.join(feature, 'a.txt'), 'changed\n')
    await fs.writeFile(path.join(feature, 'notes.txt'), 'mine\n')
    await fs.writeFile(path.join(feature, '.env'), 'SECRET=1\n')
    const stopped = { ...streamOf('Build', 'main@feature', feature), running: false }
    const server = serverWith([
      streamOf('Shop', 'main@feature', feature),
      stopped,
      streamOf('Shell', 'global', path.join(feature, 'apps')),
      streamOf('Cache', 'global', path.join(feature, '..cache')),
      streamOf('Base', 'main', repository),
      streamOf('Sibling', 'global', `${feature}-other`)
    ])

    expect(await server.worktreeRemoval('main@feature')).toEqual({
      section: 'main@feature',
      path: feature,
      branch: 'feat/login',
      changes: [{ status: ' M', path: 'a.txt' }, { status: '??', path: 'notes.txt' }],
      ignored: 1,
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      running: ['Shop', 'Shell', 'Cache'],
      removable: true,
      removed: false,
      error: null
    })
    expect(await server.worktreeRemoval('main')).toMatchObject({ removable: false, error: 'main is not the copy of a section in a worktree' })
  })

  it('stops and closes the terminals in it, then removes it with its changes, keeping its branch, once it still holds what was shown', async () => {
    await fs.writeFile(path.join(feature, 'notes.txt'), 'mine\n')
    const shop = streamOf('Shop', 'main@feature', feature)
    const shell = streamOf('Shell', 'global', path.join(feature, 'apps'))
    const base = streamOf('Base', 'main', repository)
    const server = serverWith([shop, shell, base])
    const shown = await server.worktreeRemoval('main@feature')

    expect(await server.removeWorktree('main@feature', { ...shown, path: path.join(folder, 'elsewhere') })).toMatchObject({ removed: false, error: 'main@feature names another folder since its removal was asked: check what is lost again' })
    expect(await server.removeWorktree('main@feature', { ...shown, running: ['Shop'] })).toMatchObject({ removed: false, error: 'The worktree changed since what it holds was shown: check what is lost again' })
    await fs.writeFile(path.join(feature, 'notes.txt'), 'mine, saved since\n')
    expect(await server.removeWorktree('main@feature', shown)).toMatchObject({
      removed: false,
      removable: true,
      changes: [{ status: '??', path: 'notes.txt' }],
      error: 'The worktree changed since what it holds was shown: check what is lost again'
    })
    expect(shop.update).not.toHaveBeenCalled()
    await expect(fs.stat(feature)).resolves.toBeDefined()

    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: null })
    expect(shop.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
    expect(shell.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
    expect(base.update).not.toHaveBeenCalled()
    await expect(fs.stat(feature)).rejects.toThrow()
    expect(git(repository, 'branch', '--list', 'feat/login').trim()).toBe('feat/login')
  })

  it('keeps the worktree when a command writes in it as it stops, or cannot be stopped, telling what it now holds', async () => {
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await fs.writeFile(path.join(feature, 'recovery.json'), '{}\n')
        shop.running = false
      }
    })
    const server = serverWith([shop])
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({
      removed: false,
      removable: true,
      changes: [{ status: '??', path: 'recovery.json' }],
      error: 'The worktree changed while its commands stopped: check what is lost again'
    })
    await expect(fs.stat(feature)).resolves.toBeDefined()

    const stuck = streamOf('Stuck', 'main@feature', feature)
    stuck.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'close') {
        throw new Error('Process starting')
      }
    })
    const blocked = serverWith([stuck])
    expect(await blocked.removeWorktree('main@feature', await blocked.worktreeRemoval('main@feature'))).toMatchObject({ removed: false, error: 'Not removed, these commands could not be stopped: Stuck: Process starting' })
    await expect(fs.stat(feature)).resolves.toBeDefined()
  })

  it('stops a terminal once when two removals stop it at once, the second waiting for the first', async () => {
    let finish!: () => void
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await new Promise<void>(resolve => {
          finish = resolve
        })
      }
    })
    const close = (server: DevtoolServer): Promise<string[]> => (server as unknown as { closeStreams: (streams: FakeStream[]) => Promise<string[]> }).closeStreams([shop])
    const server = serverWith([shop])
    const first = close(server)
    let secondDone = false
    const second = close(server).then(() => {
      secondDone = true
    })
    await vi.waitFor(() => expect(shop.update).toHaveBeenCalledTimes(1))
    expect(secondDone).toBe(false)
    finish()
    await Promise.all([first, second])
    expect(shop.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
  })

  it('lets no command start in the worktree while it is removed, nor a second removal run, until the removal ends', async () => {
    let finish!: () => void
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await new Promise<void>(resolve => {
          finish = resolve
        })
        shop.running = false
      }
    })
    const server = serverWith([shop])
    expect(server.startRefusal(path.join(feature, 'apps'))).toBeNull()
    const shown = await server.worktreeRemoval('main@feature')
    const removal = server.removeWorktree('main@feature', shown)
    await vi.waitFor(() => expect(shop.update).toHaveBeenCalledTimes(1))

    expect(server.startRefusal(path.join(feature, 'apps'))).toBe(`Not started: the worktree ${feature} is being removed`)
    expect(server.startRefusal(feature)).not.toBeNull()
    expect(server.startRefusal(path.join(feature, '..cache'))).not.toBeNull()
    expect(server.startRefusal(repository)).toBeNull()
    expect(server.startRefusal(`${feature}-other`)).toBeNull()
    expect(await server.removeWorktree('main@feature', shown)).toMatchObject({ removed: false, error: 'The worktree is already being removed' })
    finish()
    expect(await removal).toMatchObject({ removed: true, error: null })
    expect(server.startRefusal(path.join(feature, 'apps'))).toBeNull()
  })

  it('sees the terminals and the starts of the worktree through a link leading to it', async () => {
    const alias = path.join(folder, 'alias')
    await fs.symlink(feature, alias)
    let finish!: () => void
    const linked = streamOf('Linked', 'global', alias)
    linked.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await new Promise<void>(resolve => {
          finish = resolve
        })
        linked.running = false
      }
    })
    const server = serverWith([linked])
    const shown = await server.worktreeRemoval('main@feature')
    expect(shown.running).toEqual(['Linked'])

    const removal = server.removeWorktree('main@feature', shown)
    await vi.waitFor(() => expect(linked.update).toHaveBeenCalledTimes(1))
    expect(server.startRefusal(alias)).toBe(`Not started: the worktree ${feature} is being removed`)
    finish()
    expect(await removal).toMatchObject({ removed: true, error: null })
  })

  it('sees a terminal started in the worktree through a link pointing elsewhere since', async () => {
    const moved = { ...streamOf('Moved', 'global', path.join(folder, 'elsewhere')), launchedIn: path.join(feature, 'apps') }
    const server = serverWith([moved])
    expect((await server.worktreeRemoval('main@feature')).running).toEqual(['Moved'])
  })

  it('keeps the worktree when its section names another one once its commands stopped', async () => {
    const other = path.join(folder, 'other')
    git(repository, 'worktree', 'add', '-q', other, '-b', 'feat/other')
    const shop = streamOf('Shop', 'main@feature', feature)
    const server = serverWith([shop])
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await fs.writeFile(path.join(feature, 'recovery.json'), '{}\n')
        shop.running = false
        const projects = (server as unknown as { config: { projects: Record<string, { worktree: Record<string, unknown> }> } }).config.projects
        projects['main@feature'] = { worktree: { ...projects['main@feature'].worktree, name: 'other', branch: 'feat/other', path: other } }
      }
    })
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({
      removed: false,
      path: other,
      error: 'main@feature names another folder since its removal was asked: check what is lost again'
    })
    await expect(fs.stat(path.join(feature, 'recovery.json'))).resolves.toBeDefined()
    await expect(fs.stat(other)).resolves.toBeDefined()
  })

  it('keeps the worktree when a command runs in it once the others stopped', async () => {
    const shop = streamOf('Shop', 'main@feature', feature)
    const streams = [shop]
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        shop.running = false
        streams.push(streamOf('Late', 'global', feature))
      }
    })
    const server = serverWith(streams)
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({
      removed: false,
      running: ['Late'],
      error: 'The worktree changed while its commands stopped: check what is lost again'
    })
    await expect(fs.stat(feature)).resolves.toBeDefined()
    expect(server.startRefusal(feature)).toBeNull()
  })

  it('gives up a terminal that never stops, keeping the worktree and letting commands start in it again', async () => {
    const stuck = streamOf('Stuck', 'main@feature', feature)
    stuck.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await new Promise<void>(() => {
          stuck.running = true
        })
      }
    })
    const server = serverWith([stuck])
    const shown = await server.worktreeRemoval('main@feature')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const removal = server.removeWorktree('main@feature', shown)
      await vi.waitFor(() => expect(stuck.update).toHaveBeenCalledTimes(1))
      expect(server.startRefusal(feature)).not.toBeNull()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await removal).toMatchObject({ removed: false, error: 'Not removed, these commands could not be stopped: Stuck: still running 30 s after it was asked to stop' })

      const again = (server as unknown as { closeStreams: (streams: FakeStream[]) => Promise<string[]> }).closeStreams([stuck])
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await again).toEqual(['Stuck: still running 30 s after it was asked to stop'])
      expect(stuck.update).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
    expect(server.startRefusal(feature)).toBeNull()
    await expect(fs.stat(feature)).resolves.toBeDefined()
  })

  it('tells a removal whose configuration cannot be read or applied afterwards', async () => {
    const server = serverWith([])
    Object.assign(server, { applyConfig: vi.fn(async () => Promise.reject(new Error('the load balancer cannot listen'))) })
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: 'Removed, but the configuration could not be applied: the load balancer cannot listen' })

    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/again')
    const unread = serverWith([])
    Object.assign(unread, { loadConfig: vi.fn(async () => Promise.reject(new Error('config.yml cannot be read'))) })
    expect(await unread.removeWorktree('main@feature', await unread.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: 'Removed, but the configuration could not be read: config.yml cannot be read' })
  })

  it('gives the shared hosts of the worktree back before removing it, keeping it while the load balancer cannot', async () => {
    const server = serverWith([])
    const state = (server as unknown as { worktreeState: WorktreeState }).worktreeState
    await state.serve([WEB], { repository: path.join(repository, '.git'), worktree: feature })
    vi.mocked(server.reconfigure).mockRejectedValueOnce(new Error('the load balancer cannot listen'))
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({
      removed: false,
      error: 'Not removed, the load balancer cannot stop serving its shared hosts: the load balancer cannot listen'
    })
    expect(await state.servedBy()).toEqual({ [WEB]: { repository: path.join(repository, '.git'), worktree: feature } })
    await expect(fs.stat(feature)).resolves.toBeDefined()

    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: null })
    expect(await state.servedBy()).toEqual({})
  })

  it('serves again every host it can, and tells those it cannot, when the worktree is kept after its hosts were given back', async () => {
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await fs.writeFile(path.join(feature, 'recovery.json'), '{}\n')
        shop.running = false
      }
    })
    const server = serverWith([shop])
    const state = (server as unknown as { worktreeState: WorktreeState }).worktreeState
    const serving = { repository: path.join(repository, '.git'), worktree: feature }
    await state.serve([WEB, API], serving)
    const putBack = state.putBack.bind(state)
    vi.spyOn(state, 'putBack').mockImplementation(async (key, chosen, after) => {
      if (key === WEB) {
        throw new Error('the state file cannot be written')
      }
      return putBack(key, chosen, after)
    })
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({
      removed: false,
      error: `The worktree changed while its commands stopped: check what is lost again; its shared hosts are not served from it again: ${WEB}: the state file cannot be written`
    })
    expect(await state.servedBy()).toEqual({ [API]: serving })
    expect(server.reconfigure).toHaveBeenCalledTimes(2)
  })

  it('copies no local file to the worktree and serves nothing from it while it is removed', async () => {
    await fs.writeFile(path.join(repository, '.env'), 'SECRET=1\n')
    let finish!: () => void
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await new Promise<void>(resolve => {
          finish = resolve
        })
        shop.running = false
      }
    })
    const server = serverWith([shop])
    const listed = await server.worktreeFiles('main@feature', null)
    expect(listed.missing).toEqual(['.env'])
    const removal = server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))
    await vi.waitFor(() => expect(shop.update).toHaveBeenCalledTimes(1))

    expect(await server.worktreeFiles('main@feature', { files: listed.missing, source: listed.source, worktree: listed.worktree })).toMatchObject({ copied: [], error: `the worktree ${feature} is being removed: nothing is copied` })
    await expect(server.serveFromWorktree('main', 'app', 'web', null, 'feature')).rejects.toThrow('the worktree feature is being removed')
    finish()
    expect(await removal).toMatchObject({ removed: true, error: null })
    expect(await server.worktreeFiles('main@feature', { files: listed.missing, source: listed.source, worktree: listed.worktree })).toMatchObject({ copied: [], error: 'main@feature is not the copy of a section in a worktree' })
    await expect(fs.stat(feature)).rejects.toThrow()
  })

  it('writes nothing in a removed worktree while the configuration read last still names it', async () => {
    const server = serverWith([])
    Object.assign(server, { loadConfig: vi.fn(async () => Promise.reject(new Error('config.yml cannot be read'))) })
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: 'Removed, but the configuration could not be read: config.yml cannot be read' })
    expect(await server.changeFiles('feature-files', async () => fs.mkdir(path.join(feature, 'shop'), { recursive: true }))).toBe(`the worktree ${feature} is gone: nothing is written in it`)
    await expect(fs.stat(feature)).rejects.toThrow()
    expect(server.startRefusal(feature)).toBeNull()

    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/again')
    Object.assign(server, { reloadWhenConfigChanged: async () => false, sendFileTree: async () => undefined })
    expect(await server.changeFiles('feature-files', async () => fs.mkdir(path.join(feature, 'shop'), { recursive: true }))).toBeNull()
    await expect(fs.stat(path.join(feature, 'shop'))).resolves.toBeDefined()
  })

  it('serves the shared hosts from the worktree again when it is kept after they were given back', async () => {
    const shop = streamOf('Shop', 'main@feature', feature)
    shop.update.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'stop') {
        await fs.writeFile(path.join(feature, 'recovery.json'), '{}\n')
        shop.running = false
      }
    })
    const server = serverWith([shop])
    const state = (server as unknown as { worktreeState: WorktreeState }).worktreeState
    const serving = { repository: path.join(repository, '.git'), worktree: feature }
    await state.serve([WEB], serving)
    expect(await server.removeWorktree('main@feature', await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: false, error: 'The worktree changed while its commands stopped: check what is lost again' })
    expect(await state.servedBy()).toEqual({ [WEB]: serving })
    expect(server.reconfigure).toHaveBeenCalledTimes(2)
  })

  it('reads the configuration again, the worktree removed, before any change of files that follows', async () => {
    const queue = (server: DevtoolServer, change: () => Promise<unknown>): Promise<unknown> => (server as unknown as { serializeFileChange: (step: () => Promise<unknown>) => Promise<unknown> }).serializeFileChange(change)
    const order: string[] = []
    const after = serverWith([])
    let followed: Promise<unknown> = Promise.resolve()
    Object.assign(after, {
      loadConfig: vi.fn(async () => {
        order.push(`read, worktree ${await fs.stat(feature).then(() => 'kept', () => 'gone')}`)
        followed = queue(after, async () => order.push('write'))
      })
    })
    expect(await after.removeWorktree('main@feature', await after.worktreeRemoval('main@feature'))).toMatchObject({ removed: true })
    await followed
    expect(order).toEqual(['read, worktree gone', 'write'])
  })

  it('refuses a locked worktree before stopping anything', async () => {
    git(repository, 'worktree', 'lock', feature, '--reason', 'kept')
    const shop = streamOf('Shop', 'main@feature', feature)
    const server = serverWith([shop])

    expect(await server.worktreeRemoval('main@feature')).toMatchObject({ removable: false, error: `${feature} is locked: unlock it with git worktree unlock, then ask again` })
    expect(await server.removeWorktree('main@feature', { path: feature, fingerprint: '', running: ['Shop'] })).toMatchObject({ removed: false, removable: false })
    expect(shop.update).not.toHaveBeenCalled()
    await expect(fs.stat(feature)).resolves.toBeDefined()
  })

  it('stops and closes the terminals of a worktree gone from the configuration and the disk, never those of a copy whose folder is still there', async () => {
    const gone = streamOf('Gone', 'main@gone', path.join(folder, 'gone', 'shop'))
    const kept = streamOf('Kept', 'main@kept', repository)
    const copy = streamOf('Shop', 'main@feature', feature)
    const server = serverWith([gone, kept, copy])

    await (server as unknown as { closeStreamsOfGoneWorktrees: () => Promise<void> }).closeStreamsOfGoneWorktrees()
    expect(gone.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
    expect(kept.update).not.toHaveBeenCalled()
    expect(copy.update).not.toHaveBeenCalled()
  })
})

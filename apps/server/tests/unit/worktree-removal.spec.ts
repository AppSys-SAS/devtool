import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolServer } from '../../src/server.js'

/** A terminal, as much of it as the removal of a worktree uses. */
interface FakeStream {
  name: string
  projectSlug: string | null
  cwd: string
  running: boolean
  update: ReturnType<typeof vi.fn>
}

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
 * Builds a terminal of a section.
 * @param name - Its name.
 * @param projectSlug - The section it belongs to.
 * @param cwd - Its folder.
 * @returns The terminal.
 */
function streamOf (name: string, projectSlug: string, cwd: string): FakeStream {
  return { name, projectSlug, cwd, running: true, update: vi.fn(async () => undefined) }
}

/**
 * Builds a server holding the section `main` and its copy in the worktree `feature`.
 * @param streams - Its terminals.
 * @returns The server.
 */
function serverWith (streams: FakeStream[]): DevtoolServer {
  const worktree = { name: 'feature', branch: 'feat/login', path: feature, repository: path.join(repository, '.git'), base: 'main', source: repository, copy: [] }
  return Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
    config: { projects: { 'main': { worktree: null }, 'main@feature': { worktree } } },
    commandStreams: streams,
    reconfigure: vi.fn(async () => undefined)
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
    const server = serverWith([streamOf('Shop', 'main@feature', feature), stopped, streamOf('Shell', 'global', path.join(feature, 'apps')), streamOf('Base', 'main', repository)])

    expect(await server.worktreeRemoval('main@feature')).toEqual({
      section: 'main@feature',
      path: feature,
      branch: 'feat/login',
      changes: [{ status: ' M', path: 'a.txt' }, { status: '??', path: 'notes.txt' }],
      ignored: 1,
      running: ['Shop', 'Shell'],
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

    expect(await server.removeWorktree('main@feature', path.join(folder, 'elsewhere'), shown)).toMatchObject({ removed: false, error: 'main@feature names another folder since its removal was asked: check what is lost again' })
    await fs.writeFile(path.join(feature, 'later.txt'), 'saved since\n')
    expect(await server.removeWorktree('main@feature', feature, shown)).toMatchObject({
      removed: false,
      removable: true,
      changes: [{ status: '??', path: 'later.txt' }, { status: '??', path: 'notes.txt' }],
      error: 'The worktree changed since what it holds was shown: check what is lost again'
    })
    expect(shop.update).not.toHaveBeenCalled()
    await expect(fs.stat(feature)).resolves.toBeDefined()

    expect(await server.removeWorktree('main@feature', feature, await server.worktreeRemoval('main@feature'))).toMatchObject({ removed: true, error: null })
    expect(shop.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
    expect(shell.update.mock.calls).toEqual([[{ action: 'stop' }], [{ action: 'close' }]])
    expect(base.update).not.toHaveBeenCalled()
    await expect(fs.stat(feature)).rejects.toThrow()
    expect(git(repository, 'branch', '--list', 'feat/login').trim()).toBe('feat/login')
  })

  it('refuses a locked worktree before stopping anything', async () => {
    git(repository, 'worktree', 'lock', feature, '--reason', 'kept')
    const shop = streamOf('Shop', 'main@feature', feature)
    const server = serverWith([shop])

    expect(await server.worktreeRemoval('main@feature')).toMatchObject({ removable: false, error: `${feature} is locked: unlock it with git worktree unlock, then ask again` })
    expect(await server.removeWorktree('main@feature', feature, { changes: [], ignored: 0 })).toMatchObject({ removed: false, removable: false })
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

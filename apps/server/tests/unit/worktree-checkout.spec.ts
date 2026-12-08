import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { logger } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolServer } from '../../src/server.js'
import type { ConfigProvider } from '../../src/types.js'
import { WorktreeState } from '../../src/worktree-state.js'

/** What a test reads of the server: its configuration and how it watches the worktrees. */
interface WatchedServer {
  config: DevtoolServer['config']
  reconfigure: () => Promise<void>
  watchWorktrees: (repositories: string[], checkouts: string[]) => void
  _scriptChangeTimer: ReturnType<typeof setTimeout> | null
}

let folder: string
let repository: string
let worktree: string
let server: WatchedServer

/**
 * Runs git in a folder, without the configuration of the machine.
 * @param cwd - The folder.
 * @param args - The arguments of git.
 */
function git (cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  execFileSync('git', args, { cwd, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' })
}

/**
 * Builds a server reading, as it starts, the section `main` of the repository, holding `api` and `web` and offering
 * its worktrees, with everything the configuration is handed to left out.
 * @param afterRead - Runs once the configuration is read, before what it is handed to.
 * @returns The server.
 */
function serverReading (afterRead: () => void = () => undefined): WatchedServer {
  const raw = { projects: { main: { name: 'Main', path: repository, worktrees: true, directories: { api: { name: 'API', path: 'api' }, web: { name: 'Web', path: 'web' } } } } }
  const provider: ConfigProvider = async () => ({ raw, loadedPaths: [], files: { paths: [], included: {} }, origin: { sources: {}, localPath: null, sharedPath: null } })
  return Object.assign(Object.create(DevtoolServer.prototype) as WatchedServer, {
    configProvider: provider,
    worktreeState: new WorktreeState(null, true, async () => true),
    _fileChanges: Promise.resolve(),
    _scriptWatchers: [],
    _worktreeWatchers: [],
    _scriptChangeTimer: null,
    fileSpaces: { configSnapshot: async () => [], configure: afterRead },
    authSession: { configure: () => undefined },
    environment: { configure: () => undefined },
    certificates: { configure: async () => undefined },
    forgeItems: { configure: () => undefined },
    mcp: { configure: async () => undefined },
    applyConfig: vi.fn(async () => undefined)
  })
}

/**
 * Gives the projects the copy of the section `main` holds in the worktree.
 * @returns Their slugs, none while the worktree has no copy.
 */
function projectsInWorktree (): string[] {
  return Object.keys(server.config.projects['main@wt-check']?.directories ?? {})
}

beforeEach(async () => {
  vi.spyOn(logger, 'info').mockImplementation(() => undefined)
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-checkout-spec-')))
  repository = path.join(folder, 'repo')
  worktree = path.join(repository, '.worktrees', 'wt-check')
  await fs.mkdir(path.join(repository, 'api'), { recursive: true })
  await fs.mkdir(path.join(repository, 'web'))
  await fs.writeFile(path.join(repository, 'api', 'a.txt'), 'a\n')
  await fs.writeFile(path.join(repository, 'web', 'w.txt'), 'w\n')
  git(repository, 'init', '-q', '-b', 'main')
  git(repository, 'add', '.')
  git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init')
  git(repository, 'worktree', 'add', '-q', '--no-checkout', '--detach', worktree, 'HEAD')
  await fs.mkdir(path.join(worktree, 'api'))
})

afterEach(async () => {
  server.watchWorktrees([], [])
  if (server._scriptChangeTimer) {
    clearTimeout(server._scriptChangeTimer)
  }
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('a worktree read while git checks out its files', () => {
  it('gets every project once git has checked them out, without a reload asked for', async () => {
    server = serverReading()
    await server.reconfigure()
    expect(projectsInWorktree()).toEqual(['api'])

    git(worktree, 'reset', '-q', '--hard')
    await expect.poll(projectsInWorktree, { timeout: 10_000 }).toEqual(['api', 'web'])
  }, 15_000)

  it('gets every project when git ends the checkout between the read of the configuration and the watch of the worktree', async () => {
    let checkedOut = false
    server = serverReading(() => {
      if (!checkedOut) {
        checkedOut = true
        git(worktree, 'reset', '-q', '--hard')
      }
    })
    await server.reconfigure()
    expect(projectsInWorktree()).toEqual(['api'])

    await expect.poll(projectsInWorktree, { timeout: 10_000 }).toEqual(['api', 'web'])
  }, 15_000)
})

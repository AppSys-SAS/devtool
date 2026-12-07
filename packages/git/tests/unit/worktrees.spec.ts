import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listGitWorktrees, parseWorktreeList, readGitFolder, worktreeNames } from '../../src/worktrees.js'

let folder: string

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
 * Creates a repository holding one commit on `main`.
 * @returns Its folder, its links resolved.
 */
async function createRepository (): Promise<string> {
  const repository = path.join(folder, 'repo')
  await fs.mkdir(path.join(repository, 'apps', 'api'), { recursive: true })
  git(repository, 'init', '-q', '-b', 'main')
  git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init')
  return repository
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'worktrees-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('parseWorktreeList', () => {
  it('reads the worktrees of git worktree list --porcelain -z, their branch, bare and prunable state', () => {
    const output = [
      'worktree /work/repo\0HEAD 1\0branch refs/heads/main\0\0',
      'worktree /work/feature x\0HEAD 1\0branch refs/heads/feat/x\0\0',
      'worktree /work/detached\0HEAD 1\0detached\0\0',
      'worktree /work/gone\0HEAD 1\0branch refs/heads/gone\0prunable gitdir file points to non-existent location\0\0',
      'worktree /work/bare.git\0bare\0\0'
    ].join('')
    expect(parseWorktreeList(output)).toEqual([
      { path: '/work/repo', branch: 'main', bare: false, prunable: false },
      { path: '/work/feature x', branch: 'feat/x', bare: false, prunable: false },
      { path: '/work/detached', branch: '', bare: false, prunable: false },
      { path: '/work/gone', branch: 'gone', bare: false, prunable: true },
      { path: '/work/bare.git', branch: '', bare: true, prunable: false }
    ])
  })

  it('reads nothing from an empty output', () => {
    expect(parseWorktreeList('')).toEqual([])
  })
})

describe('worktreeNames', () => {
  it('names each folder after its name, as a host label', () => {
    expect([...worktreeNames(['/a/Feature Login', '/a/Été_2026', '/a/---', '/a/fix-1']).values()]).toEqual(['feature-login', 'ete-2026', 'worktree', 'fix-1'])
  })

  it('tells apart folders whose names end up the same with a suffix drawn from their path, stable from one call to the next', () => {
    const names = worktreeNames(['/a/api', '/b/API', '/c/web'])
    expect(names.get('/c/web')).toBe('web')
    expect(names.get('/a/api')).toMatch(/^api-[0-9a-f]{6}$/)
    expect(names.get('/b/API')).toMatch(/^api-[0-9a-f]{6}$/)
    expect(names.get('/a/api')).not.toBe(names.get('/b/API'))
    expect(worktreeNames(['/a/api', '/b/API']).get('/a/api')).toBe(names.get('/a/api'))
  })

  it('never gives one name twice, even when a suffixed name is the name of another folder', () => {
    const colliding = worktreeNames(['/a/api', '/b/API']).get('/a/api')!
    const names = worktreeNames(['/a/api', '/b/API', `/c/${colliding}`])
    expect(new Set(names.values()).size).toBe(3)
    expect(names.get(`/c/${colliding}`)).toBe(colliding)
    expect(names.get('/a/api')).not.toBe(colliding)
  })

  it('never gives one name twice, even once every suffix drawn from a path is the name of another folder', () => {
    const hash = createHash('sha1').update('/a/api').digest('hex')
    const folders = ['/a/api', '/b/API', ...Array.from({ length: 18 }, (_, index) => `/c/api-${hash.slice(0, 6 + 2 * index)}`)]
    const names = [...worktreeNames(folders).values()]
    expect(new Set(names).size).toBe(folders.length)
    expect(names.every(name => name.length <= 63)).toBe(true)
  })

  it('keeps names within 63 characters, suffix included', () => {
    const long = 'x'.repeat(80)
    const names = [...worktreeNames([`/a/${long}`, `/b/${long}`]).values()]
    expect(names.every(name => name.length <= 63)).toBe(true)
    expect(worktreeNames([`/a/${long}`]).get(`/a/${long}`)).toBe('x'.repeat(63))
  })
})

describe('git folders and worktrees', () => {
  it('tells the working tree, repository and branch of a folder, from the repository and from a worktree', async () => {
    const repository = await createRepository()
    const feature = path.join(folder, 'feature')
    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/login')

    expect(await readGitFolder(path.join(repository, 'apps', 'api'))).toEqual({ toplevel: repository, commonDir: path.join(repository, '.git'), branch: 'main' })
    expect(await readGitFolder(feature)).toEqual({ toplevel: feature, commonDir: path.join(repository, '.git'), branch: 'feat/login' })
  })

  it('gives the branch name as the worktree list does, even when a tag has the same name', async () => {
    const repository = await createRepository()
    git(repository, 'tag', 'main')
    expect((await readGitFolder(repository))?.branch).toBe('main')
  })

  it('gives an empty branch on a detached HEAD, and nothing outside git or for a missing folder', async () => {
    const repository = await createRepository()
    const detached = path.join(folder, 'detached')
    git(repository, 'worktree', 'add', '-q', '--detach', detached)
    await fs.mkdir(path.join(folder, 'plain'))

    expect((await readGitFolder(detached))?.branch).toBe('')
    expect(await readGitFolder(path.join(folder, 'plain'))).toBeNull()
    expect(await readGitFolder(path.join(folder, 'missing'))).toBeNull()
  })

  it('lists the worktrees of a repository, a folder removed by hand being prunable', async () => {
    const repository = await createRepository()
    git(repository, 'worktree', 'add', '-q', path.join(folder, 'Feature Été'), '-b', 'feature')
    git(repository, 'worktree', 'add', '-q', path.join(folder, 'gone'), '-b', 'gone')
    await fs.rm(path.join(folder, 'gone'), { recursive: true })

    const worktrees = await listGitWorktrees(path.join(repository, 'apps'))
    expect(worktrees[0]).toEqual({ path: repository, branch: 'main', bare: false, prunable: false })
    expect(worktrees.slice(1).sort((a, b) => a.branch.localeCompare(b.branch))).toEqual([
      { path: path.join(folder, 'Feature Été'), branch: 'feature', bare: false, prunable: false },
      { path: path.join(folder, 'gone'), branch: 'gone', bare: false, prunable: true }
    ])
  })

  it('ignores the variables pointing git at another repository', async () => {
    const repository = await createRepository()
    const other = path.join(folder, 'other')
    await fs.mkdir(other)
    git(other, 'init', '-q', '-b', 'other')
    process.env.GIT_DIR = path.join(other, '.git')
    try {
      expect((await readGitFolder(repository))?.branch).toBe('main')
    } finally {
      delete process.env.GIT_DIR
    }
  })
})

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listGitWorktrees, parseStatus, parseWorktreeList, readGitFolder, readWorktreeContent, removeGitWorktree, stampCheckout, stampCheckouts, unlessAbsent, worktreeNames } from '../../src/worktrees.js'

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
  it('reads the worktrees of git worktree list --porcelain -z, their branch, bare, prunable and locked state', () => {
    const output = [
      'worktree /work/repo\0HEAD 1\0branch refs/heads/main\0\0',
      'worktree /work/feature x\0HEAD 1\0branch refs/heads/feat/x\0locked on a share\0\0',
      'worktree /work/detached\0HEAD 1\0detached\0locked\0\0',
      'worktree /work/gone\0HEAD 1\0branch refs/heads/gone\0prunable gitdir file points to non-existent location\0\0',
      'worktree /work/bare.git\0bare\0\0'
    ].join('')
    expect(parseWorktreeList(output)).toEqual([
      { path: '/work/repo', branch: 'main', bare: false, prunable: false, locked: false },
      { path: '/work/feature x', branch: 'feat/x', bare: false, prunable: false, locked: true },
      { path: '/work/detached', branch: '', bare: false, prunable: false, locked: true },
      { path: '/work/gone', branch: 'gone', bare: false, prunable: true, locked: false },
      { path: '/work/bare.git', branch: '', bare: true, prunable: false, locked: false }
    ])
  })

  it('reads nothing from an empty output', () => {
    expect(parseWorktreeList('')).toEqual([])
  })
})

describe('parseStatus', () => {
  it('reads each file of git status --porcelain=v1 -z, a rename or a copy naming the new path', () => {
    expect(parseStatus(' M a.txt\0R  new name.txt\0old.txt\0C  copy.txt\0src.txt\0 R moved.txt\0R start.txt\0?? x\0!! node_modules/\0')).toEqual([
      { status: ' M', path: 'a.txt' },
      { status: 'R ', path: 'new name.txt' },
      { status: 'C ', path: 'copy.txt' },
      { status: ' R', path: 'moved.txt' },
      { status: '??', path: 'x' },
      { status: '!!', path: 'node_modules/' }
    ])
    expect(parseStatus('')).toEqual([])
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
    expect(worktrees[0]).toEqual({ path: repository, branch: 'main', bare: false, prunable: false, locked: false })
    expect(worktrees.slice(1).sort((a, b) => a.branch.localeCompare(b.branch))).toEqual([
      { path: path.join(folder, 'Feature Été'), branch: 'feature', bare: false, prunable: false, locked: false },
      { path: path.join(folder, 'gone'), branch: 'gone', bare: false, prunable: true, locked: false }
    ])
  })

  it('stamps what each worktree has checked out, the stamp changing with its files checked out, its branch or its commit, never with a read of its files', async () => {
    const repository = await createRepository()
    const common = path.join(repository, '.git')
    const pending = path.join(folder, 'pending')
    const admin = path.join(common, 'worktrees', 'pending')
    const main = await stampCheckout(common)
    expect(await stampCheckouts(common)).toEqual({ [common]: main })
    git(repository, 'branch', 'other')
    git(repository, 'worktree', 'add', '-q', '--no-checkout', pending, '-b', 'pending')
    const listed = await stampCheckouts(common)
    expect(Object.keys(listed)).toEqual([common, admin])
    const stamps = [listed[admin]]

    git(pending, 'reset', '-q', '--hard')
    stamps.push(await stampCheckout(admin))
    await fs.writeFile(path.join(pending, 'notes.txt'), 'mine\n')
    git(pending, 'status', '--porcelain')
    git(pending, 'add', 'notes.txt')
    expect(await stampCheckout(admin)).toBe(stamps[1])

    git(pending, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'notes')
    stamps.push(await stampCheckout(admin))
    git(pending, 'switch', '-q', 'other')
    stamps.push(await stampCheckout(admin))
    expect(new Set(stamps).size).toBe(4)
    expect(await stampCheckout(common)).toBe(main)
    git(repository, 'switch', '-q', '-c', 'next')
    expect(await stampCheckout(common)).not.toBe(main)
    expect(await stampCheckout(path.join(folder, 'missing'))).toBe('-\0-\0-')
    await expect(stampCheckouts(path.join(repository, 'missing'))).resolves.toEqual({ [path.join(repository, 'missing')]: '-\0-\0-' })
  })

  it('tells what a worktree holds that its branch does not, then removes it with its changes and keeps its branch', async () => {
    const repository = await createRepository()
    await fs.writeFile(path.join(repository, '.gitignore'), '.env\nlocal/\n')
    await fs.writeFile(path.join(repository, 'a.txt'), 'a\n')
    await fs.writeFile(path.join(repository, 'b.txt'), 'b\n')
    git(repository, 'add', '.')
    git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'files')
    const feature = path.join(folder, 'feature')
    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/login')
    expect(await readWorktreeContent(feature)).toMatchObject({ changes: [], ignored: 0 })

    await fs.writeFile(path.join(feature, 'a.txt'), 'changed\n')
    git(feature, 'mv', 'b.txt', 'c d.txt')
    await fs.writeFile(path.join(feature, 'notes.txt'), 'mine\n')
    await fs.writeFile(path.join(feature, '.env'), 'SECRET=1\n')
    await fs.mkdir(path.join(feature, 'local', 'deep'), { recursive: true })
    await fs.writeFile(path.join(feature, 'local', 'deep', 'secrets.env'), 'KEY=1\n')
    const content = await readWorktreeContent(feature)
    expect(content).toMatchObject({
      changes: [{ status: ' M', path: 'a.txt' }, { status: 'R ', path: 'c d.txt' }, { status: '??', path: 'notes.txt' }],
      ignored: 2
    })
    expect((await readWorktreeContent(feature)).fingerprint).toBe(content.fingerprint)
    await fs.writeFile(path.join(feature, 'notes.txt'), 'mine, saved again\n')
    const saved = await readWorktreeContent(feature)
    expect(saved.changes).toEqual(content.changes)
    expect(saved.fingerprint).not.toBe(content.fingerprint)
    await fs.writeFile(path.join(feature, 'local', 'deep', 'secrets.env'), 'KEY=2\n')
    const rewritten = await readWorktreeContent(feature)
    expect(rewritten).toMatchObject({ changes: saved.changes, ignored: 2 })
    expect(rewritten.fingerprint).not.toBe(saved.fingerprint)

    await removeGitWorktree(repository, feature)
    await expect(fs.stat(feature)).rejects.toThrow()
    expect(git(repository, 'branch', '--list', 'feat/login').trim()).toBe('feat/login')
    expect((await listGitWorktrees(repository)).map(worktree => worktree.path)).toEqual([repository])
  })

  it('changes the fingerprint of a worktree when a file changes in a repository it holds that git does not track', async () => {
    const repository = await createRepository()
    const feature = path.join(folder, 'feature')
    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/login')
    const nested = path.join(feature, 'nested')
    await fs.mkdir(nested)
    git(nested, 'init', '-q', '-b', 'main')
    await fs.writeFile(path.join(nested, 'notes.txt'), 'mine\n')
    const content = await readWorktreeContent(feature)
    expect(content.changes).toEqual([{ status: '??', path: 'nested/' }])

    await fs.writeFile(path.join(nested, 'notes.txt'), 'mine, saved again\n')
    const saved = await readWorktreeContent(feature)
    expect(saved.changes).toEqual(content.changes)
    expect(saved.fingerprint).not.toBe(content.fingerprint)
  })

  it('gives another fingerprint to a clean worktree made again at the same path on another branch or commit, the same one for the same checkout', async () => {
    const repository = await createRepository()
    const feature = path.join(folder, 'feature')
    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/first')
    const first = await readWorktreeContent(feature)
    await removeGitWorktree(repository, feature)
    git(repository, 'worktree', 'add', '-q', feature, 'feat/first')
    expect((await readWorktreeContent(feature)).fingerprint).toBe(first.fingerprint)

    await removeGitWorktree(repository, feature)
    git(repository, 'worktree', 'add', '-q', feature, '-b', 'feat/second')
    const second = await readWorktreeContent(feature)
    expect(second.changes).toEqual(first.changes)
    expect(second.fingerprint).not.toBe(first.fingerprint)

    await fs.writeFile(path.join(feature, 'a.txt'), 'a\n')
    git(feature, 'add', 'a.txt')
    git(feature, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'second')
    const committed = await readWorktreeContent(feature)
    expect(committed.changes).toEqual([])
    expect(committed.fingerprint).not.toBe(second.fingerprint)
  })

  it('reads a worktree with no commit yet or a detached HEAD, and fails when git fails otherwise', async () => {
    const repository = await createRepository()
    const orphan = path.join(folder, 'orphan')
    git(repository, 'worktree', 'add', '-q', '--detach', orphan)
    git(orphan, 'checkout', '-q', '--orphan', 'feat/orphan')
    expect((await readWorktreeContent(orphan)).fingerprint).toMatch(/^[0-9a-f]{64}$/)
    const detached = path.join(folder, 'detached')
    git(repository, 'worktree', 'add', '-q', '--detach', detached)
    expect(await readWorktreeContent(detached)).toMatchObject({ changes: [] })

    expect(await unlessAbsent(Promise.reject(Object.assign(new Error('not found'), { code: 1 })))).toBe('')
    await expect(unlessAbsent(Promise.reject(Object.assign(new Error('not a git repository'), { code: 128 })))).rejects.toThrow('not a git repository')
    await expect(unlessAbsent(Promise.reject(Object.assign(new Error('timed out'), { code: null, killed: true })))).rejects.toThrow('timed out')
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

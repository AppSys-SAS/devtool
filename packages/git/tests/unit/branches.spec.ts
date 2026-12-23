import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countCommitsOnlyOn, isProtectedBranch, listBranchDetails } from '../../src/branches.js'

let folder: string

/**
 * Runs git in a folder, without the configuration of the machine.
 * @param cwd The folder.
 * @param args The arguments of git.
 * @returns What git wrote, trimmed.
 */
function git (cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  }).trim()
}

/**
 * Creates a clone of a bare remote holding branches in every state: merged, ahead of its remote branch, whose remote
 * branch is gone, checked out in a worktree, and following nothing.
 * @returns The folder of the clone.
 */
async function createClone (): Promise<string> {
  git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
  const clone = path.join(folder, 'clone')
  git(folder, 'clone', '-q', path.join(folder, 'remote.git'), clone)
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'one')
  git(clone, 'push', '-q', '-u', 'origin', 'main')
  git(clone, 'remote', 'set-head', 'origin', 'main')
  git(clone, 'switch', '-q', '-c', 'feat/merged')
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'merged work')
  git(clone, 'switch', '-q', 'main')
  git(clone, 'merge', '-q', '--no-ff', '-m', 'merge', 'feat/merged')
  git(clone, 'push', '-q', 'origin', 'main')
  git(clone, 'switch', '-q', '-c', 'feat/ahead')
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'pushed')
  git(clone, 'push', '-q', '-u', 'origin', 'feat/ahead')
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(clone, 'switch', '-q', 'main')
  git(clone, 'branch', 'feat/gone')
  git(clone, 'push', '-q', '-u', 'origin', 'feat/gone')
  git(clone, 'push', '-q', 'origin', '--delete', 'feat/gone')
  git(clone, 'fetch', '-q', '--prune')
  git(clone, 'worktree', 'add', '-q', path.join(folder, 'wt'), '-b', 'feat/in-worktree')
  return clone
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'branches-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('listBranchDetails', () => {
  it('tells for each branch what it follows and how far, its last commit, whether the default branch holds it and where it is checked out', async () => {
    const clone = await createClone()
    const { base, local, remote } = await listBranchDetails(clone)

    expect(base).toBe('origin/main')
    expect(local.map(branch => branch.name)).toEqual(['feat/ahead', 'feat/gone', 'feat/in-worktree', 'feat/merged', 'main'])
    expect(local.find(branch => branch.name === 'feat/ahead')).toMatchObject({ remote: null, upstream: 'origin/feat/ahead', ahead: 1, behind: 0, upstreamGone: false, merged: false, checkout: null, lastCommit: { subject: 'only here', author: 'Test', email: 'test@example.dev' } })
    expect(local.find(branch => branch.name === 'feat/gone')).toMatchObject({ upstream: 'origin/feat/gone', ahead: null, behind: null, upstreamGone: true, merged: true })
    expect(local.find(branch => branch.name === 'feat/merged')).toMatchObject({ upstream: null, ahead: null, upstreamGone: false, merged: true })
    expect(local.find(branch => branch.name === 'feat/in-worktree')?.checkout).toBe(path.join(folder, 'wt'))
    expect(local.find(branch => branch.name === 'main')).toMatchObject({ checkout: clone, ahead: 0, behind: 0 })

    expect(remote.map(branch => [branch.name, branch.remote, branch.merged])).toEqual([['origin/feat/ahead', 'origin', false], ['origin/main', 'origin', true]])
    expect(remote[0].lastCommit.date).toBeGreaterThan(Date.now() - 60_000)
  })

  it('reads the branches again once a worktree switches branch or a branch follows another one', async () => {
    const clone = await createClone()
    await listBranchDetails(clone)
    git(path.join(folder, 'wt'), 'switch', '-q', 'feat/merged')
    git(clone, 'branch', '-q', '--set-upstream-to', 'origin/main', 'feat/merged')
    const { local } = await listBranchDetails(clone)
    expect(local.find(branch => branch.name === 'feat/merged')).toMatchObject({ checkout: path.join(folder, 'wt'), upstream: 'origin/main' })
    expect(local.find(branch => branch.name === 'feat/in-worktree')?.checkout).toBeNull()
  })

  it('reads the branches again once a worktree moves', async () => {
    const clone = await createClone()
    expect((await listBranchDetails(clone)).local.find(branch => branch.name === 'feat/in-worktree')?.checkout).toBe(path.join(folder, 'wt'))
    git(clone, 'worktree', 'move', path.join(folder, 'wt'), path.join(folder, 'moved'))
    expect((await listBranchDetails(clone)).local.find(branch => branch.name === 'feat/in-worktree')?.checkout).toBe(path.join(folder, 'moved'))
  })
})

describe('isProtectedBranch', () => {
  it('protects main, master, the default branch and the branches the forge protects, `*` standing for any characters', () => {
    expect(['main', 'master', 'trunk', 'develop'].map(name => isProtectedBranch(name, 'origin/trunk'))).toEqual([true, true, true, false])
    expect(isProtectedBranch('release/1.0', null, ['release/*'])).toBe(true)
    expect(isProtectedBranch('release.1', null, ['release/*'])).toBe(false)
    expect(isProtectedBranch('hotfix', null, ['hot.ix'])).toBe(false)
    expect(isProtectedBranch('a.b', null, ['a.b'])).toBe(true)
  })
})

describe('countCommitsOnlyOn', () => {
  it('counts the commits no other branch, branch of a remote or tag holds', async () => {
    const clone = await createClone()
    expect(await countCommitsOnlyOn(clone, ['feat/ahead'])).toEqual({ each: [1], total: 1 })
    expect(await countCommitsOnlyOn(clone, ['feat/merged'])).toEqual({ each: [0], total: 0 })
    git(clone, 'tag', 'kept', 'feat/ahead')
    expect(await countCommitsOnlyOn(clone, ['feat/ahead'])).toEqual({ each: [0], total: 0 })
  })

  it('counts as lost the commits a stash or a detached HEAD holds, neither being a branch', async () => {
    const clone = await createClone()
    git(clone, 'switch', '-q', 'feat/ahead')
    await fs.writeFile(path.join(clone, 'stashed.txt'), 'stashed\n')
    git(clone, 'stash', 'push', '-q', '-u')
    git(clone, 'switch', '-q', '--detach', 'feat/ahead')
    expect(await countCommitsOnlyOn(clone, ['feat/ahead'])).toEqual({ each: [1], total: 1 })
  })

  it('counts as lost the commits held only by branches deleted together, each counted once in the total', async () => {
    const clone = await createClone()
    git(clone, 'branch', 'twin', 'feat/ahead')
    expect(await countCommitsOnlyOn(clone, ['twin'])).toEqual({ each: [0], total: 0 })
    expect(await countCommitsOnlyOn(clone, ['feat/ahead', 'twin'])).toEqual({ each: [1, 1], total: 1 })
  })
})

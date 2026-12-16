import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isStash, listStashes, listStashFiles, readStashDiff, stashSourceOf } from '../../src/stash.js'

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
 * Creates a repository with two stashes: the first holding a change and an untracked file, the second a change only.
 * @returns The folder of the repository.
 */
async function createRepository (): Promise<string> {
  const repository = path.join(folder, 'repository')
  await fs.mkdir(repository)
  git(repository, 'init', '-q', '-b', 'main')
  await fs.writeFile(path.join(repository, 'a.txt'), 'one\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '-q', '-m', 'first')
  await fs.writeFile(path.join(repository, 'a.txt'), 'two\n')
  await fs.mkdir(path.join(repository, 'new'))
  await fs.writeFile(path.join(repository, 'new', 'b.txt'), 'untracked\n')
  git(repository, 'stash', 'push', '-q', '-u', '-m', 'with untracked')
  await fs.writeFile(path.join(repository, 'a.txt'), 'three\n')
  git(repository, 'stash', 'push', '-q', '-m', 'tracked only')
  return repository
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'stash-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('stashes', () => {
  it('lists the stashes, the last first, telling which hold untracked files', async () => {
    const repository = await createRepository()
    const stashes = await listStashes(repository)
    expect(stashes.map(entry => [entry.index, entry.subject, entry.untracked])).toEqual([[0, 'On main: tracked only', false], [1, 'On main: with untracked', true]])
    expect(stashes[0].hash).toBe(git(repository, 'rev-parse', 'stash@{0}'))
    expect(await listStashes(path.join(folder, 'repository'))).toHaveLength(2)
  })

  it('tells a stash is still at its place only while stash@{index} is its hash', async () => {
    const repository = await createRepository()
    const [last, first] = await listStashes(repository)
    expect(await isStash(repository, 0, last.hash)).toBe(true)
    expect(await isStash(repository, 0, first.hash)).toBe(false)
    expect(await isStash(repository, 5, last.hash)).toBe(false)
    expect(await isStash(repository, -1, last.hash)).toBe(false)
    expect(await isStash(repository, 0, 'HEAD')).toBe(false)
    git(repository, 'stash', 'drop', '-q', 'stash@{0}')
    expect(await isStash(repository, 0, first.hash)).toBe(true)
  })

  it('lists the files of a stash, its untracked files included, and reads their diff', async () => {
    const repository = await createRepository()
    const [last, first] = await listStashes(repository)
    expect((await listStashFiles(repository, first.hash)).map(change => [change.status, change.path])).toEqual([['M', 'a.txt'], ['A', 'new/b.txt']])
    expect((await listStashFiles(repository, last.hash)).map(change => change.path)).toEqual(['a.txt'])
    expect(await readStashDiff(repository, first.hash, 'a.txt')).toEqual({ kind: 'text', before: 'one\n', after: 'two\n' })
    expect(await readStashDiff(repository, first.hash, 'new/b.txt')).toEqual({ kind: 'text', before: '', after: 'untracked\n' })
    await expect(readStashDiff(repository, last.hash, 'new/b.txt')).rejects.toThrow(/no file/)
  })

  it('gives the commit a file of a stash is brought back from', async () => {
    const repository = await createRepository()
    const [, first] = await listStashes(repository)
    expect(await stashSourceOf(repository, first.hash, 'a.txt')).toBe(first.hash)
    expect(await stashSourceOf(repository, first.hash, 'new/b.txt')).toBe(git(repository, 'rev-parse', `${first.hash}^3`))
    expect(await stashSourceOf(repository, first.hash, 'missing.txt')).toBeNull()
  })
})

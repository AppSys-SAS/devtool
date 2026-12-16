import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readConflict, readOperation } from '../../src/conflicts.js'

let folder: string

/**
 * Runs git in a folder, without the configuration of the machine, ignoring a refusal when asked.
 * @param cwd The folder.
 * @param args The arguments of git.
 * @returns What git wrote, trimmed, empty when it refused.
 */
function git (cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  try {
    return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', '-c', 'core.editor=true', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    }).trim()
  } catch {
    return ''
  }
}

/**
 * Creates a repository where `ours` and `theirs` change `a.txt` each their way and `theirs` deletes `b.txt`.
 * @returns The folder of the repository, on `ours`.
 */
async function createRepository (): Promise<string> {
  const repository = path.join(folder, 'repository')
  await fs.mkdir(repository)
  git(repository, 'init', '-q', '-b', 'ours')
  await fs.writeFile(path.join(repository, 'a.txt'), 'base\n')
  await fs.writeFile(path.join(repository, 'b.txt'), 'kept\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '-q', '-m', 'base')
  git(repository, 'switch', '-q', '-c', 'theirs')
  await fs.writeFile(path.join(repository, 'a.txt'), 'theirs\n')
  git(repository, 'rm', '-q', 'b.txt')
  git(repository, 'commit', '-q', '-am', 'theirs')
  git(repository, 'switch', '-q', 'ours')
  await fs.writeFile(path.join(repository, 'a.txt'), 'ours\n')
  await fs.writeFile(path.join(repository, 'b.txt'), 'changed\n')
  git(repository, 'commit', '-q', '-am', 'ours')
  return repository
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'conflicts-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('conflicts', () => {
  it('tells the operation git stopped, none once it ends', async () => {
    const repository = await createRepository()
    expect(await readOperation(repository)).toBeNull()
    git(repository, 'merge', 'theirs')
    expect(await readOperation(repository)).toBe('merge')
    git(repository, 'merge', '--abort')
    git(repository, 'rebase', 'theirs')
    expect(await readOperation(repository)).toBe('rebase')
    git(repository, 'rebase', '--abort')
    git(repository, 'cherry-pick', 'theirs')
    expect(await readOperation(repository)).toBe('cherry-pick')
    git(repository, 'cherry-pick', '--abort')
    expect(await readOperation(repository)).toBeNull()
  })

  it('tells no operation while git am applies patches, which leaves the folder of a rebase', async () => {
    const repository = await createRepository()
    const patch = path.join(repository, '..', 'theirs.patch')
    await fs.writeFile(patch, `${git(repository, 'format-patch', '-1', 'theirs', '--stdout')}\n`)
    git(repository, 'am', '-3', patch)
    expect(existsSync(path.join(repository, '.git', 'rebase-apply', 'applying'))).toBe(true)
    expect(await readOperation(repository)).toBeNull()
    git(repository, 'am', '--abort')
  })

  it('reads the base, both sides and the file with its markers, a side deleted being absent', async () => {
    const repository = await createRepository()
    git(repository, 'merge', 'theirs')
    const changed = await readConflict(repository, 'a.txt')
    expect(changed).toMatchObject({ base: { kind: 'text', text: 'base\n' }, ours: { kind: 'text', text: 'ours\n' }, theirs: { kind: 'text', text: 'theirs\n' } })
    expect(changed.current).toEqual({ kind: 'text', text: '<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> theirs\n' })
    expect(await readConflict(repository, 'b.txt')).toMatchObject({ ours: { kind: 'text', text: 'changed\n' }, theirs: { kind: 'absent' } })
  })
})

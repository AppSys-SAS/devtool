import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitChange } from '@appsys-sas/devtool-shared'
import { MAX_MEDIA_BYTES, type MediaChange, type MediaRange, type MediaSource, openMedia } from '../../src/media.js'
import { gitBytes, MAX_OUTPUT_BYTES } from '../../src/run.js'
import { gitPath, isBranchName, isIgnored, listBranches, MAX_CHANGE_BYTES, MAX_COMMIT_TEMPLATE_BYTES, parseCheckoutStatus, readCommitTemplate, readChangeDiff, readRevisionSides, readCheckoutStatus, readLastCommit, repositoryName, restoreWorkingFiles, stageChanges, unstageChanges } from '../../src/status.js'

let folder: string

/** Options of the tests running git, whose processes a busy machine slows down many times over. */
const GIT_TESTS = { timeout: 30_000 }

/**
 * Runs git in a folder, without the configuration of the machine.
 * @param cwd The folder.
 * @param args The arguments of git.
 * @returns What git wrote.
 */
function git (cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  })
}

/**
 * Creates a bare remote and a clone of it on `main` following `origin/main`, holding `a.txt` committed and pushed.
 * @returns The folder of the clone.
 */
async function createClone (): Promise<string> {
  git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
  const clone = path.join(folder, 'clone')
  await fs.mkdir(clone)
  git(clone, 'init', '-q', '-b', 'main')
  git(clone, 'remote', 'add', 'origin', path.join(folder, 'remote.git'))
  await fs.writeFile(path.join(clone, 'a.txt'), 'one\n')
  git(clone, 'add', '.')
  git(clone, 'commit', '-q', '-m', 'first commit')
  git(clone, 'push', '-q', '-u', 'origin', 'main')
  return clone
}

/**
 * Finds a change of a checkout as its status lists it now.
 * @param clone The checkout.
 * @param file The path of the change.
 * @returns The change.
 */
async function changeOf (clone: string, file: string): Promise<GitChange> {
  const change = (await readCheckoutStatus(clone)).changes.find(entry => entry.path === file)
  if (!change) {
    throw new Error(`${file} is not changed`)
  }
  return change
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'status-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('parseCheckoutStatus', () => {
  it('reads the headers and every kind of entry of git status --porcelain=v2 --branch -z', () => {
    const output = [
      '# branch.oid 1111111111111111111111111111111111111111',
      '# branch.head feat/x',
      '# branch.upstream origin/feat/x',
      '# branch.ab +2 -3',
      '1 .M N... 100644 100644 100644 aaa aaa a file.txt',
      '2 R. N... 100644 100644 100644 bbb bbb R100 new name.txt',
      'old name.txt',
      'u UU N... 100644 100644 100644 100644 c1 c2 c3 conflict.txt',
      '1 .M S.M. 160000 160000 160000 ddd ddd sub',
      '? new file.txt',
      '? nested/',
      '! ignored.log',
      ''
    ].join('\0')
    expect(parseCheckoutStatus(output)).toEqual({
      head: '1111111111111111111111111111111111111111',
      branch: 'feat/x',
      upstream: 'origin/feat/x',
      ahead: 2,
      behind: 3,
      changes: [
        { status: ' M', path: 'a file.txt', from: null, folder: false },
        { status: 'R ', path: 'new name.txt', from: 'old name.txt', folder: false },
        { status: 'UU', path: 'conflict.txt', from: null, folder: false },
        { status: ' M', path: 'sub', from: null, folder: true },
        { status: '??', path: 'new file.txt', from: null, folder: false },
        { status: '??', path: 'nested/', from: null, folder: true }
      ]
    })
  })

  it('reads a detached HEAD before the first commit, without a branch to follow', () => {
    expect(parseCheckoutStatus('# branch.oid (initial)\0# branch.head (detached)\0')).toEqual({ head: '', branch: '', upstream: null, ahead: null, behind: null, changes: [] })
  })
})

describe('reading a checkout', GIT_TESTS, () => {
  it('tells how far a branch is from the branch it follows, ahead and behind', async () => {
    const clone = await createClone()
    const other = path.join(folder, 'other')
    git(folder, 'clone', '-q', path.join(folder, 'remote.git'), other)
    await fs.writeFile(path.join(other, 'b.txt'), 'b\n')
    git(other, 'add', '.')
    git(other, 'commit', '-q', '-m', 'remote commit')
    git(other, 'push', '-q')
    await fs.writeFile(path.join(clone, 'c.txt'), 'c\n')
    git(clone, 'add', '.')
    git(clone, 'commit', '-q', '-m', 'local commit')
    git(clone, 'fetch', '-q')

    expect(await readCheckoutStatus(clone)).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 1, behind: 1, changes: [] })
    expect(await readLastCommit(clone)).toMatchObject({ subject: 'local commit', author: 'Test', hash: git(clone, 'rev-parse', 'HEAD').trim(), parents: [git(clone, 'rev-parse', 'HEAD^').trim()] })
  })

  it('tells a branch following nothing, a detached HEAD and a repository without commits', async () => {
    const clone = await createClone()
    git(clone, 'switch', '-q', '-c', 'alone')
    expect(await readCheckoutStatus(clone)).toMatchObject({ branch: 'alone', upstream: null, ahead: null, behind: null })
    git(clone, 'switch', '-q', '--detach')
    expect(await readCheckoutStatus(clone)).toMatchObject({ branch: '', head: git(clone, 'rev-parse', 'HEAD').trim() })

    const empty = path.join(folder, 'empty')
    await fs.mkdir(empty)
    git(empty, 'init', '-q', '-b', 'main')
    expect(await readCheckoutStatus(empty)).toMatchObject({ head: '', branch: 'main' })
    expect(await readLastCommit(empty)).toBeNull()
  })

  it('lists changed, added, deleted, renamed, conflicting and untracked files, each untracked file on its own and a repository inside as one entry, never an ignored file', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'gone.txt'), 'gone\n')
    await fs.writeFile(path.join(clone, 'old.txt'), 'old\n')
    await fs.writeFile(path.join(clone, 'conflict.txt'), 'base\n')
    await fs.writeFile(path.join(clone, '.gitignore'), '*.log\n')
    git(clone, 'add', '.')
    git(clone, 'commit', '-q', '-m', 'files')
    git(clone, 'switch', '-q', '-c', 'theirs')
    await fs.writeFile(path.join(clone, 'conflict.txt'), 'theirs\n')
    git(clone, 'commit', '-q', '-am', 'theirs')
    git(clone, 'switch', '-q', 'main')
    await fs.writeFile(path.join(clone, 'conflict.txt'), 'ours\n')
    git(clone, 'commit', '-q', '-am', 'ours')
    expect(() => git(clone, 'merge', '-q', 'theirs')).toThrow()

    await fs.writeFile(path.join(clone, 'a.txt'), 'changed\n')
    await fs.rm(path.join(clone, 'gone.txt'))
    git(clone, 'mv', 'old.txt', 'renamed.txt')
    await fs.writeFile(path.join(clone, 'added.txt'), 'added\n')
    git(clone, 'add', 'added.txt')
    await fs.mkdir(path.join(clone, 'new dir', 'deep'), { recursive: true })
    await fs.writeFile(path.join(clone, 'new dir', 'one.txt'), 'new\n')
    await fs.writeFile(path.join(clone, 'new dir', 'deep', 'two.txt'), 'new\n')
    await fs.writeFile(path.join(clone, 'debug.log'), 'ignored\n')
    await fs.mkdir(path.join(clone, 'nested'))
    git(path.join(clone, 'nested'), 'init', '-q')
    await fs.writeFile(path.join(clone, 'nested', 'inside.txt'), 'inside\n')

    const { changes } = await readCheckoutStatus(clone)
    expect(changes).toEqual(expect.arrayContaining([
      { status: ' M', path: 'a.txt', from: null, folder: false },
      { status: ' D', path: 'gone.txt', from: null, folder: false },
      { status: 'R ', path: 'renamed.txt', from: 'old.txt', folder: false },
      { status: 'A ', path: 'added.txt', from: null, folder: false },
      { status: 'UU', path: 'conflict.txt', from: null, folder: false },
      { status: '??', path: 'new dir/one.txt', from: null, folder: false },
      { status: '??', path: 'new dir/deep/two.txt', from: null, folder: false },
      { status: '??', path: 'nested/', from: null, folder: true }
    ]))
    expect(changes).toHaveLength(8)
  })

  it('lists the local branches, the branches of the remotes without their default branch, and the remotes', async () => {
    const clone = await createClone()
    git(clone, 'push', '-q', 'origin', 'main:feat/remote')
    git(clone, 'branch', 'feat/local')
    git(clone, 'remote', 'set-head', 'origin', 'main')
    git(clone, 'fetch', '-q')

    expect(await listBranches(clone)).toEqual({ local: ['feat/local', 'main'], remote: ['origin/feat/remote', 'origin/main'], remotes: ['origin'] })
  })
})

describe('repositoryName', GIT_TESTS, () => {
  it('names a repository after the repository of its origin remote, else after its folder', async () => {
    const clone = await createClone()
    expect(await repositoryName(clone)).toBe('clone')
    git(clone, 'remote', 'set-url', 'origin', 'git@github.com:acme/shop.git')
    expect(await repositoryName(clone)).toBe('acme/shop')
    git(clone, 'remote', 'set-url', 'origin', 'https://git.example.dev/acme/tools/web.git')
    expect(await repositoryName(clone)).toBe('acme/tools/web')
    git(clone, 'remote', 'remove', 'origin')
    expect(await repositoryName(clone)).toBe('clone')
  })
})

describe('readChangeDiff', GIT_TESTS, () => {
  it('compares the working tree with the index, and the index with the last commit, for a file changed on both', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'a.txt'), 'two\n')
    git(clone, 'add', 'a.txt')
    await fs.writeFile(path.join(clone, 'a.txt'), 'three\n')
    const change = await changeOf(clone, 'a.txt')
    expect(change.status).toBe('MM')
    expect(await readChangeDiff(clone, change, true)).toEqual({ kind: 'text', before: 'one\n', after: 'two\n' })
    expect(await readChangeDiff(clone, change, false)).toEqual({ kind: 'text', before: 'two\n', after: 'three\n' })
  })

  it('gives one side only for a file not tracked, added or deleted', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'new.txt'), 'new\n')
    expect(await readChangeDiff(clone, await changeOf(clone, 'new.txt'), false)).toEqual({ kind: 'text', before: '', after: 'new\n' })
    git(clone, 'add', 'new.txt')
    expect(await readChangeDiff(clone, await changeOf(clone, 'new.txt'), true)).toEqual({ kind: 'text', before: '', after: 'new\n' })
    await fs.rm(path.join(clone, 'a.txt'))
    expect(await readChangeDiff(clone, await changeOf(clone, 'a.txt'), false)).toEqual({ kind: 'text', before: 'one\n', after: '' })
  })

  it('reads a renamed file from its former path in the last commit', async () => {
    const clone = await createClone()
    const lines = Array.from({ length: 10 }, (_, index) => `line ${index}\n`).join('')
    await fs.writeFile(path.join(clone, 'a.txt'), lines)
    git(clone, 'commit', '-q', '-am', 'lines')
    git(clone, 'mv', 'a.txt', 'b.txt')
    await fs.appendFile(path.join(clone, 'b.txt'), 'more\n')
    git(clone, 'add', 'b.txt')
    const change = await changeOf(clone, 'b.txt')
    expect(change).toMatchObject({ status: 'R ', from: 'a.txt' })
    expect(await readChangeDiff(clone, change, true)).toEqual({ kind: 'text', before: lines, after: `${lines}more\n` })
  })

  it('reads both sides of a diff in two runs of git at most, whatever the names of the files', async () => {
    const clone = await createClone()
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-git-calls-'))
    const log = path.join(folder, 'calls.log')
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
    await fs.writeFile(path.join(folder, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 })
    const calls = async (read: () => Promise<unknown>): Promise<string[]> => {
      await fs.writeFile(log, '')
      const path_ = process.env.PATH
      process.env.PATH = `${folder}:${path_ ?? ''}`
      try {
        await read()
      } finally {
        process.env.PATH = path_
      }
      return (await fs.readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => line.replace(/^-C \S+ (-c \S+ )*/, '').split(' ').slice(0, 2).join(' '))
    }
    await fs.writeFile(path.join(clone, 'a b.txt'), 'one\n')
    git(clone, 'add', '.')
    git(clone, 'commit', '-q', '-m', 'spaces')
    await fs.writeFile(path.join(clone, 'a b.txt'), 'two\n')
    git(clone, 'add', 'a b.txt')
    await fs.writeFile(path.join(clone, 'a b.txt'), 'three\n')

    const unstaged = await changeOf(clone, 'a b.txt')
    expect(await calls(async () => expect(await readChangeDiff(clone, unstaged, false)).toEqual({ kind: 'text', before: 'two\n', after: 'three\n' }))).toEqual(['cat-file --batch-check', 'cat-file --batch'])
    const staged = (await readCheckoutStatus(clone)).changes.find(change => change.path === 'a b.txt')
    expect(await calls(async () => readChangeDiff(clone, staged!, true))).toEqual(['cat-file --batch-check', 'cat-file --batch'])
    expect(await calls(async () => readRevisionSides(clone, [':1:a b.txt', 'HEAD:missing', 'HEAD:a b.txt']))).toEqual(['cat-file --batch-check', 'cat-file --batch'])
    expect(await readRevisionSides(clone, [':1:a b.txt', 'HEAD:missing', 'HEAD:a b.txt', 'HEAD:'])).toEqual([{ kind: 'absent' }, { kind: 'absent' }, { kind: 'bytes', bytes: Buffer.from('one\n') }, { kind: 'folder' }])

    await fs.writeFile(path.join(clone, 'two\nlines.txt'), 'odd\n')
    git(clone, 'add', '.')
    git(clone, 'commit', '-q', '-m', 'odd name')
    expect(await readRevisionSides(clone, ['HEAD:two\nlines.txt', 'HEAD:a b.txt'])).toEqual([{ kind: 'bytes', bytes: Buffer.from('odd\n') }, { kind: 'bytes', bytes: Buffer.from('three\n') }])

    await fs.writeFile(path.join(clone, 'cr\r'), 'carriage\n')
    git(clone, 'add', '.')
    git(clone, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},sub`)
    expect(await readRevisionSides(clone, [':0:cr\r', ':0:sub', ':0:a b.txt'])).toEqual([{ kind: 'bytes', bytes: Buffer.from('carriage\n') }, { kind: 'folder' }, { kind: 'bytes', bytes: Buffer.from('three\n') }])
    expect(await readRevisionSides(clone, [':0:sub', ':0:a b.txt'])).toEqual([{ kind: 'folder' }, { kind: 'bytes', bytes: Buffer.from('three\n') }])
  })

  it('gives where both versions of an image, a video or a PDF are read, their bytes read later and in ranges, and an SVG as text', async () => {
    const clone = await createClone()
    const before = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1])
    const after = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2, 3])
    const bytes = async (source: MediaSource | null, range: MediaRange | null = null): Promise<Buffer> => {
      const stream = source && await openMedia(source, range)
      return Buffer.concat(stream ? await stream.toArray() as Buffer[] : [])
    }
    await fs.writeFile(path.join(clone, 'logo.PNG'), before)
    const added = await readChangeDiff(clone, await changeOf(clone, 'logo.PNG'), false)
    expect(added).toMatchObject({ kind: 'mediaSources', mime: 'image/png', before: null, after: { kind: 'file', size: 6 } })
    expect(await bytes((added as MediaChange).after)).toEqual(before)
    git(clone, 'add', 'logo.PNG')
    git(clone, 'commit', '-q', '-m', 'logo')
    await fs.writeFile(path.join(clone, 'logo.PNG'), after)
    const changed = await readChangeDiff(clone, await changeOf(clone, 'logo.PNG'), false) as MediaChange
    expect(changed).toMatchObject({ kind: 'mediaSources', before: { kind: 'blob', size: 6 }, after: { kind: 'file', size: 7 } })
    expect(await bytes(changed.before)).toEqual(before)
    expect(await bytes(changed.before, { start: 1, end: 3 })).toEqual(before.subarray(1, 4))
    expect(await bytes(changed.after, { start: 5, end: 6 })).toEqual(after.subarray(5))
    git(clone, 'add', 'logo.PNG')
    const staged = await readChangeDiff(clone, await changeOf(clone, 'logo.PNG'), true) as MediaChange
    expect(staged).toMatchObject({ kind: 'mediaSources', before: { kind: 'blob', size: 6 }, after: { kind: 'blob', size: 7 } })
    expect(await bytes(staged.after)).toEqual(after)
    expect((await readChangeDiff(clone, await changeOf(clone, 'logo.PNG'), true) as MediaChange).after?.identity).toBe(staged.after?.identity)

    await fs.writeFile(path.join(clone, 'clip.mov'), Buffer.from([0, 0, 0, 1]))
    expect(await readChangeDiff(clone, await changeOf(clone, 'clip.mov'), false)).toMatchObject({ kind: 'mediaSources', mime: 'video/quicktime', before: null })
    await fs.writeFile(path.join(clone, 'doc.pdf'), '%PDF-1.4\n')
    expect(await readChangeDiff(clone, await changeOf(clone, 'doc.pdf'), false)).toMatchObject({ kind: 'mediaSources', mime: 'application/pdf', after: { size: 9 } })

    await fs.writeFile(path.join(clone, 'icon.svg'), '<svg/>\n')
    expect(await readChangeDiff(clone, await changeOf(clone, 'icon.svg'), false)).toEqual({ kind: 'text', before: '', after: '<svg/>\n' })
    await fs.writeFile(path.join(clone, 'big.png'), '')
    await fs.truncate(path.join(clone, 'big.png'), MAX_MEDIA_BYTES + 1)
    expect(await readChangeDiff(clone, await changeOf(clone, 'big.png'), false)).toEqual({ kind: 'tooLarge', beforeSize: null, afterSize: MAX_MEDIA_BYTES + 1 })
  })

  it('reads a medium on disk only while it is the very file found, and stops reading a version when a range of it is dropped unread', async () => {
    const clone = await createClone()
    const file = path.join(clone, 'logo.png')
    await fs.writeFile(file, 'abcd')
    const found = (await readChangeDiff(clone, await changeOf(clone, 'logo.png'), false) as MediaChange).after!
    expect(await openMedia(found, null)).not.toBeNull()
    await fs.writeFile(`${file}.new`, 'wxyz')
    await fs.rename(`${file}.new`, file)
    expect(await openMedia(found, null)).toBeNull()

    const replaced = (await readChangeDiff(clone, await changeOf(clone, 'logo.png'), false) as MediaChange).after!
    await fs.writeFile(file, 'zyxw')
    const later = new Date(Date.now() + 60_000)
    await fs.utimes(file, later, later)
    expect(await openMedia(replaced, null)).toBeNull()

    const inner = Readable.from(['abcd'])
    const ranged = await openMedia({ kind: 'stream', identity: 'stream', size: 4, open: async () => inner }, { start: 1, end: 2 })
    ranged!.destroy()
    await new Promise(resolve => {
      setImmediate(resolve)
    })
    expect(inner.destroyed).toBe(true)
  })

  it('shows a link named as an image as the path it leads to, added, staged or deleted', async () => {
    const clone = await createClone()
    await fs.symlink('a.txt', path.join(clone, 'logo.png'))
    git(clone, 'add', 'logo.png')
    expect(await readChangeDiff(clone, await changeOf(clone, 'logo.png'), true)).toEqual({ kind: 'text', before: '', after: 'a.txt' })
    git(clone, 'commit', '-q', '-m', 'link')
    await fs.rm(path.join(clone, 'logo.png'))
    expect(await readChangeDiff(clone, await changeOf(clone, 'logo.png'), false)).toEqual({ kind: 'text', before: 'a.txt', after: '' })
  })

  it('compares a file listed as not tracked with the index as it is now, once added and changed since', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'new.txt'), 'new\n')
    const listed = await changeOf(clone, 'new.txt')
    expect(listed.status).toBe('??')
    git(clone, 'add', 'new.txt')
    await fs.writeFile(path.join(clone, 'new.txt'), 'newer\n')
    expect(await readChangeDiff(clone, listed, false)).toEqual({ kind: 'text', before: 'new\n', after: 'newer\n' })
  })

  it('gives no content for a binary file, a file too large on either side, or a repository inside, with the sizes', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'bin'), Buffer.from([1, 0, 2]))
    expect(await readChangeDiff(clone, await changeOf(clone, 'bin'), false)).toEqual({ kind: 'binary', beforeSize: null, afterSize: 3 })

    await fs.writeFile(path.join(clone, 'a.txt'), 'x'.repeat(MAX_CHANGE_BYTES + 1))
    expect(await readChangeDiff(clone, await changeOf(clone, 'a.txt'), false)).toEqual({ kind: 'tooLarge', beforeSize: 4, afterSize: MAX_CHANGE_BYTES + 1 })
    git(clone, 'commit', '-q', '-am', 'large')
    await fs.writeFile(path.join(clone, 'a.txt'), 'small\n')
    expect(await readChangeDiff(clone, await changeOf(clone, 'a.txt'), false)).toEqual({ kind: 'tooLarge', beforeSize: MAX_CHANGE_BYTES + 1, afterSize: 6 })

    await fs.mkdir(path.join(clone, 'dir'))
    git(path.join(clone, 'dir'), 'init', '-q')
    await fs.writeFile(path.join(clone, 'dir', 'file.txt'), 'x\n')
    expect(await readChangeDiff(clone, await changeOf(clone, 'dir/'), false)).toEqual({ kind: 'folder' })
  })

  it('gives the path a link leads to, as git holds it, without reading the file it leads to', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(folder, 'secret.txt'), 'secret\n')
    await fs.symlink(path.join(folder, 'secret.txt'), path.join(clone, 'link'))
    expect(await readChangeDiff(clone, await changeOf(clone, 'link'), false)).toEqual({ kind: 'text', before: '', after: path.join(folder, 'secret.txt') })
  })
})

describe('changing the index and the working tree', GIT_TESTS, () => {
  it('stages and unstages files named literally, a name looking like a pattern included', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, ':(glob)*'), 'x\n')
    await fs.writeFile(path.join(clone, 'other.txt'), 'x\n')
    await stageChanges(clone, [':(glob)*'])
    expect((await readCheckoutStatus(clone)).changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ':(glob)*', status: 'A ' }),
      expect.objectContaining({ path: 'other.txt', status: '??' })
    ]))
    await unstageChanges(clone, [':(glob)*'], false)
    expect((await changeOf(clone, ':(glob)*')).status).toBe('??')
  })

  it('stages each file not tracked of a folder by its own path', async () => {
    const clone = await createClone()
    await fs.mkdir(path.join(clone, 'dir', 'deep'), { recursive: true })
    await fs.writeFile(path.join(clone, 'dir', 'deep', 'a.txt'), 'a\n')
    await fs.writeFile(path.join(clone, 'dir', 'b.txt'), 'b\n')
    const listed = (await readCheckoutStatus(clone)).changes.map(change => change.path)
    expect(listed.sort()).toEqual(['dir/b.txt', 'dir/deep/a.txt'])
    await stageChanges(clone, listed)
    expect((await readCheckoutStatus(clone)).changes.map(change => [change.status, change.path])).toEqual([['A ', 'dir/b.txt'], ['A ', 'dir/deep/a.txt']])
  })

  it('stages a removal and unstages a rename named by both of its paths', async () => {
    const clone = await createClone()
    await fs.rm(path.join(clone, 'a.txt'))
    await stageChanges(clone, ['a.txt'])
    expect((await changeOf(clone, 'a.txt')).status).toBe('D ')
    git(clone, 'reset', '-q', '--hard')
    git(clone, 'mv', 'a.txt', 'b.txt')
    await unstageChanges(clone, ['b.txt', 'a.txt'], false)
    expect((await readCheckoutStatus(clone)).changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'a.txt', status: ' D' }),
      expect.objectContaining({ path: 'b.txt', status: '??' })
    ]))
  })

  it('unstages before the first commit by taking the file out of the index', async () => {
    const empty = path.join(folder, 'empty')
    await fs.mkdir(empty)
    git(empty, 'init', '-q', '-b', 'main')
    await fs.writeFile(path.join(empty, 'a.txt'), 'a\n')
    await stageChanges(empty, ['a.txt'])
    await unstageChanges(empty, ['a.txt'], true)
    expect((await changeOf(empty, 'a.txt')).status).toBe('??')
  })

  it('brings a tracked file back to the index, keeping what the index holds', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'a.txt'), 'staged\n')
    git(clone, 'add', 'a.txt')
    await fs.writeFile(path.join(clone, 'a.txt'), 'lost\n')
    await restoreWorkingFiles(clone, ['a.txt'])
    expect(await fs.readFile(path.join(clone, 'a.txt'), 'utf8')).toBe('staged\n')
    expect((await changeOf(clone, 'a.txt')).status).toBe('M ')
  })
})

describe('running git', GIT_TESTS, () => {
  it('stops git once it writes more than the limit, with an error saying so', async () => {
    const clone = await createClone()
    await fs.writeFile(path.join(clone, 'big.txt'), 'x'.repeat(MAX_OUTPUT_BYTES + 1))
    git(clone, 'add', 'big.txt')
    await expect(gitBytes(clone, ['cat-file', 'blob', ':0:big.txt'])).rejects.toThrow(`git cat-file wrote more than ${MAX_OUTPUT_BYTES / 1024 / 1024} MB`)
  })
})

describe('checks', GIT_TESTS, () => {
  it('tells the paths git ignores, a missing folder included', async () => {
    const clone = await createClone()
    expect(await isIgnored(clone, '.worktrees/')).toBe(false)
    await fs.appendFile(await gitPath(clone, 'info/exclude'), '.worktrees/\n')
    expect(await isIgnored(clone, '.worktrees/')).toBe(true)
    expect(await gitPath(clone, 'info/exclude')).toBe(path.join(clone, '.git', 'info', 'exclude'))
  })

  it('accepts a branch name only as git accepts it, without expanding shorthands', async () => {
    const clone = await createClone()
    expect(await isBranchName(clone, 'feat/login')).toBe(true)
    for (const name of ['-x', '@{-1}', 'a..b', 'a:b', 'HEAD', '', 'a b']) {
      expect(await isBranchName(clone, name)).toBe(false)
    }
  })
})

describe('readCommitTemplate', GIT_TESTS, () => {
  it('gives the template of commit messages without comments, from a path taken from the checkout, and none otherwise', async () => {
    const global = path.join(folder, 'global')
    await fs.writeFile(global, '')
    const before = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = global
    try {
      const clone = await createClone()
      expect(await readCommitTemplate(clone)).toBeNull()
      await fs.writeFile(path.join(clone, 'template.txt'), '# what changed\nfeat: \n\n\n\n  \nWhy:\n# end\n')
      git(clone, 'config', 'commit.template', 'template.txt')
      expect(await readCommitTemplate(clone)).toBe('feat: \n\nWhy:')
      await fs.writeFile(path.join(clone, 'template.txt'), '# only comments\n')
      expect(await readCommitTemplate(clone)).toBeNull()
      await fs.writeFile(path.join(clone, 'template.txt'), 'x'.repeat(MAX_COMMIT_TEMPLATE_BYTES + 1))
      expect(await readCommitTemplate(clone)).toBeNull()
      git(clone, 'config', 'commit.template', 'missing.txt')
      expect(await readCommitTemplate(clone)).toBeNull()
      git(clone, 'config', 'commit.template', '~nobody-of-this-machine/template.txt')
      expect(await readCommitTemplate(clone)).toBeNull()
    } finally {
      if (before === undefined) {
        delete process.env.GIT_CONFIG_GLOBAL
      } else {
        process.env.GIT_CONFIG_GLOBAL = before
      }
    }
  })
})

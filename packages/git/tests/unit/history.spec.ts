import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitRef, GitRefNames, GitTreeFilter } from '@appsys-sas/devtool-shared'
import { NO_REF_NAMES, NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import { baseOf, countParents, emptyTree, listAuthors, listCommitFiles, listUntracked, parseFileChanges, readBlame, readCommitDiff, readFileHistory, readPullRange, readPushRange, readRequestChanges, readTreeOrder, readTreePage, resolveBase, resolveCommit } from '../../src/history.js'
import { keptRead, keptRefsVersion, onTagsRead } from '../../src/ref-cache.js'
import { readCommits } from '../../src/status.js'

let folder: string

/**
 * Runs git in a folder, without the configuration of the machine.
 * @param cwd The folder.
 * @param args The arguments of git.
 * @returns What git wrote, trimmed.
 */
function git (cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  }).trim()
}

/**
 * Commits a file of a repository.
 * @param repository The repository.
 * @param file The path of the file.
 * @param content Its content.
 * @param message The message of the commit.
 * @returns The hash of the commit.
 */
async function commit (repository: string, file: string, content: string, message: string): Promise<string> {
  await fs.mkdir(path.dirname(path.join(repository, file)), { recursive: true })
  await fs.writeFile(path.join(repository, file), content)
  git(repository, 'add', '-A')
  git(repository, 'commit', '-q', '-m', message)
  return git(repository, 'rev-parse', 'HEAD')
}

/**
 * Creates a bare remote and a clone of it on `main` following `origin/main`, with one commit pushed.
 * @returns The folder of the clone and the commit pushed.
 */
async function createClone (): Promise<{ clone: string, first: string }> {
  git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
  const clone = path.join(folder, 'clone')
  await fs.mkdir(clone)
  git(clone, 'init', '-q', '-b', 'main')
  git(clone, 'remote', 'add', 'origin', path.join(folder, 'remote.git'))
  const first = await commit(clone, 'a.txt', 'one\n', 'first')
  git(clone, 'push', '-q', '-u', 'origin', 'main')
  return { clone, first }
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'history-spec-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

/**
 * Waits for the tags of a folder holding tags to be read after its branches, the wait starting before the read asked.
 * @param folder The folder.
 * @returns What ends once its tags are read.
 */
function tagsRead (folder: string): Promise<void> {
  return new Promise(resolve => {
    const stop = onTagsRead(found => {
      if (found === folder) {
        stop()
        resolve()
      }
    })
  })
}

describe('references', () => {
  it('names the references of each commit, the branch checked out first and marked, a detached HEAD, remotes and tags, and reads them again once one changes', async () => {
    const { clone, first } = await createClone()
    git(clone, 'remote', 'set-head', 'origin', 'main')
    git(clone, 'tag', 'light')
    git(clone, 'tag', '-a', 'v1', '-m', 'release')
    const second = await commit(clone, 'b.txt', 'two\n', 'second')
    git(clone, 'branch', 'feat/x')
    await fs.writeFile(path.join(clone, 'b.txt'), 'stashed\n')
    git(clone, 'stash', '-q')
    const refsOf = async (): Promise<Map<string, GitRef[]>> => new Map((await readTreePage(clone, 0, null)).commits.map(entry => [entry.hash, entry.refs]))

    const tags = tagsRead(clone)
    await refsOf()
    await tags
    expect((await refsOf()).get(first)).toEqual([
      { name: 'origin/main', kind: 'remote', current: false },
      { name: 'light', kind: 'tag', current: false },
      { name: 'v1', kind: 'tag', current: false }
    ])
    expect((await refsOf()).get(second)).toEqual([
      { name: 'main', kind: 'local', current: true },
      { name: 'feat/x', kind: 'local', current: false }
    ])

    git(clone, 'branch', 'late', first)
    git(clone, 'update-ref', 'refs/heads/feat/x', first)
    expect((await refsOf()).get(first)).toEqual(expect.arrayContaining([{ name: 'feat/x', kind: 'local', current: false }, { name: 'late', kind: 'local', current: false }]))
    git(clone, 'pack-refs', '--all')
    git(clone, 'tag', '-d', 'light')
    const left = tagsRead(clone)
    await refsOf()
    await left
    expect((await refsOf()).get(first)?.map(ref => ref.name)).toEqual(expect.arrayContaining(['v1']))
    expect((await refsOf()).get(first)?.map(ref => ref.name)).not.toContain('light')
    const third = await commit(clone, 'c.txt', 'three\n', 'third')
    expect((await readTreePage(clone, 0, null)).commits[0].hash).toBe(third)

    git(clone, 'checkout', '-q', '--detach', 'HEAD')
    expect((await refsOf()).get(third)).toEqual([
      { name: 'HEAD', kind: 'head', current: false },
      { name: 'main', kind: 'local', current: false }
    ])
  })
})

describe('parsing', () => {
  it('reads the files of git diff --name-status -z, a rename giving its former path first', () => {
    expect(parseFileChanges('M\0a b.txt\0R087\0old.txt\0new.txt\0A\0added\0D\0gone\0')).toEqual([
      { status: 'M', path: 'a b.txt', from: null, additions: null, deletions: null },
      { status: 'R', path: 'new.txt', from: 'old.txt', additions: null, deletions: null },
      { status: 'A', path: 'added', from: null, additions: null, deletions: null },
      { status: 'D', path: 'gone', from: null, additions: null, deletions: null }
    ])
  })
})

describe('readTreePage', () => {
  it('lists every branch, remote and tag in topological order with their parents and references, page after page', async () => {
    const { clone, first } = await createClone()
    git(clone, 'switch', '-q', '-c', 'side')
    const side = await commit(clone, 's.txt', 's\n', 'side')
    git(clone, 'switch', '-q', 'main')
    const second = await commit(clone, 'a.txt', 'two\n', 'second')
    git(clone, 'merge', '-q', '--no-edit', 'side')
    const merge = git(clone, 'rev-parse', 'HEAD')
    git(clone, 'tag', 'v1', first)

    const tags = tagsRead(clone)
    await readTreePage(clone, 0, null)
    await tags
    const all = await readTreePage(clone, 0, null)
    expect(all.end).toBe(true)
    expect(new Set(all.commits.map(entry => entry.hash))).toEqual(new Set([merge, side, second, first]))
    expect(all.commits[0]).toMatchObject({ hash: merge, parents: [second, side], subject: 'Merge branch \'side\'', email: 'test@example.dev', refs: [{ name: 'main', kind: 'local', current: true }] })
    expect(all.commits.at(-1)).toMatchObject({ hash: first, parents: [], refs: expect.arrayContaining([{ name: 'origin/main', kind: 'remote', current: false }, { name: 'v1', kind: 'tag', current: false }]) as unknown })

    const page = await readTreePage(clone, 0, null, NO_TREE_FILTER, 2)
    expect(page).toMatchObject({ end: false, restart: false })
    const next = await readTreePage(clone, 2, page.commits[1].hash, NO_TREE_FILTER, 2)
    expect(next.restart).toBe(false)
    expect([...page.commits, ...next.commits].map(entry => entry.hash)).toEqual(all.commits.map(entry => entry.hash))
    expect((await readTreePage(clone, 4, next.commits[1].hash, NO_TREE_FILTER, 2))).toMatchObject({ commits: [], restart: false, end: true })
  })

  it('reads the order of the whole history as its pages list it, for every order and filter', async () => {
    const { clone } = await createClone()
    git(clone, 'switch', '-q', '-c', 'side')
    await commit(clone, 's.txt', 's\n', 'side')
    git(clone, 'switch', '-q', 'main')
    await commit(clone, 'a.txt', 'two\n', 'second')
    git(clone, 'merge', '-q', '--no-edit', 'side')
    await commit(clone, 'a.txt', 'three\n', 'third')

    for (const filter of [NO_TREE_FILTER, { ...NO_TREE_FILTER, order: 'date' as const }, { ...NO_TREE_FILTER, firstParent: true }, { ...NO_TREE_FILTER, path: 'a.txt' }, { ...NO_TREE_FILTER, text: 'side' }]) {
      const pages = await readTreePage(clone, 0, null, filter)
      const read = await readTreeOrder(clone, filter)
      expect(read.hashes).toEqual(pages.commits.map(entry => entry.hash))
      expect(read.version).toBe(pages.version)
    }
  })

  it('reads the history from the branches without waiting for the tags, read behind, then from the tags too, telling the listeners', async () => {
    const { clone, first } = await createClone()
    git(clone, 'switch', '-q', '--detach', first)
    await commit(clone, 'tagged.txt', 'tagged\n', 'reached by a tag only')
    const tagged = git(clone, 'rev-parse', 'HEAD')
    git(clone, 'tag', '-a', '-m', 'a release', 'v9', tagged)
    git(clone, 'switch', '-q', 'main')
    const fake = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-slow-tags-'))
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
    const gate = path.join(fake, 'tags-may-be-read')
    await fs.writeFile(path.join(fake, 'git'), `#!/bin/sh\ncase "$*" in *refs/tags*) while [ ! -e '${gate}' ]; do sleep 0.05; done ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 })
    const told: string[] = []
    const stop = onTagsRead(folder => told.push(folder))
    const tags = tagsRead(clone)
    const path_ = process.env.PATH
    process.env.PATH = `${fake}:${path_ ?? ''}`
    try {
      const before = await readTreePage(clone, 0, null)
      expect(before.commits.map(entry => entry.hash)).not.toContain(tagged)
      expect(before.commits.flatMap(entry => entry.refs).filter(ref => ref.kind === 'tag')).toEqual([])
      expect(told).toEqual([])

      await fs.writeFile(gate, '')
      await tags
      expect(told).toEqual([clone])
      const after = await readTreePage(clone, 0, null)
      expect(after.version).not.toBe(before.version)
      expect(after.commits.find(entry => entry.hash === tagged)?.refs).toEqual([{ name: 'v9', kind: 'tag', current: false }])
    } finally {
      process.env.PATH = path_
      stop()
    }
  })

  it('keeps the references read while git adds and removes its own files, read again once a reference changes', async () => {
    const { clone } = await createClone()
    const version = await keptRefsVersion(clone)
    await fs.writeFile(path.join(clone, '.git', 'index.lock'), '')
    await fs.rm(path.join(clone, '.git', 'index.lock'))
    expect(await keptRefsVersion(clone)).toBe(version)
    git(clone, 'branch', 'other')
    expect(await keptRefsVersion(clone)).not.toBe(version)
  })

  it('keeps only the read of a group made last, the other reads kept as they are', async () => {
    const { clone } = await createClone()
    const read = vi.fn(async () => 'read')
    const other = vi.fn(async () => 'other')
    await keptRead(clone, 'kept', other)
    await keptRead(clone, 'first', read, 'large')
    await keptRead(clone, 'first', read, 'large')
    expect(read).toHaveBeenCalledTimes(1)
    await keptRead(clone, 'second', read, 'large')
    await keptRead(clone, 'first', read, 'large')
    expect(read).toHaveBeenCalledTimes(3)
    await keptRead(clone, 'kept', other)
    expect(other).toHaveBeenCalledTimes(1)
  })

  it('orders commits of the same date as git does from every branch, remote branch, tag and HEAD', async () => {
    const { clone, first } = await createClone()
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
    const commitAtOnce = (message: string): void => {
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message], {
        cwd: clone,
        env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2030-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z' }
      })
    }
    for (const branch of ['zeta', 'alpha']) {
      git(clone, 'switch', '-q', '-c', branch, first)
      commitAtOnce(branch)
    }
    git(clone, 'switch', '-q', 'main')
    commitAtOnce('main')
    git(clone, 'tag', 'v1', 'zeta')

    const expected = git(clone, 'log', '--topo-order', '--format=%H', '--branches', '--remotes', '--tags', 'HEAD').split('\n')
    expect((await readTreePage(clone, 0, null)).commits.map(entry => entry.hash)).toEqual(expected)
  })

  it('reads the history of a remote branch whose name ends in HEAD', async () => {
    const { clone, first } = await createClone()
    git(clone, 'switch', '-q', '-c', 'feature/HEAD')
    const only = await commit(clone, 'f.txt', 'f\n', 'only on the remote branch')
    git(clone, 'push', '-q', 'origin', 'feature/HEAD')
    git(clone, 'switch', '-q', 'main')
    git(clone, 'branch', '-q', '-D', 'feature/HEAD')

    expect((await readTreePage(clone, 0, null)).commits.map(entry => entry.hash)).toEqual([only, first])
  })

  it('names the references a page was read with, never those of a page whose dates are read against now', async () => {
    const { clone } = await createClone()

    expect((await readTreePage(clone, 0, null)).version).toEqual(expect.any(String))
    expect((await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, since: '3.weeks.ago' })).version).toBeNull()
    expect((await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, until: '2020-12-31' })).version).toBeNull()
  })

  it('tells the history changed when the commit before a page is no longer the one read', async () => {
    const { clone } = await createClone()
    await commit(clone, 'a.txt', 'two\n', 'second')
    const page = await readTreePage(clone, 0, null, NO_TREE_FILTER, 1)
    await commit(clone, 'a.txt', 'three\n', 'third')
    expect(await readTreePage(clone, 1, page.commits[0].hash, NO_TREE_FILTER, 1)).toMatchObject({ commits: [], restart: true, end: false })
  })

  it('reads an empty history for a repository without commit', async () => {
    const empty = path.join(folder, 'empty')
    await fs.mkdir(empty)
    git(empty, 'init', '-q', '-b', 'main')
    expect(await readTreePage(empty, 0, null)).toMatchObject({ commits: [], restart: false, end: true })
  })
})

describe('filters of the history', () => {
  it('orders the history by branch or by commit date, each commit after its children either way', async () => {
    const repository = path.join(folder, 'dated')
    await fs.mkdir(repository)
    git(repository, 'init', '-q', '-b', 'main')
    const dated = (day: number, ...args: string[]): void => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
      const date = `2020-01-0${day}T12:00:00Z`
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', ...args], { cwd: repository, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
    }
    dated(1, 'commit', '-q', '--allow-empty', '-m', 'root')
    git(repository, 'switch', '-q', '-c', 'side')
    dated(2, 'commit', '-q', '--allow-empty', '-m', 'side one')
    git(repository, 'switch', '-q', 'main')
    dated(3, 'commit', '-q', '--allow-empty', '-m', 'main one')
    git(repository, 'switch', '-q', 'side')
    dated(4, 'commit', '-q', '--allow-empty', '-m', 'side two')
    git(repository, 'switch', '-q', 'main')
    dated(5, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
    const subjects = async (order: 'topo' | 'date'): Promise<string[]> => (await readTreePage(repository, 0, null, { ...NO_TREE_FILTER, order })).commits.map(entry => entry.subject)

    expect(await subjects('topo')).toEqual(['merge side', 'side two', 'side one', 'main one', 'root'])
    expect(await subjects('date')).toEqual(['merge side', 'side two', 'main one', 'side one', 'root'])
    const between = async (since: string | null, until: string | null): Promise<string[]> => (await readTreePage(repository, 0, null, { ...NO_TREE_FILTER, since, until })).commits.map(entry => entry.subject)
    expect(await between('2020-01-03', '2020-01-04')).toEqual(['side two', 'main one'])
    expect(await between(null, '2020-01-02')).toEqual(['side one', 'root'])
    expect(await between('2020-01-05', null)).toEqual(['merge side'])
    expect(await between('2020-01-03T11:59:00.000Z', '2020-01-04T12:01:00.000Z')).toEqual(['side two', 'main one'])
    expect(await between('2020-01-03T12:01:00.000Z', '2020-01-04T11:59:00Z')).toEqual([])
  })

  it('keeps every commit of a period, those behind an older commit included', async () => {
    const { clone } = await createClone()
    const dated = (date: string, subject: string): void => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', subject], { cwd: clone, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
    }
    git(clone, 'switch', '-q', '--orphan', 'dates')
    dated('2020-12-02T12:00:00Z', 'root')
    dated('2019-01-01T12:00:00Z', 'middle')
    dated('2020-12-10T12:00:00Z', 'tip')
    const page = await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, solo: { ...NO_REF_NAMES, local: ['dates'] }, since: '2020-12-01', until: '2020-12-31' })
    expect(page.commits.map(entry => entry.subject)).toEqual(['tip', 'root'])
  })

  it('leaves the commits of the default branch out of a branch shown alone, a tag of the same name aside, and keeps a hidden branch hidden when a tag shares its name', async () => {
    const { clone, first } = await createClone()
    const subjects = async (filter: Partial<GitTreeFilter>): Promise<string[]> => (await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, ...filter })).commits.map(entry => entry.subject)
    await commit(clone, 'm.txt', 'm\n', 'on main')
    git(clone, 'switch', '-q', '-c', 'topic')
    await commit(clone, 't.txt', 't\n', 'on topic')
    git(clone, 'tag', 'main', first)
    expect(await subjects({ solo: { ...NO_REF_NAMES, local: ['topic'] }, soloOwn: true })).toEqual(['on topic'])

    git(clone, 'tag', 'topic', first)
    expect(await subjects({ hidden: { ...NO_REF_NAMES, local: ['topic'], tag: ['topic'] } })).not.toContain('on topic')
  })

  it('keeps the commits of a message, an author, a path along its rewritten parents, a branch, a period, merges left out', async () => {
    const { clone, first } = await createClone()
    const subjects = async (filter: Partial<GitTreeFilter>): Promise<string[]> => (await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, ...filter })).commits.map(entry => entry.subject)
    git(clone, 'switch', '-q', '-c', 'side')
    await commit(clone, 'docs/b.md', 'b\n', 'Docs (b.md)')
    git(clone, 'switch', '-q', 'main')
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
    await fs.writeFile(path.join(clone, 'a.txt'), 'two\n')
    execFileSync('git', ['-c', 'user.name=Bob', '-c', 'user.email=bob@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-am', 'change a'], { cwd: clone, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
    git(clone, 'merge', '-q', '--no-ff', '--no-edit', 'side')

    expect(await subjects({ text: 'docs (B.MD)' })).toEqual(['Docs (b.md)'])
    expect(await subjects({ authors: ['BOB@example.dev'] })).toEqual(['change a'])
    expect(await subjects({ authors: ['bob@example'] })).toEqual([])
    expect(await subjects({ authors: ['bob@example.dev', 'test@example.dev'], noMerges: true })).toEqual(['Docs (b.md)', 'change a', 'first'])
    expect(await subjects({ noMerges: true })).toEqual(['Docs (b.md)', 'change a', 'first'])
    expect(await subjects({ firstParent: true, branches: 'head' })).toEqual([expect.stringMatching(/^Merge/), 'change a', 'first'])
    expect(await subjects({ firstParent: true })).toEqual([expect.stringMatching(/^Merge/), 'Docs (b.md)', 'change a', 'first'])
    expect(await subjects({ solo: { ...NO_REF_NAMES, local: ['side'] } })).toEqual(['Docs (b.md)', 'first'])
    expect(await subjects({ since: '1.day.ago' })).toHaveLength(4)
    const page = await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, path: 'a.txt' })
    expect(page.commits.map(entry => entry.subject)).toEqual(['change a', 'first'])
    expect(page.commits[0].parents).toEqual([first])
  })

  it('leaves out the commits only hidden references lead to, HEAD with its hidden branch, and shows only the references in solo', async () => {
    const { clone } = await createClone()
    const subjects = async (filter: Partial<GitTreeFilter>): Promise<string[]> => (await readTreePage(clone, 0, null, { ...NO_TREE_FILTER, ...filter })).commits.map(entry => entry.subject).sort()
    const names = (names: Partial<GitRefNames>): GitRefNames => ({ ...NO_REF_NAMES, ...names })
    git(clone, 'switch', '-q', '-c', 'side')
    await commit(clone, 'docs/b.md', 'b\n', 'Docs')
    git(clone, 'tag', 'v1')
    git(clone, 'switch', '-q', '-c', 'other', 'main')
    await commit(clone, 'c.txt', 'c\n', 'Other')

    expect(await subjects({})).toEqual(['Docs', 'Other', 'first'])
    expect(await subjects({ hidden: names({ local: ['side'] }) })).toEqual(['Docs', 'Other', 'first'])
    expect(await subjects({ hidden: names({ local: ['side'], tag: ['*'] }) })).toEqual(['Other', 'first'])
    expect(await subjects({ hidden: names({ local: ['other'] }) })).toEqual(['Docs', 'first'])
    expect(await subjects({ hidden: names({ local: ['*'], tag: ['v1'] }) })).toEqual(['first'])
    expect(await subjects({ solo: names({ local: ['side', 'gone'] }) })).toEqual(['Docs', 'first'])
    expect(await subjects({ branches: 'head', solo: names({ tag: ['v1'] }) })).toEqual(['Other', 'first'])
    expect(await subjects({ solo: names({ local: ['gone'] }) })).toEqual(['Docs', 'Other', 'first'])
    expect(await subjects({ solo: names({ local: ['side', 'other'] }), soloOwn: true })).toEqual(['Docs', 'Other'])
    expect(await subjects({ solo: names({ local: ['main'] }), soloOwn: true })).toEqual([])
    expect(await subjects({ branches: 'head', hidden: names({ local: ['other'] }) })).toEqual(['Other', 'first'])

    git(clone, 'push', '-q', 'origin', 'other')
    expect(await subjects({ hidden: names({ local: ['other'] }) })).toEqual(['Docs', 'Other', 'first'])
    expect(await subjects({ hidden: names({ local: ['other'], remote: ['origin/*'] }) })).toEqual(['Docs', 'first'])
    git(clone, 'switch', '-q', '--detach', 'other')
    expect(await subjects({ hidden: names({ local: ['*'], remote: ['*'], tag: ['*'] }) })).toEqual(['Other', 'first'])
  })

  it('lists the authors, the most frequent first, and the email the repository commits as', async () => {
    const { clone } = await createClone()
    git(clone, 'config', 'user.email', 'me@example.dev')
    expect(await listAuthors(clone)).toEqual({ authors: [{ name: 'Test', email: 'test@example.dev', commits: 1 }], me: 'me@example.dev' })
  })
})

describe('commits and their files', () => {
  it('finds a commit by its hash only, never by another name, and the start of a range', async () => {
    const { clone, first } = await createClone()
    expect(await resolveCommit(clone, first.slice(0, 7))).toBe(first)
    for (const name of ['HEAD', 'main', '--all', 'abc', `${first}^`, 'deadbeef']) {
      expect(await resolveCommit(clone, name)).toBeNull()
    }
    const empty = await emptyTree(clone)
    expect(await resolveBase(clone, empty)).toBe(empty)
    expect(await baseOf(clone, first)).toBe(empty)
  })

  it('counts the parents of a commit: none for a root commit, two for a merge', async () => {
    const { clone, first } = await createClone()
    expect(await countParents(clone, first)).toBe(0)
    git(clone, 'switch', '-q', '-c', 'side')
    git(clone, 'commit', '-q', '--allow-empty', '-m', 'side')
    git(clone, 'switch', '-q', '-')
    git(clone, 'commit', '-q', '--allow-empty', '-m', 'main')
    git(clone, 'merge', '-q', '--no-ff', '--no-edit', 'side')
    expect(await countParents(clone, git(clone, 'rev-parse', 'HEAD').trim())).toBe(2)
    expect(await countParents(clone, git(clone, 'rev-parse', 'HEAD~1').trim())).toBe(1)
  })

  it('reads a link named as an image in a commit as the path it leads to', async () => {
    const { clone } = await createClone()
    await fs.symlink('a.txt', path.join(clone, 'logo.png'))
    git(clone, 'add', 'logo.png')
    git(clone, 'commit', '-q', '-m', 'link')
    const tip = git(clone, 'rev-parse', 'HEAD')
    const base = git(clone, 'rev-parse', 'HEAD~1')
    const [file] = await listCommitFiles(clone, base, tip)
    expect(await readCommitDiff(clone, base, tip, file)).toEqual({ kind: 'text', before: '', after: 'a.txt' })
  })

  it('lists the files of a commit and of a range, and reads their diff, a rename from its former path', async () => {
    const { clone, first } = await createClone()
    const lines = Array.from({ length: 10 }, (_, index) => `line ${index}\n`).join('')
    const second = await commit(clone, 'b.txt', lines, 'second')
    git(clone, 'mv', 'b.txt', 'c.txt')
    await fs.appendFile(path.join(clone, 'c.txt'), 'more\n')
    await fs.writeFile(path.join(clone, 'bin'), Buffer.from([0, 1]))
    git(clone, 'add', '-A')
    git(clone, 'commit', '-q', '-m', 'third')
    const third = git(clone, 'rev-parse', 'HEAD')

    expect(await listCommitFiles(clone, await baseOf(clone, first), first)).toEqual([{ status: 'A', path: 'a.txt', from: null, additions: null, deletions: null }])
    const files = await listCommitFiles(clone, second, third)
    expect(files).toEqual([
      { status: 'A', path: 'bin', from: null, additions: null, deletions: null },
      { status: 'R', path: 'c.txt', from: 'b.txt', additions: null, deletions: null }
    ])
    expect(await readCommitDiff(clone, second, third, files[1])).toEqual({ kind: 'text', before: lines, after: `${lines}more\n` })
    expect(await readCommitDiff(clone, second, third, files[0])).toEqual({ kind: 'binary', beforeSize: null, afterSize: 2 })
    expect((await listCommitFiles(clone, first, third)).map(file => file.path)).toEqual(['bin', 'c.txt'])
  })

  it('reads the files and the diffs of a range again once a commit of it is replaced', async () => {
    const { clone, first } = await createClone()
    const second = await commit(clone, 'a.txt', 'two\n', 'second')
    const file = { status: 'M', path: 'a.txt', from: null, additions: null, deletions: null } as const
    expect((await listCommitFiles(clone, first, second)).map(entry => entry.path)).toEqual(['a.txt'])
    expect(await readCommitDiff(clone, first, second, file)).toMatchObject({ after: 'two\n' })

    git(clone, 'switch', '-q', '-c', 'replacement', first)
    await commit(clone, 'r.txt', 'r\n', 'replacement')
    const replacement = await commit(clone, 'a.txt', 'replaced\n', 'replacement')
    git(clone, 'switch', '-q', 'main')
    git(clone, 'replace', second, replacement)

    expect((await listCommitFiles(clone, first, second)).map(entry => entry.path)).toEqual(['a.txt', 'r.txt'])
    expect(await readCommitDiff(clone, first, second, file)).toMatchObject({ after: 'replaced\n' })
  })

  it('lists the files not tracked under a folder, never its ignored files, a nested repository as its folder', async () => {
    const { clone } = await createClone()
    await commit(clone, '.gitignore', '*.log\n', 'ignore')
    await fs.mkdir(path.join(clone, 'dir', 'nested'), { recursive: true })
    await fs.writeFile(path.join(clone, 'dir', 'one.txt'), 'x\n')
    await fs.writeFile(path.join(clone, 'dir', 'debug.log'), 'x\n')
    git(path.join(clone, 'dir', 'nested'), 'init', '-q')
    await commit(path.join(clone, 'dir', 'nested'), 'n.txt', 'n\n', 'nested')
    expect((await listUntracked(clone, 'dir/')).sort()).toEqual(['dir/nested/', 'dir/one.txt'])
  })
})

describe('push and pull ranges', () => {
  it('lists the commits a push sends and a pull brings, with the range from their common ancestor', async () => {
    const { clone, first } = await createClone()
    const other = path.join(folder, 'other')
    git(folder, 'clone', '-q', path.join(folder, 'remote.git'), other)
    const incoming = await commit(other, 'b.txt', 'b\n', 'incoming')
    git(other, 'push', '-q')
    const outgoing = await commit(clone, 'c.txt', 'c\n', 'outgoing')
    git(clone, 'fetch', '-q')

    expect(await readPushRange(clone, true)).toMatchObject({ commits: [{ hash: outgoing, subject: 'outgoing' }], more: false, base: first, tip: outgoing })
    expect(await readPullRange(clone)).toMatchObject({ commits: [{ hash: incoming, subject: 'incoming' }], more: false, base: first, tip: incoming })
  })

  it('lists for a branch following nothing the commits no remote branch has, from the parent of the oldest', async () => {
    const { clone, first } = await createClone()
    git(clone, 'switch', '-q', '-c', 'feat')
    const one = await commit(clone, 'f.txt', '1\n', 'one')
    const two = await commit(clone, 'f.txt', '2\n', 'two')
    expect(await readPushRange(clone, false)).toMatchObject({ commits: [{ hash: two }, { hash: one }], base: first, tip: two })
    git(clone, 'push', '-q', 'origin', 'feat')
    expect(await readPushRange(clone, false)).toEqual({ commits: [], more: false, base: null, tip: null })
  })

  it('reads commits with any message, subject and author kept apart', async () => {
    const { clone } = await createClone()
    await commit(clone, 'x.txt', 'x\n', 'subject with | and %x00 and "quotes"\n\nbody')
    expect((await readCommits(clone, ['-1']))[0]).toMatchObject({ subject: 'subject with | and %x00 and "quotes"', author: 'Test' })
  })
})

describe('the patch and the diff of a pull request', () => {
  /**
   * Pushes a pull request of two commits from another clone, under the reference GitLab keeps of it only.
   * @returns The clone that has not fetched it, the commit it starts from and its last commit.
   */
  async function createRequest (): Promise<{ clone: string, first: string, head: string }> {
    const { clone, first } = await createClone()
    const author = path.join(folder, 'author')
    git(folder, 'clone', '-q', path.join(folder, 'remote.git'), author)
    await commit(author, 'b.txt', 'two\n', 'add b')
    const head = await commit(author, 'a.txt', 'one\nmore\n', 'change a')
    git(author, 'push', '-q', 'origin', 'HEAD:refs/merge-requests/7/head')
    return { clone, first, head }
  }

  it('fetches the last commit by the reference of the forge, then writes each commit as a mail, the same whatever git is set to show', async () => {
    const { clone, first, head } = await createRequest()
    for (const [key, value] of [['diff.noprefix', 'true'], ['color.ui', 'always'], ['format.numbered', 'false'], ['format.subjectPrefix', 'RFC'], ['format.coverLetter', 'true'], ['format.to', 'someone@example.dev'], ['format.thread', 'shallow']]) {
      git(clone, 'config', key, value)
    }

    const patch = (await readRequestChanges(clone, 'patch', 'refs/merge-requests/7/head', first, head)).toString()

    expect(patch.match(/^Subject: .*$/gm)).toEqual(['Subject: [PATCH 1/2] add b', 'Subject: [PATCH 2/2] change a'])
    expect(patch).toContain('diff --git a/b.txt b/b.txt')
    expect(patch).not.toContain('\u001b[')
    expect(patch).not.toMatch(/^To: |^In-Reply-To: |\*\*\* SUBJECT HERE \*\*\*/m)
  })

  it('writes a binary file so that git applies it', async () => {
    const { clone, first } = await createClone()
    const author = path.join(folder, 'author')
    git(folder, 'clone', '-q', path.join(folder, 'remote.git'), author)
    const head = await commit(author, 'icon.bin', '\u0000\u0001\u0002binary', 'add icon')
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/3/head')

    for (const format of ['patch', 'diff'] as const) {
      expect((await readRequestChanges(clone, format, 'refs/pull/3/head', first, head)).toString()).toContain('GIT binary patch')
    }
  })

  it('writes the changes of the pull request from the commit they start from, a/ and b/ before the paths', async () => {
    const { clone, first, head } = await createRequest()
    git(clone, 'config', 'diff.noprefix', 'true')
    git(clone, 'config', 'color.ui', 'always')

    const diff = (await readRequestChanges(clone, 'diff', 'refs/merge-requests/7/head', first, head)).toString()

    expect(diff.match(/^diff --git .*$/gm)).toEqual(['diff --git a/a.txt b/a.txt', 'diff --git a/b.txt b/b.txt'])
    expect(diff).not.toContain('\u001b[')
  })

  it('refuses when the forge keeps no such reference', async () => {
    const { clone, first } = await createClone()

    await expect(readRequestChanges(clone, 'diff', 'refs/merge-requests/8/head', first, 'f'.repeat(40))).rejects.toThrow()
  })
})

describe('the history of a file', () => {
  it('follows a file through its renames, newest first, with what each commit did to it, whatever git is set to show', async () => {
    const { clone, first } = await createClone()
    const edited = await commit(clone, 'a.txt', 'one\ntwo\n', 'edit a')
    await fs.mkdir(path.join(clone, 'docs'))
    git(clone, 'mv', 'a.txt', 'docs/b.txt')
    git(clone, 'commit', '-q', '-m', 'move a')
    const moved = git(clone, 'rev-parse', 'HEAD')
    await commit(clone, 'other.txt', 'other\n', 'other file')
    git(clone, 'config', 'diff.relative', 'true')
    git(clone, 'config', 'log.showSignature', 'true')

    const head = git(clone, 'rev-parse', 'HEAD')
    const history = (await readFileHistory(clone, { revisions: [head], path: 'docs/b.txt', skip: 0 })).commits

    expect(history.map(entry => ({ hash: entry.hash, status: entry.status, path: entry.path, from: entry.from, additions: entry.additions, deletions: entry.deletions, subject: entry.subject, email: entry.email }))).toEqual([
      { hash: moved, status: 'R', path: 'docs/b.txt', from: 'a.txt', additions: 0, deletions: 0, subject: 'move a', email: 'test@example.dev' },
      { hash: edited, status: 'M', path: 'a.txt', from: null, additions: 1, deletions: 0, subject: 'edit a', email: 'test@example.dev' },
      { hash: first, status: 'A', path: 'a.txt', from: null, additions: 1, deletions: 0, subject: 'first', email: 'test@example.dev' }
    ])
  })

  it('reads the history by pages, tells a deletion and a binary file, and gives nothing for a path never tracked', async () => {
    const { clone } = await createClone()
    await commit(clone, 'icon.bin', '\u0000\u0001\u0002', 'add icon')
    await commit(clone, 'icon.bin', '\u0000\u0001\u0003', 'change icon')
    git(clone, 'rm', '-q', 'icon.bin')
    git(clone, 'commit', '-q', '-m', 'drop icon')
    const head = git(clone, 'rev-parse', 'HEAD')

    const firstPage = await readFileHistory(clone, { revisions: [head], path: 'icon.bin', skip: 0 }, 2)
    const secondPage = await readFileHistory(clone, firstPage.next!, 2)

    expect(firstPage.commits.map(entry => [entry.subject, entry.status, entry.additions, entry.deletions])).toEqual([['drop icon', 'D', null, null], ['change icon', 'M', null, null]])
    expect(firstPage.next).toEqual({ revisions: [head], path: 'icon.bin', skip: 2 })
    expect(secondPage).toEqual({ commits: [expect.objectContaining({ subject: 'add icon' })], next: null })
    expect(await readFileHistory(clone, { revisions: [head], path: 'never.txt', skip: 0 })).toEqual({ commits: [], next: null })
  })

  it('goes on past a rename from the page that ends on it, and from the page ending just before it', async () => {
    const { clone, first } = await createClone()
    await commit(clone, 'a.txt', 'one\ntwo\n', 'edit a')
    git(clone, 'mv', 'a.txt', 'b.txt')
    git(clone, 'commit', '-q', '-m', 'move a')
    const moved = git(clone, 'rev-parse', 'HEAD')
    await commit(clone, 'b.txt', 'one\ntwo\nthree\n', 'edit b')
    const head = git(clone, 'rev-parse', 'HEAD')

    const endingOnRename = await readFileHistory(clone, { revisions: [head], path: 'b.txt', skip: 0 }, 2)
    const afterRename = await readFileHistory(clone, endingOnRename.next!, 10)
    const endingBefore = await readFileHistory(clone, { revisions: [head], path: 'b.txt', skip: 0 }, 1)
    const rest = await readFileHistory(clone, endingBefore.next!, 10)

    expect(endingOnRename.commits.map(entry => [entry.subject, entry.status, entry.from])).toEqual([['edit b', 'M', null], ['move a', 'R', 'a.txt']])
    expect(endingOnRename.next).toEqual({ revisions: [git(clone, 'rev-parse', `${moved}^`)], path: 'a.txt', skip: 0 })
    expect(afterRename).toEqual({ commits: [expect.objectContaining({ subject: 'edit a' }), expect.objectContaining({ hash: first })], next: null })
    expect(rest.commits.map(entry => [entry.subject, entry.path])).toEqual([['move a', 'b.txt'], ['edit a', 'a.txt'], ['first', 'a.txt']])
  })

  it('goes on past a file deleted then added again, and keeps a merge changing the file, as git log --follow lists them', async () => {
    const { clone } = await createClone()
    git(clone, 'rm', '-q', 'a.txt')
    git(clone, 'commit', '-q', '-m', 'drop a')
    await commit(clone, 'a.txt', 'again\n', 'add a again')
    git(clone, 'switch', '-q', '-c', 'side')
    await commit(clone, 'a.txt', 'again\nside\n', 'side edit')
    git(clone, 'switch', '-q', 'main')
    await commit(clone, 'a.txt', 'main\nagain\n', 'main edit')
    git(clone, 'merge', '-q', '--no-ff', '--no-edit', 'side')
    await commit(clone, 'a.txt', 'main\nagain\nside\nmerged\n', 'merged edit')
    const head = git(clone, 'rev-parse', 'HEAD')
    const followed = git(clone, 'log', '--follow', '--format=%s', 'HEAD', '--', 'a.txt').split('\n')

    const history = await readFileHistory(clone, { revisions: [head], path: 'a.txt', skip: 0 })

    expect(history.next).toBeNull()
    expect(history.commits.map(entry => entry.subject).filter(subject => followed.includes(subject))).toEqual(followed)
    expect(history.commits.map(entry => entry.subject)).toEqual(expect.arrayContaining(['add a again', 'drop a', 'first']))
  })

  it('blames a file as a commit holds it, the lines changed on disk since left out', async () => {
    const { clone, first } = await createClone()
    const second = await commit(clone, 'a.txt', 'one\ntwo\n', 'add a line')
    await fs.writeFile(path.join(clone, 'a.txt'), 'changed\n')

    const blame = await readBlame(clone, 'a.txt', first)

    expect(blame.lines).toEqual([{ commit: first, text: 'one' }])
    expect((await readBlame(clone, 'a.txt', second)).lines.map(line => line.commit)).toEqual([first, second])
  })
})

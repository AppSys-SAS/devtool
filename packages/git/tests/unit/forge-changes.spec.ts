import { afterEach, describe, expect, it, vi } from 'vitest'
import { countPatchLines, readPages } from '../../src/forge.js'
import { github } from '../../src/github.js'
import { gitlab } from '../../src/gitlab.js'
import type { ForgeRepository } from '../../src/repository.js'
import { MAX_CHANGE_BYTES } from '../../src/status.js'

const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/shop', webUrl: 'https://github.com/acme/shop' }
const GITHUB_API = 'https://api.github.com/repos/acme/shop'
const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'acme/shop', webUrl: 'https://gitlab.example.dev/acme/shop' }
const GITLAB_API = 'https://gitlab.example.dev/api/v4/projects/acme%2Fshop'

/** A commit of a pull request, as the REST API of GitHub gives it. */
const GITHUB_COMMIT = {
  sha: 'c1',
  commit: { message: 'feat: login\n\nbody', author: { name: 'Ada', date: '2026-12-01T10:00:00Z' } },
  author: { login: 'ada' },
  parents: [{ sha: 'p0' }]
}

/** A file of a pull request, as the REST API of GitHub gives it, renamed and changed. */
const GITHUB_FILE = { sha: 'f', filename: 'src/new.ts', previous_filename: 'src/old.ts', status: 'renamed', additions: 3, deletions: 1, changes: 4, patch: '@@ -1 +1 @@' }

/**
 * Answers each address with a recorded answer, a missing one with 404, and keeps the requests sent.
 * @param answers The answers, by address.
 * @returns The requests sent, as method and address.
 */
function answer (answers: Record<string, unknown>): string[] {
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    requests.push(`${init.method ?? 'GET'} ${url}`)
    const found = answers[`${init.method ?? 'GET'} ${url}`] ?? answers[url]
    if (found === undefined) {
      return new Response('{"message":"Not Found"}', { status: 404 })
    }
    return found instanceof Response ? found : new Response(JSON.stringify(found), { status: 200 })
  }))
  return requests
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('reading lists page by page', () => {
  it('stops at the first page holding fewer entries than a page, and tells when the last page read was full', async () => {
    expect(await readPages(async page => (page === 1 ? Array.from({ length: 100 }, () => page) : [page]), 30)).toMatchObject({ full: false })
    const full = await readPages(async () => Array.from({ length: 100 }, () => 0), 2)
    expect(full).toMatchObject({ full: true })
    expect(full.entries).toHaveLength(200)
  })

  it('counts the lines a patch adds and removes', () => {
    expect(countPatchLines('@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d')).toEqual({ additions: 2, deletions: 1 })
  })
})

describe('the changes of a GitHub pull request', () => {
  it('reads its commits, its files from the common ancestor, and the commits compared', async () => {
    answer({
      [`${GITHUB_API}/pulls/7/commits?per_page=100&page=1`]: [GITHUB_COMMIT],
      [`${GITHUB_API}/pulls/7/files?per_page=100&page=1`]: [GITHUB_FILE],
      [`${GITHUB_API}/pulls/7`]: { base: { sha: 'tip-of-main' }, head: { sha: 'c1' } },
      [`${GITHUB_API}/compare/tip-of-main...c1?per_page=1`]: { merge_base_commit: { sha: 'ancestor' } }
    })
    expect(await github.pullRequestChanges(GITHUB, 'token', 7, null)).toEqual({
      commits: [{ hash: 'c1', parents: ['p0'], subject: 'feat: login', author: 'ada', date: Date.parse('2026-12-01T10:00:00Z') }],
      base: 'ancestor',
      head: 'c1',
      files: [{ status: 'R', path: 'src/new.ts', from: 'src/old.ts', additions: 3, deletions: 1 }],
      truncated: false
    })
  })

  it('reads the files of one of its commits from the commit, compared with its first parent, and refuses another commit', async () => {
    answer({
      [`${GITHUB_API}/pulls/7/commits?per_page=100&page=1`]: [GITHUB_COMMIT],
      [`${GITHUB_API}/commits/c1?per_page=100&page=1`]: { sha: 'c1', files: [{ ...GITHUB_FILE, status: 'added', previous_filename: undefined }] }
    })
    expect(await github.pullRequestChanges(GITHUB, null, 7, 'c1')).toMatchObject({ base: 'p0', head: 'c1', files: [{ status: 'A', path: 'src/new.ts', from: null }] })
    await expect(github.pullRequestChanges(GITHUB, null, 7, 'other')).rejects.toThrow('other is not a commit of #7')
  })

  it('reads a file of a commit in the object form, a large file without its content, a link as its target, a folder and a missing file', async () => {
    const contents = `${GITHUB_API}/contents/src/a%20b.ts?ref=c1`
    const requests = answer({ [contents]: { type: 'file', size: 4, encoding: 'base64', content: Buffer.from('abc\n').toString('base64') } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'bytes', bytes: Buffer.from('abc\n') })
    expect(requests).toEqual([`GET ${contents}`])

    answer({ [contents]: { type: 'file', size: MAX_CHANGE_BYTES + 1, encoding: 'none', content: '' } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'tooLarge', size: MAX_CHANGE_BYTES + 1 })
    answer({ [contents]: { type: 'symlink', size: 6, target: '../x' } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'bytes', bytes: Buffer.from('../x') })
    answer({ [contents]: { type: 'dir', size: 0, entries: [] } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'folder' })
    answer({})
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'absent' })
  })
})

describe('the changes of a GitLab merge request', () => {
  it('reads its commits oldest first, its diffs with the lines counted, and the commits compared from its refs', async () => {
    answer({
      [`${GITLAB_API}/merge_requests/7/commits?per_page=100&page=1`]: [
        { id: 'c2', title: 'second', author_name: 'Ada', committed_date: '2026-12-02T10:00:00Z', parent_ids: ['c1'] },
        { id: 'c1', title: 'first', author_name: 'Ada', committed_date: '2026-12-01T10:00:00Z', parent_ids: ['p0'] }
      ],
      [`${GITLAB_API}/merge_requests/7/diffs?per_page=100&page=1`]: [
        { old_path: 'a.ts', new_path: 'b.ts', diff: '@@ -1 +1,2 @@\n-x\n+y\n+z\n', new_file: false, renamed_file: true, deleted_file: false },
        { old_path: 'big.json', new_path: 'big.json', diff: '', new_file: false, renamed_file: false, deleted_file: false, too_large: true }
      ],
      [`${GITLAB_API}/merge_requests/7`]: { diff_refs: { base_sha: 'ancestor', head_sha: 'c2', start_sha: 'main' } }
    })
    expect(await gitlab.pullRequestChanges(GITLAB, 'token', 7, null)).toEqual({
      commits: [
        { hash: 'c1', parents: ['p0'], subject: 'first', author: 'Ada', date: Date.parse('2026-12-01T10:00:00Z') },
        { hash: 'c2', parents: ['c1'], subject: 'second', author: 'Ada', date: Date.parse('2026-12-02T10:00:00Z') }
      ],
      base: 'ancestor',
      head: 'c2',
      files: [
        { status: 'R', path: 'b.ts', from: 'a.ts', additions: 2, deletions: 1 },
        { status: 'M', path: 'big.json', from: null, additions: null, deletions: null }
      ],
      truncated: false
    })
  })

  it('reads a file of a commit after its size, never the content of a file over the limit', async () => {
    const file = `${GITLAB_API}/repository/files/src%2Fa.ts`
    const requests = answer({
      [`HEAD ${file}?ref=c1`]: new Response(null, { status: 200, headers: { 'X-Gitlab-Size': '4' } }),
      [`${file}/raw?ref=c1`]: new Response('abc\n', { status: 200 })
    })
    expect(await gitlab.fileSide(GITLAB, 'token', 'c1', 'src/a.ts')).toEqual({ kind: 'bytes', bytes: Buffer.from('abc\n') })
    expect(requests).toEqual([`HEAD ${file}?ref=c1`, `GET ${file}/raw?ref=c1`])

    const large = answer({ [`HEAD ${file}?ref=c1`]: new Response(null, { status: 200, headers: { 'X-Gitlab-Size': String(MAX_CHANGE_BYTES + 1) } }) })
    expect(await gitlab.fileSide(GITLAB, 'token', 'c1', 'src/a.ts')).toEqual({ kind: 'tooLarge', size: MAX_CHANGE_BYTES + 1 })
    expect(large).toHaveLength(1)
    answer({})
    expect(await gitlab.fileSide(GITLAB, 'token', 'c1', 'src/a.ts')).toEqual({ kind: 'absent' })
  })
})

describe('the branches a forge protects', () => {
  it('reads the protected branches of GitHub and the rules of GitLab, patterns included', async () => {
    const requests = answer({
      [`${GITHUB_API}/branches?protected=true&per_page=100&page=1`]: [{ name: 'main' }, { name: 'release/1.0' }],
      [`${GITLAB_API}/protected_branches?per_page=100&page=1`]: [{ name: 'main' }, { name: 'release/*' }]
    })
    expect(await github.protectedBranches(GITHUB, 'token')).toEqual(['main', 'release/1.0'])
    expect(await gitlab.protectedBranches(GITLAB, 'token')).toEqual(['main', 'release/*'])
    expect(requests).toHaveLength(2)
  })
})

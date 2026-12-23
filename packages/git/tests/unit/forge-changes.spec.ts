import { afterEach, describe, expect, it, vi } from 'vitest'
import { countPatchLines, forgeFile, patchLines, readPages } from '../../src/forge/forge.js'
import { github } from '../../src/forge/github/github.js'
import { gitlab } from '../../src/forge/gitlab/gitlab.js'
import type { ForgeRepository } from '../../src/repository.js'
import { MAX_CHANGE_BYTES } from '../../src/status.js'

const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/shop', webUrl: 'https://github.com/acme/shop' }
const GITHUB_API = 'https://api.github.com/repos/acme/shop'
const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'acme/shop', webUrl: 'https://gitlab.example.dev/acme/shop' }
const GITLAB_API = 'https://gitlab.example.dev/api/v4/projects/acme%2Fshop'

/** A commit of a pull request, as the REST API of GitHub gives it. */
const GITHUB_COMMIT = {
  sha: 'c1',
  html_url: 'https://github.com/acme/shop/commit/c1',
  commit: { message: 'feat: login\n\nbody\n', author: { name: 'Ada', email: 'ada@example.dev', date: '2026-12-01T10:00:00Z' }, verification: { verified: true, reason: 'valid' } },
  author: { login: 'ada', avatar_url: 'https://avatars.example.dev/ada' },
  parents: [{ sha: 'p0' }]
}

/** Matches the fingerprint of the changes of a file, a SHA-1 in hexadecimal. */
const FINGERPRINT: unknown = expect.stringMatching(/^[\da-f]{40}$/)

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

  it('gives a file a fingerprint that changes when its changes do, from its counts when the forge leaves its patch out', () => {
    const change = { status: 'M', path: 'a.ts', from: null, additions: 1, deletions: 1 }
    const print = (patch: string | null, changes = change): string => forgeFile(changes, patch, null, null).fingerprint

    expect(print('@@ -1 +1 @@\n-x\n+y')).toBe(print('@@ -1 +1 @@\n-x\n+y'))
    expect(print('@@ -1 +1 @@\n-x\n+z')).not.toBe(print('@@ -1 +1 @@\n-x\n+y'))
    expect(print('@@ -1 +1 @@\n-x\n+y', { ...change, path: 'b.ts' })).not.toBe(print('@@ -1 +1 @@\n-x\n+y'))
    expect(print(null)).toBe(print(''))
    expect(print(null, { ...change, additions: 2 })).not.toBe(print(null))
  })

  it('counts the lines a patch adds and removes', () => {
    expect(countPatchLines('@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d')).toEqual({ additions: 2, deletions: 1 })
  })

  it('gives the lines of each version the blocks of a patch show, none without a patch', () => {
    const patch = '@@ -123,18 +123,62 @@ mail:\n context\n@@ -256,6 +300,42 @@ geoip:\n x\n@@ -0,0 +1 @@\n+new\n@@ -7 +0,0 @@\n-gone'
    expect(patchLines(patch)).toEqual({ old: [[123, 140], [256, 261], [7, 7]], new: [[123, 184], [300, 341], [1, 1]] })
    expect(patchLines(null)).toEqual({ old: [], new: [] })
    expect(patchLines('Binary files differ')).toEqual({ old: [], new: [] })
  })
})

describe('the changes of a GitHub pull request', () => {
  it('reads its commits, its files from the common ancestor, and the commits compared', async () => {
    answer({
      [`${GITHUB_API}/pulls/7/commits?per_page=100&page=1`]: [GITHUB_COMMIT, { ...GITHUB_COMMIT, sha: 'c2', html_url: undefined, author: null, commit: { ...GITHUB_COMMIT.commit, message: 'fix: typo', verification: { verified: false, reason: 'unsigned' } }, parents: [{ sha: 'c1' }] }],
      [`${GITHUB_API}/pulls/7/files?per_page=100&page=1`]: [GITHUB_FILE],
      [`${GITHUB_API}/pulls/7`]: { base: { sha: 'tip-of-main' }, head: { sha: 'c2' } },
      [`${GITHUB_API}/compare/tip-of-main...c2?per_page=1`]: { merge_base_commit: { sha: 'ancestor' } },
      'POST https://api.github.com/graphql': {
        data: {
          viewer: { login: 'ada' },
          repository: {
            item: {
              commits: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ commit: { oid: 'c1', statusCheckRollup: { state: 'FAILURE' } } }, { commit: { oid: 'c2', statusCheckRollup: null } }] },
              files: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ path: 'src/new.ts', viewerViewedState: 'DISMISSED' }] }
            }
          }
        }
      }
    })
    expect(await github.pullRequestChanges(GITHUB, 'token', 7, null)).toEqual({
      commits: [
        { hash: 'c1', parents: ['p0'], subject: 'feat: login', author: 'ada', email: 'ada@example.dev', date: Date.parse('2026-12-01T10:00:00Z'), body: 'body', avatarUrl: 'https://avatars.example.dev/ada', username: 'ada', url: 'https://github.com/acme/shop/commit/c1', verified: true, checks: 'failure' },
        { hash: 'c2', parents: ['c1'], subject: 'fix: typo', author: 'Ada', email: 'ada@example.dev', date: Date.parse('2026-12-01T10:00:00Z'), body: '', avatarUrl: null, username: null, url: null, verified: null, checks: null }
      ],
      base: 'ancestor',
      head: 'c2',
      files: [{ status: 'R', path: 'src/new.ts', from: 'src/old.ts', additions: 3, deletions: 1, fingerprint: FINGERPRINT, viewed: 'changed', commentLines: { old: [[1, 1]], new: [[1, 1]] } }],
      truncated: false
    })
  })

  it('reads one commit of a repository from the start of its hash, on GitHub and on GitLab', async () => {
    answer({
      [`${GITHUB_API}/commits/1a2b3c4`]: GITHUB_COMMIT,
      [`${GITLAB_API}/repository/commits/1a2b3c4`]: { id: 'c1', title: 'first', author_name: 'Ada', committed_date: '2026-12-01T10:00:00Z' }
    })
    expect(await github.commit(GITHUB, 'token', '1a2b3c4')).toMatchObject({ hash: 'c1', subject: 'feat: login', author: 'ada' })
    expect(await gitlab.commit(GITLAB, 'token', '1a2b3c4')).toMatchObject({ hash: 'c1', subject: 'first', author: 'Ada' })
  })

  it('reads the commits without their checks without a token, which the GraphQL API of GitHub requires', async () => {
    const requests = answer({
      [`${GITHUB_API}/pulls/7/commits?per_page=100&page=1`]: [GITHUB_COMMIT],
      [`${GITHUB_API}/pulls/7/files?per_page=100&page=1`]: [GITHUB_FILE],
      [`${GITHUB_API}/pulls/7`]: { base: { sha: 'tip-of-main' }, head: { sha: 'c1' } },
      [`${GITHUB_API}/compare/tip-of-main...c1?per_page=1`]: { merge_base_commit: { sha: 'ancestor' } }
    })

    expect(await github.pullRequestChanges(GITHUB, null, 7, null)).toMatchObject({ commits: [{ hash: 'c1', verified: true, checks: null }], head: 'c1' })
    expect(requests.some(request => request.endsWith('/graphql'))).toBe(false)
  })

  it('reads the files changed from a commit to another, compared with their merge base, and refuses a version', async () => {
    const requests = answer({
      [`${GITHUB_API}/pulls/7/commits?per_page=100&page=1`]: [GITHUB_COMMIT],
      [`${GITHUB_API}/compare/p0...c1?per_page=1`]: { merge_base_commit: { sha: 'p0' } },
      [`${GITHUB_API}/compare/p0...c1?per_page=100&page=1`]: { files: [{ ...GITHUB_FILE, status: 'added', previous_filename: undefined }] }
    })
    expect(await github.pullRequestChanges(GITHUB, null, 7, { type: 'range', from: 'p0', to: 'c1' })).toMatchObject({ base: 'p0', head: 'c1', files: [{ status: 'A', path: 'src/new.ts', from: null }], commits: [{ hash: 'c1', checks: null }] })
    expect(requests.some(request => request.endsWith('/graphql'))).toBe(false)
    await expect(github.pullRequestChanges(GITHUB, null, 7, { type: 'version', version: '3', from: null })).rejects.toThrow('GitHub keeps no versions')
  })

  it('reads a file of a commit in the object form, a large file without its content, a link as its target, a folder and a missing file', async () => {
    const contents = `${GITHUB_API}/contents/src/a%20b.ts?ref=c1`
    const requests = answer({ [contents]: { type: 'file', size: 4, encoding: 'base64', content: Buffer.from('abc\n').toString('base64') } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'bytes', bytes: Buffer.from('abc\n') })
    expect(requests).toEqual([`GET ${contents}`])

    answer({ [contents]: { type: 'file', size: MAX_CHANGE_BYTES + 1, encoding: 'none', content: '' } })
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'tooLarge', size: MAX_CHANGE_BYTES + 1 })
    const accepted: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
      const accept = new Headers(init.headers).get('Accept') ?? ''
      accepted.push(accept)
      return accept.includes('raw')
        ? new Response('large\n', { status: 200 })
        : new Response(JSON.stringify({ type: 'file', size: 2 * 1024 * 1024, encoding: 'none', content: '' }), { status: 200 })
    }))
    expect(await github.fileSide(GITHUB, 'token', 'c1', 'src/a b.ts')).toEqual({ kind: 'bytes', bytes: Buffer.from('large\n') })
    expect(accepted).toEqual(['application/vnd.github.object+json', 'application/vnd.github.raw+json'])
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
        { id: 'c2', title: 'second', message: 'second\n\n  indented body\n\n', author_name: 'Ada', author_email: 'ada@example.dev', committed_date: '2026-12-02T10:00:00Z', parent_ids: ['c1'], web_url: 'https://gitlab.example.dev/acme/shop/-/commit/c2' },
        { id: 'c1', title: 'first', author_name: 'Ada', committed_date: '2026-12-01T10:00:00Z', parent_ids: ['p0'] }
      ],
      'POST https://gitlab.example.dev/api/graphql': {
        data: {
          project: {
            mergeRequest: {
              commits: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  { sha: 'c2', author: { username: 'ada', avatarUrl: '/uploads/ada.png' }, signature: { verificationStatus: 'VERIFIED_SYSTEM' }, pipelines: { nodes: [{ status: 'RUNNING' }] } },
                  { sha: 'c1', author: null, signature: { verificationStatus: 'UNVERIFIED' }, pipelines: { nodes: [] } }
                ]
              }
            }
          }
        }
      },
      [`${GITLAB_API}/merge_requests/7/diffs?per_page=100&page=1`]: [
        { old_path: 'a.ts', new_path: 'b.ts', diff: '@@ -1 +1,2 @@\n-x\n+y\n+z\n', new_file: false, renamed_file: true, deleted_file: false },
        { old_path: 'big.json', new_path: 'big.json', diff: '', new_file: false, renamed_file: false, deleted_file: false, too_large: true }
      ],
      [`${GITLAB_API}/merge_requests/7`]: { diff_refs: { base_sha: 'ancestor', head_sha: 'c2', start_sha: 'main' } }
    })
    expect(await gitlab.pullRequestChanges(GITLAB, 'token', 7, null)).toEqual({
      commits: [
        { hash: 'c1', parents: ['p0'], subject: 'first', author: 'Ada', email: '', date: Date.parse('2026-12-01T10:00:00Z'), body: '', avatarUrl: null, username: null, url: null, verified: false, checks: null },
        { hash: 'c2', parents: ['c1'], subject: 'second', author: 'Ada', email: 'ada@example.dev', date: Date.parse('2026-12-02T10:00:00Z'), body: '  indented body', avatarUrl: 'https://gitlab.example.dev/uploads/ada.png', username: 'ada', url: 'https://gitlab.example.dev/acme/shop/-/commit/c2', verified: true, checks: 'running' }
      ],
      base: 'ancestor',
      head: 'c2',
      files: [
        { status: 'R', path: 'b.ts', from: 'a.ts', additions: 2, deletions: 1, fingerprint: FINGERPRINT, viewed: null, commentLines: null },
        { status: 'M', path: 'big.json', from: null, additions: null, deletions: null, fingerprint: FINGERPRINT, viewed: null, commentLines: null }
      ],
      truncated: false
    })
  })

  it('reads the files changed from a commit to another, and those of a version against its base or against a commit', async () => {
    const commits = `${GITLAB_API}/merge_requests/7/commits?per_page=100&page=1`
    const diffs = [{ old_path: 'a.ts', new_path: 'a.ts', diff: '@@ -1 +1 @@\n-x\n+y\n', new_file: false, renamed_file: false, deleted_file: false }]
    const requests = answer({
      [commits]: [],
      [`${GITLAB_API}/repository/compare?from=p0&to=c2&straight=true`]: { diffs },
      [`${GITLAB_API}/merge_requests/7/versions/50`]: { head_commit_sha: 'v50', base_commit_sha: 'base' },
      [`${GITLAB_API}/repository/compare?from=base&to=v50&straight=true`]: { diffs },
      [`${GITLAB_API}/repository/compare?from=s49&to=v50&straight=true`]: { diffs: [] }
    })

    expect(await gitlab.pullRequestChanges(GITLAB, 'token', 7, { type: 'range', from: 'p0', to: 'c2' })).toEqual({
      commits: [],
      base: 'p0',
      head: 'c2',
      files: [{ status: 'M', path: 'a.ts', from: null, additions: 1, deletions: 1, fingerprint: FINGERPRINT, viewed: null, commentLines: null }],
      truncated: false
    })
    expect(await gitlab.pullRequestChanges(GITLAB, 'token', 7, { type: 'version', version: '50', from: null })).toMatchObject({ base: 'base', head: 'v50', files: [{ path: 'a.ts' }] })
    expect(await gitlab.pullRequestChanges(GITLAB, 'token', 7, { type: 'version', version: '50', from: 's49' })).toMatchObject({ base: 's49', head: 'v50', files: [] })
    expect(requests.filter(request => !request.endsWith(commits))).toEqual([
      `GET ${GITLAB_API}/repository/compare?from=p0&to=c2&straight=true`,
      `GET ${GITLAB_API}/merge_requests/7/versions/50`,
      `GET ${GITLAB_API}/repository/compare?from=base&to=v50&straight=true`,
      `GET ${GITLAB_API}/merge_requests/7/versions/50`,
      `GET ${GITLAB_API}/repository/compare?from=s49&to=v50&straight=true`
    ])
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

describe('the persons the authors are', () => {
  it('finds them among the commits GitHub lists, by email whatever its case, until each is found, a robot without its username', async () => {
    const page = (from: number): unknown[] => Array.from({ length: 100 }, (_, index) => ({ commit: { author: { email: `dev${from + index}@example.dev` } }, author: index % 2 ? null : { login: `dev${from + index}`, avatar_url: `https://avatars.example.dev/${from + index}`, type: 'User' } }))
    const requests = answer({
      [`${GITHUB_API}/commits?per_page=100&page=1`]: page(0),
      [`${GITHUB_API}/commits?per_page=100&page=2`]: [
        { commit: { author: { email: 'Ada@Example.dev' } }, author: { login: 'ada', avatar_url: 'https://avatars.example.dev/ada', type: 'User' } },
        { commit: { author: { email: 'robot@example.dev' } }, author: { login: 'robot[bot]', avatar_url: 'https://avatars.example.dev/robot', type: 'Bot' } },
        { commit: { author: { email: 'empty@example.dev' } }, author: {} }
      ]
    })
    const found = await github.avatars(GITHUB, 'token', ['ada@example.dev', 'DEV2@example.dev', 'dev1@example.dev', 'nobody@example.dev'].map(email => ({ email, name: '' })))
    expect(found).toMatchObject({
      'ada@example.dev': { url: 'https://avatars.example.dev/ada', username: 'ada' },
      'robot@example.dev': { url: 'https://avatars.example.dev/robot', username: null },
      'empty@example.dev': null,
      'dev2@example.dev': { url: 'https://avatars.example.dev/2', username: 'dev2' },
      'dev1@example.dev': null,
      'nobody@example.dev': null,
      'dev98@example.dev': { url: 'https://avatars.example.dev/98', username: 'dev98' }
    })
    expect(Object.keys(found)).toHaveLength(104)
    expect(requests).toHaveLength(2)
    const once = answer({ [`${GITHUB_API}/commits?per_page=100&page=1`]: page(0) })
    expect(await github.avatars(GITHUB, 'token', [{ email: 'dev0@example.dev', name: '' }])).toMatchObject({ 'dev0@example.dev': { url: 'https://avatars.example.dev/0', username: 'dev0' } })
    expect(once).toHaveLength(1)
  })

  it('finds them among the members of the GitLab project, by the username of an email of its host or of GitLab, else by a name no two members share, whatever its accents and case', async () => {
    answer({
      [`${GITLAB_API}/members/all?per_page=100&page=1`]: [
        { username: 'ada.lovelace', name: 'Ada L.', avatar_url: 'https://gitlab.example.dev/uploads/ada.png' },
        { username: 'bmartin', name: 'Bérénice Martin', avatar_url: 'https://gitlab.example.dev/uploads/bm.png' },
        { username: 'noimage', name: 'No Image', avatar_url: null },
        { username: 'john', name: 'John Doe', avatar_url: 'https://gitlab.example.dev/uploads/john.png' },
        { username: 'jean1', name: 'Jean Martin', avatar_url: 'https://gitlab.example.dev/uploads/jean1.png' },
        { username: 'jean2', name: 'Jean Martin', avatar_url: 'https://gitlab.example.dev/uploads/jean2.png' },
        { username: 'blank', name: ' ', avatar_url: 'https://gitlab.example.dev/uploads/blank.png' },
        { username: 'francois-frederic.lang', name: 'François-Frédéric Lang', avatar_url: 'https://gitlab.example.dev/uploads/ffl.png' }
      ]
    })
    expect(await gitlab.avatars(GITLAB, 'token', [
      { email: 'francois-frederic.lang@example.dev', name: 'francois lang' },
      { email: 'john@example.dev', name: 'Johnny' },
      { email: '7-outsider@users.noreply.gitlab.example.dev', name: 'Bérénice Martin' }
    ])).toEqual({ 'francois-frederic.lang@example.dev': { url: 'https://gitlab.example.dev/uploads/ffl.png', username: 'francois-frederic.lang' }, 'john@example.dev': null, '7-outsider@users.noreply.gitlab.example.dev': null })
    expect(await gitlab.avatars(GITLAB, 'token', [
      { email: 'ada.lovelace@mail.gitlab.example.dev', name: '' },
      { email: 'ada.lovelace@example.dev', name: '' },
      { email: '12-john@users.noreply.github.com', name: '' },
      { email: 'someone@gmail.com', name: '' }
    ])).toEqual({
      'ada.lovelace@mail.gitlab.example.dev': { url: 'https://gitlab.example.dev/uploads/ada.png', username: 'ada.lovelace' },
      'ada.lovelace@example.dev': null,
      '12-john@users.noreply.github.com': null,
      'someone@gmail.com': null
    })
    expect(await gitlab.avatars(GITLAB, 'token', [
      { email: 'Ada.Lovelace@gitlab.example.dev', name: 'Ada' },
      { email: 'berenice@example.dev', name: 'berenice  MARTIN' },
      { email: 'noimage@example.dev', name: 'No Image' },
      { email: 'nobody@example.dev', name: 'Nobody' },
      { email: 'john@gmail.com', name: 'Johnny' },
      { email: '12-john@users.noreply.gitlab.example.dev', name: 'Johnny' },
      { email: 'jm@gmail.com', name: 'Jean Martin' }
    ])).toEqual({
      'ada.lovelace@gitlab.example.dev': { url: 'https://gitlab.example.dev/uploads/ada.png', username: 'ada.lovelace' },
      'berenice@example.dev': { url: 'https://gitlab.example.dev/uploads/bm.png', username: 'bmartin' },
      'noimage@example.dev': { url: null, username: 'noimage' },
      'nobody@example.dev': null,
      'john@gmail.com': null,
      '12-john@users.noreply.gitlab.example.dev': { url: 'https://gitlab.example.dev/uploads/john.png', username: 'john' },
      'jm@gmail.com': null
    })
    const british: ForgeRepository = { host: 'gitlab.example.co.uk', path: 'acme/shop', webUrl: 'https://gitlab.example.co.uk/acme/shop' }
    answer({ 'https://gitlab.example.co.uk/api/v4/projects/acme%2Fshop/members/all?per_page=100&page=1': [{ username: 'john', name: 'John Doe', avatar_url: 'https://gitlab.example.co.uk/uploads/john.png' }] })
    expect(await gitlab.avatars(british, 'token', [{ email: 'john@other.co.uk', name: '' }, { email: 'john@example.co.uk', name: '' }, { email: 'john@gitlab.example.co.uk', name: '' }])).toEqual({
      'john@other.co.uk': null,
      'john@example.co.uk': null,
      'john@gitlab.example.co.uk': { url: 'https://gitlab.example.co.uk/uploads/john.png', username: 'john' }
    })
    answer({ [`${GITLAB_API}/members/all?per_page=100&page=1`]: new Response('{"message":"refused"}', { status: 429 }) })
    await expect(gitlab.avatars(GITLAB, 'token', [{ email: 'ada@example.dev', name: 'Ada' }])).rejects.toMatchObject({ status: 429 })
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

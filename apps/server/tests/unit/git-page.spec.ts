import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitActionRequest, GitActionState, GitRequestDownloadRequest, GitAvatar, GitAvatarAuthor, GitLineChange, GitOptimizeOption, GitOrdering, GitRefNames, GitRepositoriesPayload, GitRepositorySetting, RuntimeConfig } from '@appsys-sas/devtool-shared'
import { isUncommittedHash, NO_REF_NAMES, NO_TREE_FILTER } from '@appsys-sas/devtool-shared'
import { GitMediaShelf } from '../../src/git-media.js'
import { DevtoolGitPage } from '../../src/git-page.js'

let folder: string
/** The pages created by a test, their watching stopped once it ends. */
const pages: DevtoolGitPage[] = []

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
 * Builds a change of a diff as the diff editor gives it.
 * @param originalStart The first line it replaces, or the line it adds after.
 * @param originalEnd The last line it replaces, 0 when it only adds lines.
 * @param modifiedStart The first line it puts, or the line it removes after.
 * @param modifiedEnd The last line it puts, 0 when it only removes lines.
 * @returns The change.
 */
function lineChange (originalStart: number, originalEnd: number, modifiedStart: number, modifiedEnd: number): GitLineChange {
  return { originalStartLineNumber: originalStart, originalEndLineNumber: originalEnd, modifiedStartLineNumber: modifiedStart, modifiedEndLineNumber: modifiedEnd }
}

/**
 * Creates a repository holding `a.txt` committed on `main`.
 * @param name The name of its folder.
 * @returns Its folder.
 */
async function createRepository (name: string): Promise<string> {
  const repository = path.join(folder, name)
  await fs.mkdir(repository)
  git(repository, 'init', '-q', '-b', 'main')
  await fs.writeFile(path.join(repository, 'a.txt'), 'one\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '-q', '-m', 'first')
  return repository
}

/**
 * Creates the Git page over repositories of `adt.git.repositories`, keeping what it sends to the pages.
 * @param repositories The repositories.
 * @param forgeProtected The branches the forge protects.
 * @param forgeAvatars Finds the persons of the forge the authors are.
 * @param ordering How `adt.git` orders and groups the repositories, as configured by default when left out.
 * @returns The page and what it sent.
 */
function createPage (
  repositories: Partial<GitRepositorySetting>[],
  forgeProtected: string[] = [],
  forgeAvatars: (key: string, authors: readonly GitAvatarAuthor[]) => Promise<Record<string, GitAvatar | null>> = async () => ({}),
  ordering: Partial<GitOrdering> = {}
): { page: DevtoolGitPage, published: GitRepositoriesPayload[] } {
  const config = {
    adt: { sidebar: { git: true }, git: { repositories: repositories.map(entry => ({ integrations: [], restore: null, path: '', ...entry })), ignore: [], list: null, conflictPrompt: 'Fix the %{ADT:OPERATION} on %{ADT:BRANCH}:\n%{ADT:FILES}', sort: 'config', order: [], groups: [], ...ordering } },
    projects: {}
  } as unknown as RuntimeConfig
  const published: GitRepositoriesPayload[] = []
  const page = new DevtoolGitPage({
    config: () => config,
    publish: async payload => {
      published.push(payload)
    },
    forgeProtected: async () => forgeProtected,
    forgeAvatars,
    media: new GitMediaShelf()
  })
  pages.push(page)
  return { page, published }
}

/** Where a command started from the page shows: the main working tree, or a tab. */
type Place = 'checkout' | 'branches' | 'stash'

/**
 * Gives the command started from the page in the main working tree of a repository, or from one of its tabs, as read
 * now.
 * @param page The page.
 * @param id The identifier of the repository.
 * @param place Where the command shows.
 * @returns The command, null when there is none.
 */
async function actionOf (page: DevtoolGitPage, id: string, place: Place = 'checkout'): Promise<GitActionState | null> {
  const repository = (await page.repositories()).repositories.find(candidate => candidate.id === id)
  return (place === 'branches' ? repository?.branchAction : place === 'stash' ? repository?.stashAction : repository?.checkouts[0]?.action) ?? null
}

/**
 * Waits for the command started in the main working tree of a repository, or from one of its tabs, to end.
 * @param page The page.
 * @param id The identifier of the repository.
 * @param place Where the command shows.
 * @returns The command, ended.
 */
async function ended (page: DevtoolGitPage, id: string, place: Place = 'checkout'): Promise<GitActionState> {
  let action: GitActionState | null = null
  await vi.waitFor(async () => {
    action = await actionOf(page, id, place)
    expect(action?.status).not.toBe('running')
  }, { timeout: 10000 })
  return action!
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'git-page-spec-')))
  const config = path.join(folder, 'gitconfig')
  await fs.writeFile(config, '[user]\n\tname = Test\n\temail = test@example.dev\n[commit]\n\tgpgsign = false\n')
  vi.stubEnv('GIT_CONFIG_GLOBAL', config)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
})

afterEach(async () => {
  await Promise.all(pages.splice(0).map(async page => page.close()))
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('the repositories of the Git page', () => {
  it('reads each repository with its checkouts, a missing one kept with its restore, a broken one with its error', async () => {
    const shop = await createRepository('shop')
    git(shop, 'worktree', 'add', '-q', '-b', 'feat', path.join(shop, '.worktrees', 'feat'))
    const broken = await createRepository('broken')
    await fs.writeFile(path.join(broken, '.git', 'HEAD'), 'garbage\n')
    const missing = path.join(folder, 'missing')
    const { page } = createPage([{ path: shop }, { path: path.join(shop, '.worktrees', 'feat') }, { path: missing, restore: { name: 'Clone', args: ['git', 'clone', 'x', '%{ADT:PATH}'] } }, { path: broken }])

    const { repositories } = await page.repositories()
    const read = repositories.find(repository => repository.path === shop)
    expect(read).toMatchObject({ id: 'shop', name: 'shop', missing: false, error: null })
    expect(read?.checkouts.map(checkout => [checkout.main, checkout.branch])).toEqual([[true, 'main'], [false, 'feat']])
    expect(repositories.filter(repository => repository.path === shop)).toHaveLength(1)
    expect(repositories.find(repository => repository.path === missing)).toMatchObject({ missing: true, restore: { name: 'Clone' }, checkouts: [], error: null })
    expect(repositories.find(repository => repository.path === broken)).toMatchObject({ missing: false, checkouts: [], error: `${broken} is not in a git repository` })
  })

  it('reads again only the repository changed, the others kept as read last', async () => {
    const shop = await createRepository('shop')
    const tools = await createRepository('tools')
    const { page } = createPage([{ path: shop }, { path: tools }])
    const before = await page.repositories()
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    await fs.writeFile(path.join(tools, 'a.txt'), 'two\n')
    const after = await page.repositoryChanged('shop')
    expect(after.repositories.find(repository => repository.id === 'shop')?.checkouts[0].changes).toEqual([{ status: ' M', path: 'a.txt', from: null, folder: false }])
    expect(after.repositories.find(repository => repository.id === 'tools')).toBe(before.repositories.find(repository => repository.id === 'tools'))
  })

  it('reads again only the checkout changed, the other checkouts and repositories kept as read last', async () => {
    const shop = await createRepository('shop')
    const feat = path.join(shop, '.worktrees', 'feat')
    git(shop, 'worktree', 'add', '-q', '-b', 'feat', feat)
    const tools = await createRepository('tools')
    const { page } = createPage([{ path: shop }, { path: tools }])
    const before = await page.repositories()
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    await fs.writeFile(path.join(feat, 'a.txt'), 'two\n')
    const after = await page.checkoutChanged('shop', feat)
    const checkouts = after.repositories.find(repository => repository.id === 'shop')?.checkouts
    expect(checkouts?.map(checkout => checkout.changes.some(change => change.path === 'a.txt'))).toEqual([false, true])
    expect(checkouts?.[0]).toBe(before.repositories.find(repository => repository.id === 'shop')?.checkouts[0])
    expect(after.repositories.find(repository => repository.id === 'tools')).toBe(before.repositories.find(repository => repository.id === 'tools'))
    expect((await page.checkoutChanged('shop', shop)).repositories.find(repository => repository.id === 'shop')?.checkouts[0].changes.some(change => change.path === 'a.txt')).toBe(true)
    expect((await page.checkoutChanged('tools', path.join(folder, 'elsewhere'))).repositories).toHaveLength(2)
  })

  it('gives the repositories as read last at once, then publishes them once read again only when they changed, with the email each commits as', async () => {
    const shop = await createRepository('shop')
    git(shop, 'config', 'user.email', 'me@example.dev')
    const { page, published } = createPage([{ path: shop }])
    const first = await page.keptRepositories()
    expect(first.repositories[0]).toMatchObject({ id: 'shop', me: 'me@example.dev' })

    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const kept = await page.keptRepositories()
    expect(kept.repositories[0].checkouts[0].changes).toEqual([])
    await vi.waitFor(() => expect(published).toHaveLength(1), { timeout: 10_000 })
    expect(published[0].repositories[0].checkouts[0].changes).toEqual([{ status: ' M', path: 'a.txt', from: null, folder: false }])

    await page.keptRepositories()
    await page.repositories()
    expect(published).toHaveLength(1)
  })

  it('lists the repositories of no group first, then each group in its order, ordered as the configuration asks', async () => {
    const shop = await createRepository('shop')
    const tools = await createRepository('tools')
    const docs = await createRepository('docs')
    const infra = await createRepository('infra')
    const { page } = createPage([{ path: shop }, { path: tools }, { path: docs }, { path: infra }], [], async () => ({}), {
      sort: 'manual',
      order: ['infra', 'docs'],
      groups: [{ name: 'Ops', repositories: ['tools', 'infra'] }, { name: 'Empty', repositories: [] }]
    })

    const { repositories } = await page.repositories()
    expect(repositories.map(repository => [repository.id, repository.group])).toEqual([
      ['docs', null],
      ['shop', null],
      ['infra', 'Ops'],
      ['tools', 'Ops']
    ])

    const again = await page.repositoryChanged('tools')
    expect(again.repositories.map(repository => repository.id)).toEqual(['docs', 'shop', 'infra', 'tools'])
    expect(again.repositories.find(repository => repository.id === 'docs')).toBe(repositories.find(repository => repository.id === 'docs'))
    expect(again.repositories.find(repository => repository.id === 'tools')).not.toBe(repositories.find(repository => repository.id === 'tools'))
  })

  it('reads the repositories again and publishes the checkouts added or taken away, once a page read them', async () => {
    const shop = await createRepository('shop')
    const { page, published } = createPage([{ path: shop }])
    page.refreshShown()
    await new Promise(resolve => {
      setTimeout(resolve, 300)
    })
    expect(published).toEqual([])

    await page.repositories()
    git(shop, 'worktree', 'add', '-q', '-b', 'side', path.join(folder, 'side'))
    page.refreshShown()
    await vi.waitFor(() => expect(published).toHaveLength(1), { timeout: 10_000 })
    expect(published[0].repositories[0].checkouts.map(checkout => checkout.branch)).toEqual(['main', 'side'])
  })

  it('publishes a file changed and a commit made outside the page without being asked, once a page read the repository', async () => {
    const shop = await createRepository('shop')
    const { page, published } = createPage([{ path: shop }])
    await page.repositories()

    await fs.writeFile(path.join(shop, 'a.txt'), 'changed\n')
    await vi.waitFor(() => expect(published.at(-1)?.repositories[0].checkouts[0].changes.map(change => change.path)).toEqual(['a.txt']), { timeout: 10_000 })
    git(shop, 'commit', '-q', '-am', 'second')
    await vi.waitFor(() => expect(published.at(-1)?.repositories[0].checkouts[0].changes).toEqual([]), { timeout: 10_000 })
  }, 30_000)

  it('publishes a repository holding tags again once its tags are read after its branches, its references then named anew', async () => {
    const shop = await createRepository('shop')
    git(shop, 'tag', '-a', '-m', 'a release', 'v1')
    const { page, published } = createPage([{ path: shop }])
    const { repositories } = await page.repositories()

    await vi.waitFor(async () => {
      const history = await page.tree('shop', 1, 0, null)
      expect(history.commits[0].refs).toContainEqual({ name: 'v1', kind: 'tag', current: false })
      expect(published.at(-1)?.repositories[0].refs ?? repositories[0].refs).toBe(history.version)
    }, { timeout: 10_000 })
  })

  it('shows the error of a repository whose checkout cannot be read, the others read', async () => {
    const shop = await createRepository('shop')
    const tools = await createRepository('tools')
    await fs.writeFile(path.join(tools, '.git', 'index'), 'not an index')
    const { page } = createPage([{ path: shop }, { path: tools }])
    const { repositories } = await page.repositories()
    expect(repositories.find(repository => repository.path === shop)?.checkouts[0]).toMatchObject({ error: null, branch: 'main' })
    expect(repositories.find(repository => repository.path === tools)?.checkouts[0].error).toMatch(/index/)
  })
})

describe('repositories git is off for', () => {
  /** What a section or a project says of git on its repository, on by default and saying nothing of the list. */
  interface Said {
    git?: boolean
    gitList?: boolean | null
  }

  /**
   * Creates the Git page over the repository `shop`, which a section leads to, and one of its projects when given.
   * @param shop The folder of the repository.
   * @param said What the configuration says of git, on everywhere by default.
   * @param said.sidebar Whether `adt.sidebar.git` is on.
   * @param said.list The value of `adt.git.list`.
   * @param said.section What the section says.
   * @param said.project What its project says, left out for a section without project.
   * @param said.integrated Whether the section lists the pull requests of the repository.
   * @param said.others The folders of other repositories, each led to by a section of its own, with what it says.
   * @returns The page.
   */
  function pageOf (shop: string, { sidebar = true, list = null, section = {}, project, integrated = true, others = [] }: { sidebar?: boolean, list?: boolean | null, section?: Said, project?: Said, integrated?: boolean, others?: [string, Said][] }): DevtoolGitPage {
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/shop', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 }
    const integrations = integrated ? [pulls] : []
    const config = {
      adt: { sidebar: { git: sidebar }, git: { repositories: [], ignore: [], list, conflictPrompt: '', sort: 'config', order: [], groups: [] } },
      projects: {
        acme: {
          slug: 'acme',
          name: 'Acme',
          path: shop,
          worktree: null,
          missing: false,
          integrations,
          git: true,
          gitList: null,
          ...section,
          directories: project ? { web: { slug: 'web', name: 'Web', path: shop, missing: false, integrations, git: true, gitList: null, ...project } } : {}
        },
        ...Object.fromEntries(others.map(([other, said], index) => [`other-${index}`, { slug: `other-${index}`, name: 'Other', path: other, worktree: null, missing: false, integrations, git: true, gitList: null, ...said, directories: {} }]))
      }
    } as unknown as RuntimeConfig
    const page = new DevtoolGitPage({ config: () => config, publish: async () => undefined, forgeProtected: async () => [], forgeAvatars: async () => ({}), media: new GitMediaShelf() })
    pages.push(page)
    return page
  }

  it.each([
    ['everywhere', {}, { limited: false, listed: true }],
    ['on the devtool', { sidebar: false }, { limited: true, listed: false }],
    ['on the devtool, its section asking for the list', { sidebar: false, section: { gitList: true } }, { limited: true, listed: true }],
    ['on the devtool, adt.git.list being on', { sidebar: false, list: true }, { limited: true, listed: true }],
    ['on its section alone', { section: { git: false } }, { limited: true, listed: false }],
    ['nowhere, its section leaving it out of the list', { section: { gitList: false } }, { limited: false, listed: false }],
    ['on its section, its project saying otherwise', { section: { git: false }, project: { git: true } }, { limited: false, listed: true }],
    ['on its project, its section saying otherwise', { project: { git: false } }, { limited: true, listed: false }],
    ['on its project asking for the list against adt.git.list', { list: false, project: { git: false, gitList: true } }, { limited: true, listed: true }]
  ])('tells whether git is off and whether the list shows a repository: %s', async (_where, said, expected) => {
    const page = pageOf(await createRepository('shop'), said)
    expect((await page.repositories()).repositories).toMatchObject([{ id: 'shop', ...expected }])
  })

  it('gives the integrations of a limited repository alone, and neither reads nor changes it', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const page = pageOf(shop, { sidebar: false })
    const { repositories } = await page.repositories()
    expect(repositories).toMatchObject([{ id: 'shop', path: shop, checkouts: [], refs: null, me: null, error: null, owners: [{ section: 'acme', project: null }], integrations: [{ key: 'acme/pulls' }] }])

    const off = 'the configuration turns git off for shop'
    expect((await page.branches('shop')).error).toBe(off)
    expect((await page.stashList('shop')).error).toBe(off)
    expect((await page.stage('shop', shop, ['a.txt'], true)).error).toBe(off)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchCreate', name: 'feat/new', base: 'main' })).error).toBe(off)
    expect(git(shop, 'diff', '--cached', '--name-only')).toBe('')
    expect(git(shop, 'branch', '--list', 'feat/new')).toBe('')
  })

  it('keeps the name of a repository of a project whatever limited one or one of a section alone has the same folder name', async () => {
    const shop = await createRepository('shop')
    await Promise.all(['limited', 'section'].map(async name => fs.mkdir(path.join(folder, name))))
    const others = [await createRepository('limited/shop'), await createRepository('section/shop')]
    const page = pageOf(shop, { project: {}, others: [[others[0], { git: false }], [others[1], {}]] })

    const ids = Object.fromEntries((await page.repositories()).repositories.map(repository => [repository.path, repository.id]))

    expect(ids[shop]).toBe('shop')
    expect(others.map(other => ids[other])).toEqual([expect.stringMatching(/^shop-[\da-f]+$/), expect.stringMatching(/^shop-[\da-f]+$/)])
    expect(new Set(Object.values(ids)).size).toBe(3)
  })

  it('leaves out a limited repository without integration', async () => {
    const page = pageOf(await createRepository('shop'), { sidebar: false, integrated: false })
    expect((await page.repositories()).repositories).toEqual([])
  })
})

describe('changes of a checkout', () => {
  it('reads a checkout added after the repositories were read, and refuses one whose folder is gone', async () => {
    const shop = await createRepository('shop')
    const { page } = createPage([{ path: shop }])
    await page.repositories()
    const side = path.join(folder, 'side')
    git(shop, 'worktree', 'add', '-q', '-b', 'side', side)
    await fs.writeFile(path.join(side, 'a.txt'), 'two\n')
    await page.repositories()
    const read = async (): Promise<unknown> => page.diff({ repository: 'shop', checkout: side, path: 'a.txt', staged: false })

    expect(await read()).toMatchObject({ content: { kind: 'text', before: 'one\n', after: 'two\n' }, error: null })
    await fs.rm(side, { recursive: true, force: true })
    expect(await read()).toMatchObject({ error: expect.stringMatching(/not a checkout/) as unknown })
  })

  it('refuses a checkout or a file the repository does not hold now, changing nothing', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.stage('shop', folder, ['a.txt'], true)).error).toMatch(/not a checkout/)
    expect((await page.stage('nope', shop, ['a.txt'], true)).error).toMatch(/no repository/)
    expect((await page.stage('shop', shop, ['../outside.txt'], true)).error).toMatch(/lies outside/)
    expect(await page.stage('shop', shop, ['a.txt'], false)).toEqual({ repository: 'shop', checkout: shop, error: null })
    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'b.txt', staged: false })).error).toMatch(/not among the changes/)
    expect(git(shop, 'status', '--porcelain')).toBe('M a.txt')

    expect(await page.stage('shop', shop, ['a.txt'], true)).toEqual({ repository: 'shop', checkout: shop, error: null })
    expect(git(shop, 'status', '--porcelain')).toBe('M  a.txt')
  })

  it('stages and unstages files with git alone, a file staged then unstaged at once coming back as it was', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const { page } = createPage([{ path: shop }])
    await page.repositories()
    await fs.writeFile(path.join(shop, 'later.txt'), 'later\n')

    const results = await Promise.all([page.stage('shop', shop, ['a.txt'], true), page.stage('shop', shop, ['a.txt'], false), page.stage('shop', shop, ['later.txt'], true)])
    expect(results.map(result => result.error)).toEqual([null, null, null])
    expect(git(shop, 'status', '--porcelain').split('\n')).toEqual(['M a.txt', 'A  later.txt'])
    expect((await page.stage('shop', shop, ['later.txt'], false)).error).toBeNull()
    expect(git(shop, 'status', '--porcelain').split('\n')).toEqual(['M a.txt', '?? later.txt'])
  })

  it('unstages a file from the last commit once a first commit was made outside the page since it read the checkout', async () => {
    const fresh = path.join(folder, 'fresh')
    await fs.mkdir(fresh)
    git(fresh, 'init', '-q', '-b', 'main')
    await fs.writeFile(path.join(fresh, 'a.txt'), 'one\n')
    git(fresh, 'add', 'a.txt')
    const { page } = createPage([{ path: fresh }])
    await page.repositories()
    git(fresh, 'commit', '-q', '-m', 'first')
    await fs.writeFile(path.join(fresh, 'a.txt'), 'two\n')
    git(fresh, 'add', 'a.txt')

    expect((await page.stage('fresh', fresh, ['a.txt'], false)).error).toBeNull()
    expect(git(fresh, 'status', '--porcelain')).toBe('M a.txt')
  })

  it('reads a file of the checkout only inside it, refusing one whose folder leads elsewhere', async () => {
    const shop = await createRepository('shop')
    const outside = path.join(folder, 'outside')
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, 'secret.txt'), 'secret\n')
    await fs.symlink(outside, path.join(shop, 'linked'))
    const { page } = createPage([{ path: shop }])
    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'linked', staged: false })).content).toEqual({ kind: 'text', before: '', after: outside })
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'a.txt', staged: false })).content).toEqual({ kind: 'text', before: 'one\n', after: 'two\n' })
  })

  it('throws away only the changes confirmed: a tracked file brought back, files not tracked removed, ignored files kept', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, '.gitignore'), '*.log\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'ignore')
    await fs.writeFile(path.join(shop, 'a.txt'), 'lost\n')
    await fs.writeFile(path.join(shop, 'kept.txt'), 'kept\n')
    await fs.mkdir(path.join(shop, 'dir', 'deep'), { recursive: true })
    await fs.writeFile(path.join(shop, 'dir', 'deep', 'new.txt'), 'new\n')
    await fs.writeFile(path.join(shop, 'dir', 'debug.log'), 'ignored\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.discard('shop', shop, ['a.txt', 'dir/deep/new.txt', 'other.txt'])).error).toMatch(/other.txt is not among the changes/)
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('lost\n')
    expect((await page.discard('shop', shop, ['dir/'])).error).toMatch(/dir\/ is not among the changes/)

    expect(await page.discard('shop', shop, ['a.txt', 'dir/deep/new.txt'])).toMatchObject({ error: null })
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('one\n')
    await expect(fs.access(path.join(shop, 'dir', 'deep', 'new.txt'))).rejects.toThrow()
    expect(await fs.readFile(path.join(shop, 'dir', 'debug.log'), 'utf8')).toBe('ignored\n')
    expect(await fs.readFile(path.join(shop, 'kept.txt'), 'utf8')).toBe('kept\n')
  })

  it('removes a file only announced to the index, as one not tracked, instead of emptying it', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'announced.txt'), 'announced\n')
    git(shop, 'add', '-N', 'announced.txt')
    const { page } = createPage([{ path: shop }])

    expect(await page.discard('shop', shop, ['announced.txt'])).toMatchObject({ error: null })
    await expect(fs.access(path.join(shop, 'announced.txt'))).rejects.toThrow()
    expect(git(shop, 'status', '--porcelain')).toBe('')
  })

  it('writes a file edited in its diff, its mode kept, only while the file on disk is the one the edit started from', async () => {
    const shop = await createRepository('shop')
    const file = path.join(shop, 'f.txt')
    await fs.writeFile(file, 'a\n')
    await fs.chmod(file, 0o755)
    git(shop, 'add', 'f.txt')
    git(shop, 'commit', '-q', '-m', 'file')
    await fs.writeFile(file, 'b\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])
    const writtenOf = async (name: string, staged = false): Promise<string | null | undefined> => (await page.diff({ repository: 'shop', checkout: shop, path: name, staged })).written

    const written = await writtenOf('f.txt')
    expect(written).toMatch(/^[0-9a-f]{64}$/)
    expect(await page.saveFile('shop', shop, 'f.txt', 'c\n', written)).toEqual({ repository: 'shop', checkout: shop, error: null })
    expect(await fs.readFile(file, 'utf8')).toBe('c\n')
    expect((await fs.stat(file)).mode & 0o777).toBe(0o755)
    expect((await page.saveFile('shop', shop, 'f.txt', 'd\n', written)).error).toMatch(/changed on disk since it was read/)
    expect(await fs.readFile(file, 'utf8')).toBe('c\n')

    expect((await page.saveFile('shop', shop, 'new.txt', 'newer\n', await writtenOf('new.txt'))).error).toBeNull()
    expect(await fs.readFile(path.join(shop, 'new.txt'), 'utf8')).toBe('newer\n')
    const mark = String.fromCharCode(0xfeff)
    await fs.writeFile(path.join(shop, 'bom.txt'), `${mark}bom\r\n`)
    const bom = await writtenOf('bom.txt')
    expect((await page.saveFile('shop', shop, 'bom.txt', `${mark}bom\r\nmore\r\n`, bom)).error).toBeNull()
    expect(await fs.readFile(path.join(shop, 'bom.txt'))).toEqual(Buffer.from(`${mark}bom\r\nmore\r\n`))
    await fs.writeFile(path.join(shop, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))
    await fs.symlink('new.txt', path.join(shop, 'link.txt'))
    expect([await writtenOf('latin.txt'), await writtenOf('link.txt')]).toEqual([null, null])
    git(shop, 'add', 'f.txt')
    expect(await writtenOf('f.txt', true)).toBeNull()
    expect((await page.saveFile('shop', shop, 'f.txt', 'e\n', 'x')).error).toMatch(/changed on disk since it was read/)
    await fs.writeFile(file, Buffer.from([0xff, 0xfe, 0x00]))
    expect((await page.saveFile('shop', shop, 'f.txt', 'e\n', 'x')).error).toMatch(/not UTF-8/)
    expect((await page.saveFile('shop', shop, 'f.txt', 3, 'x')).error).toMatch(/not a text/)
  })

  it('reads and writes a file the index holds without a change of its working tree, never a file the index does not hold', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, '.gitignore'), 'secret.env\n')
    await fs.writeFile(path.join(shop, 'secret.env'), 'token\n')
    const { page } = createPage([{ path: shop }])

    const staged = await page.diff({ repository: 'shop', checkout: shop, path: 'a.txt', staged: false })
    expect(staged.content).toEqual({ kind: 'text', before: 'two\n', after: 'two\n' })
    expect(await page.saveFile('shop', shop, 'a.txt', 'three\n', staged.written)).toEqual({ repository: 'shop', checkout: shop, error: null })
    expect(git(shop, 'status', '--porcelain')).toBe('MM a.txt\n?? .gitignore')

    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    git(shop, 'add', 'new.txt')
    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'new.txt', staged: false })).content).toEqual({ kind: 'text', before: 'new\n', after: 'new\n' })

    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'secret.env', staged: false })).error).toMatch(/not among the changes/)
    expect((await page.saveFile('shop', shop, 'secret.env', 'leaked\n', 'x')).error).toMatch(/not among the changes/)
    expect(await fs.readFile(path.join(shop, 'secret.env'), 'utf8')).toBe('token\n')
  })

  it('commits the files of the index given as they are on disk, never a file outside the checkout or out of the index', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'a.txt'), 'three\n')
    await fs.writeFile(path.join(shop, 'b.txt'), 'b\n')
    git(shop, 'add', 'b.txt')
    await fs.writeFile(path.join(shop, 'b.txt'), 'b changed\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'with a', include: ['a.txt'] })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'show', 'HEAD:a.txt')).toBe('three')
    expect(git(shop, 'show', 'HEAD:b.txt')).toBe('b')
    expect(git(shop, 'status', '--porcelain')).toBe('M b.txt')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'outside', include: ['../outside.txt'] })).error).toMatch(/lies outside/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'unstaged', include: ['b.txt'] })).error).toMatch(/not among the changes/)
    expect(git(shop, 'log', '-1', '--format=%s')).toBe('with a')
  })

  it('stashes the files of the index given as they are on disk, only for a stash of the index', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'a.txt'), 'three\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, include: ['a.txt'] })).error).toMatch(/only for a stash of the index/)
    expect(git(shop, 'status', '--porcelain')).toBe('MM a.txt')
    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: 'with a', untracked: false, staged: true, include: ['a.txt'] })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'show', 'stash@{0}:a.txt')).toBe('three')
  })

  it('stages, unstages and throws away lines of a diff, only while the diff is the one they were chosen in', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'f.txt'), 'a\nb\nc\nd\ne\n')
    git(shop, 'add', 'f.txt')
    git(shop, 'commit', '-q', '-m', 'lines')
    await fs.writeFile(path.join(shop, 'f.txt'), 'a\nB\nc\nd\nE\nF\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])
    const seenOf = async (staged: boolean): Promise<string> => (await page.diff({ repository: 'shop', checkout: shop, path: 'f.txt', staged })).seen ?? ''

    const unstaged = await seenOf(false)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], 'stale')).error).toMatch(/changed since/)
    expect((await page.stageLines('shop', shop, 'new.txt', 'stage', [lineChange(0, 0, 1, 1)], unstaged)).error).toMatch(/as a whole only/)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [], unstaged)).error).toMatch(/no change/)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 9, 2, 2)], unstaged)).error).toMatch(/do not fit/)
    expect(git(shop, 'show', ':f.txt')).toBe('a\nb\nc\nd\ne')
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], unstaged)).error).toBeNull()
    expect(git(shop, 'show', ':f.txt')).toBe('a\nB\nc\nd\ne')

    expect((await page.stageLines('shop', shop, 'f.txt', 'unstage', [lineChange(2, 2, 2, 2)], await seenOf(true))).error).toBeNull()
    expect(git(shop, 'show', ':f.txt')).toBe('a\nb\nc\nd\ne')

    expect((await page.stageLines('shop', shop, 'f.txt', 'discard', [lineChange(5, 5, 5, 6)], await seenOf(false))).error).toBeNull()
    expect(await fs.readFile(path.join(shop, 'f.txt'), 'utf8')).toBe('a\nB\nc\nd\ne\n')
  })

  it('stages lines of a file as edited in its diff and not written yet, the file on disk left as it is', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'f.txt'), 'a\nb\nc\n')
    git(shop, 'add', 'f.txt')
    git(shop, 'commit', '-q', '-m', 'lines')
    await fs.writeFile(path.join(shop, 'f.txt'), 'a\nB\nc\n')
    const { page } = createPage([{ path: shop }])
    const seen = (await page.diff({ repository: 'shop', checkout: shop, path: 'f.txt', staged: false })).seen ?? ''

    expect((await page.stageLines('shop', shop, 'f.txt', 'discard', [lineChange(2, 2, 2, 2)], seen, 'a\nZ\nc\n')).error).toMatch(/only changes to stage/)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], seen, 7)).error).toMatch(/only changes to stage/)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], seen, 'a\nZ\nc\n')).error).toBeNull()
    expect(git(shop, 'show', ':f.txt')).toBe('a\nZ\nc')
    expect(await fs.readFile(path.join(shop, 'f.txt'), 'utf8')).toBe('a\nB\nc\n')
  })

  it('leaves a file changed on disk while its new content is written, the write refused', async () => {
    const shop = await createRepository('shop')
    const file = path.join(shop, 'f.txt')
    await fs.writeFile(file, 'a\n')
    git(shop, 'add', 'f.txt')
    git(shop, 'commit', '-q', '-m', 'file')
    await fs.writeFile(file, 'b\n')
    const { page } = createPage([{ path: shop }])
    const written = (await page.diff({ repository: 'shop', checkout: shop, path: 'f.txt', staged: false })).written
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (target, ...rest) => {
      if (String(target).includes('.devtool-')) {
        await fs.writeFile(file, 'external\n')
      }
      return open(target, ...rest)
    })

    expect((await page.saveFile('shop', shop, 'f.txt', 'c\n', written)).error).toMatch(/changed on disk since it was read/)
    expect(await fs.readFile(file, 'utf8')).toBe('external\n')
    expect((await fs.readdir(shop)).filter(name => name.includes('.devtool-'))).toEqual([])
  })

  it('stages the end of a file with no final line break as it is, and changes a file that is not UTF-8 whole only', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'f.txt'), 'one\nold')
    await fs.writeFile(path.join(shop, 'latin.txt'), 'a\nb\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'no final line break')
    await fs.writeFile(path.join(shop, 'f.txt'), 'one\nnew')
    await fs.writeFile(path.join(shop, 'latin.txt'), Buffer.from('a\ncr\xE8me\n', 'latin1'))
    const { page } = createPage([{ path: shop }])
    const seenOf = async (file: string): Promise<string> => (await page.diff({ repository: 'shop', checkout: shop, path: file, staged: false })).seen ?? ''

    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], await seenOf('f.txt'))).error).toBeNull()
    expect(git(shop, 'cat-file', '-s', ':f.txt')).toBe('7')
    expect(git(shop, 'show', ':f.txt')).toBe('one\nnew')
    expect((await page.stageLines('shop', shop, 'latin.txt', 'stage', [lineChange(2, 2, 2, 2)], await seenOf('latin.txt'))).error).toMatch(/not UTF-8/)
    expect(git(shop, 'show', ':latin.txt')).toBe('a\nb')

    const replacement = String.fromCharCode(0xfffd)
    await fs.writeFile(path.join(shop, 'f.txt'), `one\nnew ${replacement}`)
    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(2, 2, 2, 2)], await seenOf('f.txt'))).error).toBeNull()
    expect(git(shop, 'show', ':f.txt')).toBe(`one\nnew ${replacement}`)
  })

  it('keeps the line breaks, the byte order mark and the mode of a file, and refuses a link or a file git converts', async () => {
    const shop = await createRepository('shop')
    const mark = String.fromCharCode(0xfeff)
    await fs.writeFile(path.join(shop, 'crlf.txt'), `${mark}a\r\nb\r\nc\r\n`)
    await fs.writeFile(path.join(shop, 'run.sh'), 'echo a\necho b\n', { mode: 0o755 })
    await fs.writeFile(path.join(shop, 'converted.txt'), 'a\nb\n')
    await fs.writeFile(path.join(shop, '.gitattributes'), 'converted.txt eol=crlf\n')
    await fs.symlink('a.txt', path.join(shop, 'link'))
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'kinds of files')
    await fs.writeFile(path.join(shop, 'crlf.txt'), `${mark}a\r\nB\r\nc\r\nD\r\n`)
    await fs.writeFile(path.join(shop, 'converted.txt'), 'a\r\nB\r\n')
    await fs.rm(path.join(shop, 'link'))
    await fs.symlink('other.txt', path.join(shop, 'link'))
    const { page } = createPage([{ path: shop }])
    const seenOf = async (file: string, staged = false): Promise<string> => (await page.diff({ repository: 'shop', checkout: shop, path: file, staged })).seen ?? ''

    expect((await page.stageLines('shop', shop, 'crlf.txt', 'stage', [lineChange(2, 2, 2, 2)], await seenOf('crlf.txt'))).error).toBeNull()
    expect(execFileSync('git', ['cat-file', 'blob', ':crlf.txt'], { cwd: shop, encoding: 'utf8' })).toBe(`${mark}a\r\nB\r\nc\r\n`)
    expect((await page.stageLines('shop', shop, 'crlf.txt', 'discard', [lineChange(3, 0, 4, 4)], await seenOf('crlf.txt'))).error).toBeNull()
    expect(await fs.readFile(path.join(shop, 'crlf.txt'), 'utf8')).toBe(`${mark}a\r\nB\r\nc\r\n`)

    git(shop, 'rm', '-q', '--cached', 'run.sh')
    expect((await page.stageLines('shop', shop, 'run.sh', 'unstage', [lineChange(1, 1, 0, 0)], await seenOf('run.sh', true))).error).toBeNull()
    expect(git(shop, 'ls-files', '--stage', '--', 'run.sh')).toMatch(/^100755 /)

    expect((await page.stageLines('shop', shop, 'converted.txt', 'stage', [lineChange(2, 2, 2, 2)], await seenOf('converted.txt'))).error).toMatch(/converts/)
    expect((await page.stageLines('shop', shop, 'link', 'stage', [lineChange(1, 1, 1, 1)], await seenOf('link'))).error).toMatch(/whole only/)

    git(shop, 'add', 'link')
    expect((await page.stageLines('shop', shop, 'link', 'unstage', [lineChange(1, 1, 1, 1)], await seenOf('link', true))).error).toMatch(/whole only/)
    expect(git(shop, 'cat-file', 'blob', ':link')).toBe('other.txt')

    await fs.rm(path.join(shop, 'link'))
    await fs.writeFile(path.join(shop, 'link'), 'a file now\n')
    expect((await page.stageLines('shop', shop, 'link', 'stage', [lineChange(1, 1, 1, 1)], await seenOf('link'))).error).toMatch(/whole only/)
    expect(git(shop, 'ls-files', '--stage', '--', 'link')).toMatch(/^120000 /)
  })

  it('throws away a line added in the working tree next to a block staged in part, the index left as it is', async () => {
    const shop = await createRepository('shop')
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`)
    await fs.writeFile(path.join(shop, 'f.txt'), `${lines.join('\n')}\n`)
    git(shop, 'add', 'f.txt')
    git(shop, 'commit', '-q', '-m', 'lines')
    const words: Record<string, string> = { 'line 9': 'line nine', 'line 10': 'line ten' }
    await fs.writeFile(path.join(shop, 'f.txt'), `${lines.map(line => words[line] ?? line).join('\n')}\n`)
    const { page } = createPage([{ path: shop }])
    const seen = async (): Promise<string> => (await page.diff({ repository: 'shop', checkout: shop, path: 'f.txt', staged: false })).seen ?? ''

    expect((await page.stageLines('shop', shop, 'f.txt', 'stage', [lineChange(10, 10, 10, 10)], await seen())).error).toBeNull()
    const index = git(shop, 'show', ':f.txt')
    expect(index).toContain('line 9\nline ten\n')
    expect((await page.diff({ repository: 'shop', checkout: shop, path: 'f.txt', staged: false })).content).toMatchObject({ kind: 'text', before: `${index}\n` })
    expect((await page.stageLines('shop', shop, 'f.txt', 'discard', [lineChange(9, 9, 9, 9)], await seen())).error).toBeNull()
    expect(await fs.readFile(path.join(shop, 'f.txt'), 'utf8')).toBe(`${index}\n`)
    expect(git(shop, 'show', ':f.txt')).toBe(index)
  })

  it('refuses to throw away a folder holding a repository of its own, and a staged change', async () => {
    const shop = await createRepository('shop')
    const nested = path.join(shop, 'vendor', 'lib')
    await fs.mkdir(nested, { recursive: true })
    git(nested, 'init', '-q')
    await fs.writeFile(path.join(shop, 'vendor', 'file.txt'), 'x\n')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged\n')
    git(shop, 'add', 'a.txt')
    const { page } = createPage([{ path: shop }])

    expect((await page.discard('shop', shop, ['vendor/lib/'])).error).toMatch(/repository of its own/)
    expect(await fs.readFile(path.join(shop, 'vendor', 'file.txt'), 'utf8')).toBe('x\n')
    expect((await page.discard('shop', shop, ['a.txt'])).error).toMatch(/not among the changes/)
  })
})

describe('commands changing a checkout', () => {
  it('adds .worktrees/ to the local exclusions once, only when git does not ignore it, then adds the worktree', async () => {
    const shop = await createRepository('shop')
    const { page, published } = createPage([{ path: shop }])
    const exclude = path.join(shop, '.git', 'info', 'exclude')
    const before = await fs.readFile(exclude, 'utf8')

    expect(await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'feat-x', branch: 'feat/x', base: 'main' })).toMatchObject({ error: null })
    expect(await fs.readFile(exclude, 'utf8')).toBe(`${before}${before.endsWith('\n') ? '' : '\n'}.worktrees/\n`)
    expect(await ended(page, 'shop')).toMatchObject({ action: 'worktreeAdd', label: 'git worktree add --no-track -b feat/x .worktrees/feat-x main', status: 'succeeded' })
    await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'feat-y', branch: 'feat/y', base: null })
    await ended(page, 'shop')
    expect((await fs.readFile(exclude, 'utf8')).match(/\.worktrees\//g)).toHaveLength(1)
    expect(git(shop, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('branch '))).toEqual(['branch refs/heads/main', 'branch refs/heads/feat/x', 'branch refs/heads/feat/y'])
    expect(published[0].repositories[0].checkouts[0].action?.status).toBe('running')

    const ignoring = await createRepository('ignoring')
    await fs.writeFile(path.join(ignoring, '.gitignore'), '.worktrees/\n')
    const other = createPage([{ path: ignoring }])
    const untouched = await fs.readFile(path.join(ignoring, '.git', 'info', 'exclude'), 'utf8')
    await other.page.run({ repository: 'ignoring', checkout: ignoring, action: 'worktreeAdd', name: 'x', branch: 'x', base: null })
    await ended(other.page, 'ignoring')
    expect(await fs.readFile(path.join(ignoring, '.git', 'info', 'exclude'), 'utf8')).toBe(untouched)
  })

  it('shows a step changing a checkout apart from git while it runs, its error once it fails, and forgets it once done', async () => {
    const shop = await createRepository('shop')
    const { page } = createPage([{ path: shop }])
    await page.repositories()
    let finish: (error: string | null) => void = () => undefined
    const step = new Promise<string | null>(resolve => {
      finish = resolve
    })

    const failing = page.track(shop, 'Remove the worktree', async () => step)
    await vi.waitFor(async () => expect(await actionOf(page, 'shop')).toMatchObject({ action: 'worktreeRemove', label: 'Remove the worktree', status: 'running' }))
    expect(await page.track(shop, 'Remove the worktree', async () => null)).toEqual({ error: 'Its worktree is already being removed', shown: true })
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'fetch' })).error).toContain('already running')
    finish('The worktree changed since what it holds was shown')
    expect(await failing).toEqual({ error: 'The worktree changed since what it holds was shown', shown: true })
    expect(await actionOf(page, 'shop')).toMatchObject({ status: 'failed', output: 'The worktree changed since what it holds was shown' })

    const failure = async (): Promise<string | null> => {
      throw new Error('git failed')
    }
    expect(await page.track(shop, 'Remove the worktree', failure)).toEqual({ error: 'git failed', shown: true })
    expect(await page.track(shop, 'Remove the worktree', async () => null)).toEqual({ error: null, shown: true })
    expect(await actionOf(page, 'shop')).toBeNull()
    expect(await page.track(path.join(folder, 'elsewhere'), 'Remove the worktree', async () => 'refused')).toEqual({ error: 'refused', shown: false })
  })

  it('refuses a step changing a checkout while a git command started from the page runs there, without running it', async () => {
    const shop = await createRepository('shop')
    const hook = path.join(shop, '.git', 'hooks', 'pre-commit')
    await fs.writeFile(hook, '#!/bin/sh\nsleep 30 &\nwait\n')
    await fs.chmod(hook, 0o755)
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    const { page } = createPage([{ path: shop }])
    await page.repositories()
    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'slow' })
    await vi.waitFor(async () => expect((await actionOf(page, 'shop'))?.status).toBe('running'))

    const step = vi.fn(async () => null)
    expect(await page.track(shop, 'Remove the worktree', step)).toEqual({ error: 'A git command started from the Git page is running in it', shown: true })
    expect(step).not.toHaveBeenCalled()
    expect(await actionOf(page, 'shop')).toMatchObject({ action: 'commit', status: 'running' })

    await page.action('shop', shop, true)
    expect(await ended(page, 'shop')).toMatchObject({ status: 'stopped' })
  })

  it('refuses a name, a branch or a starting point git or the repository does not accept, writing nothing', async () => {
    const shop = await createRepository('shop')
    const { page, published } = createPage([{ path: shop }])
    const exclude = await fs.readFile(path.join(shop, '.git', 'info', 'exclude'), 'utf8')
    for (const request of [
      { name: '../out', branch: 'ok', base: null },
      { name: 'ok', branch: 'a..b', base: null },
      { name: 'ok', branch: 'main', base: null },
      { name: 'ok', branch: 'new', base: 'nope' }
    ]) {
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', ...request })).error).not.toBeNull()
    }
    expect(published).toEqual([])
    expect(await actionOf(page, 'shop')).toBeNull()
    expect(await fs.readFile(path.join(shop, '.git', 'info', 'exclude'), 'utf8')).toBe(exclude)
  })

  it('commits every tracked change signed off, its hooks skipped when asked, then pushes it', async () => {
    const shop = await createRepository('shop')
    const remote = path.join(folder, 'remote.git')
    git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
    git(shop, 'remote', 'add', 'origin', remote)
    git(shop, 'push', '-q', '-u', 'origin', 'main')
    const hook = path.join(shop, '.git', 'hooks', 'pre-commit')
    await fs.writeFile(hook, '#!/bin/sh\necho blocked by the hook >&2\nexit 1\n')
    await fs.chmod(hook, 0o755)
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'blocked', all: 'tracked' })
    expect((await ended(page, 'shop')).output).toContain('blocked by the hook')
    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'all of it', all: 'tracked', signOff: true, noVerify: true, push: true })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%B')).toMatch(/^all of it\n\nSigned-off-by: /)
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('all of it')
    expect(git(shop, 'status', '--porcelain')).toBe('')
  })

  it('commits every change, untracked files included, or only the tracked ones, and never over a conflict', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'tracked', all: 'tracked' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('?? new.txt')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'amended', amend: true, head: git(shop, 'rev-parse', 'HEAD'), all: 'everything' })).error).toMatch(/only in a new commit/)
    await fs.writeFile(path.join(shop, 'a.txt'), 'three\n')
    git(shop, 'add', 'a.txt')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'staged', all: 'everything' })).error).toMatch(/only when nothing is staged/)
    git(shop, 'commit', '-q', '-m', 'three')
    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'everything', all: 'everything' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('')
    expect(git(shop, 'show', '--name-only', '--format=%s', 'HEAD')).toBe('everything\n\nnew.txt')

    git(shop, 'switch', '-q', '-c', 'other')
    await fs.writeFile(path.join(shop, 'a.txt'), 'other\n')
    git(shop, 'commit', '-q', '-am', 'other')
    git(shop, 'switch', '-q', 'main')
    await fs.writeFile(path.join(shop, 'a.txt'), 'main\n')
    git(shop, 'commit', '-q', '-am', 'main')
    expect(() => git(shop, 'merge', '-q', 'other')).toThrow()
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'merged', all: 'everything' })).error).toMatch(/a\.txt has a conflict/)
    expect(git(shop, 'status', '--porcelain')).toBe('UU a.txt')
  })

  it('refuses a commit to push from a detached HEAD before committing anything', async () => {
    const shop = await createRepository('shop')
    git(shop, 'checkout', '-q', '--detach')
    const head = git(shop, 'rev-parse', 'HEAD')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'detached', push: true })).error).not.toBeNull()
    expect(await actionOf(page, 'shop')).toBeNull()
    expect(git(shop, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('optimizes a repository with the steps asked for only, settings first, its history kept', async () => {
    const shop = await createRepository('shop')
    const head = git(shop, 'rev-parse', 'HEAD')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'optimize', options: [] })).error).toMatch(/not steps/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'optimize', options: ['gc' as GitOptimizeOption] })).error).toMatch(/not steps/)
    await page.run({ repository: 'shop', checkout: shop, action: 'optimize', options: ['maintenance', 'indexVersion'] })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'config', '--local', 'index.version')).toBe('4')
    expect(git(shop, 'update-index', '--show-index-version')).toBe('4')
    expect(() => git(shop, 'config', '--local', 'core.untrackedCache')).toThrow()
    expect(git(shop, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('brings a local branch to the branch of the remote it follows only by fast-forward, never one checked out', async () => {
    const shop = await createRepository('shop')
    const remote = path.join(folder, 'remote.git')
    git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
    git(shop, 'remote', 'add', 'origin', remote)
    git(shop, 'push', '-q', '-u', 'origin', 'main')
    git(shop, 'branch', 'dev')
    git(shop, 'push', '-q', '-u', 'origin', 'dev')
    git(shop, 'branch', 'lone')
    git(folder, 'clone', '-q', remote, 'other')
    const other = path.join(folder, 'other')
    git(other, 'config', 'user.email', 'test@example.dev')
    git(other, 'config', 'user.name', 'Test')
    git(other, 'switch', '-q', 'dev')
    await fs.writeFile(path.join(other, 'dev.txt'), 'dev\n')
    git(other, 'add', 'dev.txt')
    git(other, 'commit', '-q', '-m', 'dev on the remote')
    git(other, 'push', '-q', 'origin', 'dev')
    git(other, 'switch', '-q', 'main')
    await fs.writeFile(path.join(other, 'main.txt'), 'main\n')
    git(other, 'add', 'main.txt')
    git(other, 'commit', '-q', '-m', 'main on the remote')
    git(other, 'push', '-q', 'origin', 'main')
    git(shop, 'fetch', '-q', 'origin')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchUpdate', branch: 'lone' })).error).toMatch(/lone follows no branch of a remote/)
    await page.run({ repository: 'shop', checkout: shop, action: 'branchUpdate', branch: 'dev' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%s', 'dev')).toBe('dev on the remote')
    await page.run({ repository: 'shop', checkout: shop, action: 'branchUpdate', branch: 'main' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'failed' })
    expect(git(shop, 'log', '-1', '--format=%s', 'main')).toBe('first')
  })

  it('switches only to a branch the repository has, commits a message as given, and pushes a branch following nothing to origin under its own name', async () => {
    const shop = await createRepository('shop')
    git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
    git(shop, 'remote', 'add', 'origin', path.join(folder, 'remote.git'))
    git(shop, 'branch', 'other')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'switch', branch: 'missing' })).error).toMatch(/not a branch/)
    await page.run({ repository: 'shop', checkout: shop, action: 'switch', branch: 'other' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git switch other', status: 'succeeded' })
    expect(git(shop, 'branch', '--show-current')).toBe('other')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: '  ' })).error).toMatch(/empty/)
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'feat: $(touch injected) `y`' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git commit -m feat: $(touch injected) `y`', status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%s')).toBe('feat: $(touch injected) `y`')
    await expect(fs.access(path.join(shop, 'injected'))).rejects.toThrow()

    await page.run({ repository: 'shop', checkout: shop, action: 'push' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git push -u origin other:other', status: 'succeeded' })
    expect(git(shop, 'rev-parse', '--abbrev-ref', 'other@{upstream}')).toBe('origin/other')
  })

  it('refuses a second command while one runs, stops it on demand, and forgets it once dismissed', async () => {
    const shop = await createRepository('shop')
    const hook = path.join(shop, '.git', 'hooks', 'pre-commit')
    await fs.writeFile(hook, '#!/bin/sh\nsleep 30 &\nwait\n')
    await fs.chmod(hook, 0o755)
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'add', 'a.txt')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'slow' })
    await vi.waitFor(async () => expect((await actionOf(page, 'shop'))?.status).toBe('running'))
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'pull', mode: 'ff' })).error).toMatch(/already running/)
    await page.action('shop', shop, false)
    expect((await actionOf(page, 'shop'))?.status).toBe('running')

    await page.action('shop', shop, true)
    expect(await ended(page, 'shop')).toMatchObject({ status: 'stopped', output: 'Stopped.' })
    expect(git(shop, 'log', '-1', '--format=%s')).toBe('first')

    await page.action('shop', shop, false)
    expect(await actionOf(page, 'shop')).toBeNull()
  })

  it('offers to forget a worktree whose folder is gone, forgetting only that one, its branch kept, never one whose folder is there', async () => {
    const shop = await createRepository('shop')
    git(shop, 'worktree', 'add', '-q', path.join(folder, 'gone'), '-b', 'feat/gone')
    git(shop, 'worktree', 'add', '-q', path.join(folder, 'other-gone'), '-b', 'feat/other')
    git(shop, 'worktree', 'add', '-q', path.join(folder, 'kept'), '-b', 'feat/kept')
    await fs.rm(path.join(folder, 'gone'), { recursive: true })
    await fs.rm(path.join(folder, 'other-gone'), { recursive: true })
    const { page } = createPage([{ path: shop }])

    const { repositories } = await page.repositories()
    expect(repositories[0].checkouts.map(checkout => [path.basename(checkout.path), checkout.gone]).sort()).toEqual([['gone', true], ['kept', false], ['other-gone', true], ['shop', false]])
    expect((await page.run({ repository: 'shop', checkout: path.join(folder, 'kept'), action: 'worktreeForget' })).error).toMatch(/whose folder is gone/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'worktreeForget' })).error).toMatch(/whose folder is gone/)

    expect((await page.run({ repository: 'shop', checkout: path.join(folder, 'gone'), action: 'worktreeForget' })).error).toBeNull()
    const forgotten = await ended(page, 'shop')
    expect(forgotten.status).toBe('succeeded')
    expect(forgotten.label).toMatch(/^git worktree remove \/.*(gone|…)$/)
    expect(git(shop, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).map(line => path.basename(line)).sort()).toEqual(['kept', 'other-gone', 'shop'])
    expect(git(shop, 'branch', '--list', 'feat/gone')).toContain('feat/gone')
  })

  it('tells that git refused, with its message, on the checkout', async () => {
    const shop = await createRepository('shop')
    git(shop, 'branch', 'other')
    git(shop, 'switch', '-q', 'other')
    await fs.writeFile(path.join(shop, 'a.txt'), 'changed on other\n')
    git(shop, 'commit', '-q', '-am', 'other change')
    git(shop, 'switch', '-q', 'main')
    await fs.writeFile(path.join(shop, 'a.txt'), 'kept\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'switch', branch: 'other' })
    const action = await ended(page, 'shop')
    expect(action).toMatchObject({ status: 'failed', label: 'git switch other' })
    expect(action.output).toContain('a.txt')
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('kept\n')
  })
})

describe('branches', () => {
  /**
   * Creates `shop` with a bare remote `origin` holding `main` and `feat/remote`.
   * @returns The folder of `shop`.
   */
  async function createShopWithRemote (): Promise<string> {
    const shop = await createRepository('shop')
    git(folder, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
    git(shop, 'remote', 'add', 'origin', path.join(folder, 'remote.git'))
    git(shop, 'push', '-q', '-u', 'origin', 'main')
    git(shop, 'push', '-q', 'origin', 'main:feat/remote')
    git(shop, 'fetch', '-q')
    return shop
  }

  it('creates a branch following nothing, from HEAD or a branch of a remote, and renames it, refusing names git or the repository do not accept', async () => {
    const shop = await createShopWithRemote()
    const { page } = createPage([{ path: shop }])

    for (const name of ['main', 'bad..name', '-x']) {
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchCreate', name, base: null })).error).toMatch(/not a new branch name/)
    }
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchCreate', name: 'feat/x', base: 'origin/nope' })).error).toMatch(/not a branch/)

    await page.run({ repository: 'shop', checkout: shop, action: 'branchCreate', name: 'feat/from-remote', base: 'origin/feat/remote' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git branch --no-track feat/from-remote origin/feat/remote', status: 'succeeded' })
    expect(await actionOf(page, 'shop')).toBeNull()
    expect(git(shop, 'rev-parse', 'feat/from-remote')).toBe(git(shop, 'rev-parse', 'origin/feat/remote'))
    expect(() => git(shop, 'rev-parse', '--abbrev-ref', 'feat/from-remote@{upstream}')).toThrow()

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchRename', branch: 'feat/from-remote', name: 'main' })).error).toMatch(/not a new branch name/)
    await page.run({ repository: 'shop', checkout: shop, action: 'branchRename', branch: 'feat/from-remote', name: 'feat/renamed' })
    await ended(page, 'shop', 'branches')
    expect(git(shop, 'branch', '--list', 'feat/*').split('\n').map(line => line.trim())).toEqual(['feat/renamed'])
    expect((await page.branchList('shop')).local.map(branch => branch.name)).toEqual(['feat/renamed', 'main'])
  })

  it('deletes local branches in one command only while each holds no more commits only it holds than someone accepted to lose', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'switch', '-q', '-c', 'feat/work')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'only here')
    git(shop, 'switch', '-q', 'main')
    git(shop, 'branch', 'feat/merged')
    const { page } = createPage([{ path: shop }])

    expect(await page.branchLost('shop', ['feat/work'])).toMatchObject({ lost: [1], total: 1, error: null })
    expect((await page.branchLost('shop', ['feat/work', 'nope'])).error).toMatch(/nope is not a local branch/)
    git(shop, 'branch', 'feat/twin', 'feat/work')
    expect(await page.branchLost('shop', ['feat/twin'])).toMatchObject({ lost: [0], total: 0 })
    expect(await page.branchLost('shop', ['feat/twin', 'feat/work'])).toMatchObject({ lost: [1, 1], total: 1 })
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/twin', lost: 0 }, { branch: 'feat/work', lost: 1 }] })).error).toMatch(/feat\/twin now holds 1 commits/)
    git(shop, 'branch', '-D', 'feat/twin')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [] })).error).toMatch(/no branch/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/merged', lost: 0 }, { branch: 'nope', lost: 0 }] })).error).toMatch(/nope is not a local branch/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/merged', lost: 0 }, { branch: 'feat/work', lost: 0 }] })).error).toMatch(/feat\/work now holds 1 commits/)
    expect(git(shop, 'branch', '--list', 'feat/*').split('\n').map(line => line.trim())).toEqual(['feat/merged', 'feat/work'])

    await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/merged', lost: 0 }, { branch: 'feat/work', lost: 1 }] })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git branch -D feat/merged feat/work', status: 'succeeded' })
    expect(git(shop, 'branch', '--list', 'feat/*')).toBe('')

    git(shop, 'branch', 'feat/open')
    git(shop, 'worktree', 'add', '-q', path.join(folder, 'open'), 'feat/open')
    await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/open', lost: 0 }] })
    const refused = await ended(page, 'shop', 'branches')
    expect(refused.status).toBe('failed')
    expect(refused.output).toMatch(/used by worktree/)
  })

  it('never deletes main, master or the default branch, local or of a remote', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'branch', 'master')
    git(shop, 'branch', 'develop')
    git(shop, 'branch', 'feat/default')
    git(shop, 'push', '-q', 'origin', 'feat/default')
    git(path.join(folder, 'remote.git'), 'symbolic-ref', 'HEAD', 'refs/heads/feat/default')
    git(shop, 'remote', 'set-head', 'origin', '-a')
    const { page } = createPage([{ path: shop }])

    for (const branch of ['master', 'feat/default']) {
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch, lost: 0 }] })).error).toMatch(/protected branch/)
    }
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'origin/main' })).error).toMatch(/protected branch/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'origin/feat/default' })).error).toMatch(/protected branch/)
    expect(git(shop, 'branch', '--list', 'master')).toContain('master')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchRename', branch: 'master', name: 'old-master' })).error).toMatch(/protected branch/)
    expect(git(shop, 'branch', '--list', 'old-master')).toBe('')
    expect((await page.branchList('shop')).local.filter(branch => branch.protected).map(branch => branch.name)).toEqual(['feat/default', 'main', 'master'])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'develop', lost: 0 }] })).error).toBeNull()
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
  })

  it('fetches every remote, forgetting the branches gone from it and never a local branch', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'branch', 'feat/local')
    git(path.join(folder, 'remote.git'), 'branch', '-D', 'feat/remote')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'fetch' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git fetch --all --prune', status: 'succeeded' })
    expect(git(shop, 'branch', '-r')).not.toContain('origin/feat/remote')
    expect(git(shop, 'branch', '--list', 'feat/local')).toContain('feat/local')
  })

  it('never deletes a branch the forge of its integration protects, a pattern included', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'branch', 'release/1.0')
    git(shop, 'push', '-q', 'origin', 'release/1.0')
    git(shop, 'branch', 'feat/free')
    const integration = { type: 'pullRequests', slug: 'pulls', name: 'Pull requests' } as unknown as GitRepositorySetting['integrations'][number]
    const { page } = createPage([{ path: shop, integrations: [integration] }], ['release/*'])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'release/1.0', lost: 0 }] })).error).toMatch(/protected branch/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'origin/release/1.0' })).error).toMatch(/protected branch/)
    const listed = await page.branchList('shop')
    expect(listed.local.filter(branch => branch.protected).map(branch => branch.name)).toEqual(['main', 'release/1.0'])
    expect(listed.remote.find(branch => branch.name === 'origin/release/1.0')?.protected).toBe(true)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/free', lost: 0 }] })).error).toBeNull()
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
  })

  it('never force pushes to a protected branch or to a branch of another name', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'commit', '-q', '--allow-empty', '--amend', '-m', 'first, amended')
    const { page } = createPage([{ path: shop }])
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'push', force: true })).error).toMatch(/origin\/main is protected/)

    git(shop, 'switch', '-q', '-c', 'mine', '--track', 'origin/feat/remote')
    git(shop, 'commit', '-q', '--allow-empty', '--amend', '-m', 'rewritten')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'push', force: true })).error).toMatch(/another name/)
  })

  it('never pushes to a branch the checkout follows under another name, as git refuses by default', async () => {
    const shop = await createShopWithRemote()
    const remote = path.join(folder, 'remote.git')
    const before = git(remote, 'rev-parse', 'main')
    git(shop, 'switch', '-q', '-c', 'feat', '--track', 'origin/main')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'meant for feat')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'push' })).error).toMatch(/another name/)
    expect(await page.sync('shop', shop, 'push')).toMatchObject({ canRun: false, error: expect.stringMatching(/another name/) as string })
    expect(git(remote, 'rev-parse', 'main')).toBe(before)
  })

  it('replaces the remote branch on a forced push only while it holds nothing the checkout has not fetched', async () => {
    const shop = await createShopWithRemote()
    const remote = path.join(folder, 'remote.git')
    git(shop, 'switch', '-q', '-c', 'feat/remote', '--track', 'origin/feat/remote')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'pushed')
    git(shop, 'push', '-q')
    git(shop, 'commit', '-q', '--amend', '--allow-empty', '-m', 'pushed, amended')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'push' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'failed' })
    await page.run({ repository: 'shop', checkout: shop, action: 'push', force: true })
    const forced = await ended(page, 'shop')
    expect(forced.status).toBe('succeeded')
    expect(forced.label).toMatch(/^git push --force-with-lease=feat\/remote:origin\/feat\/remote --force-if-includes origin/)
    expect(git(remote, 'log', '-1', '--format=%s', 'feat/remote')).toBe('pushed, amended')

    git(folder, 'clone', '-q', remote, 'other')
    git(path.join(folder, 'other'), 'switch', '-q', 'feat/remote')
    git(path.join(folder, 'other'), 'commit', '-q', '--allow-empty', '-m', 'from someone else')
    git(path.join(folder, 'other'), 'push', '-q')
    git(shop, 'commit', '-q', '--amend', '--allow-empty', '-m', 'amended again')
    await page.run({ repository: 'shop', checkout: shop, action: 'push', force: true })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'failed' })
    expect(git(remote, 'log', '-1', '--format=%s', 'feat/remote')).toBe('from someone else')
  })

  it('pushes HEAD to the branch it follows, never another branch', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'switch', '-q', '-c', 'feat/remote', '--track', 'origin/feat/remote')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'pushed')
    git(shop, 'branch', '-f', 'main', 'HEAD')
    git(shop, 'config', 'push.default', 'matching')
    const before = git(path.join(folder, 'remote.git'), 'rev-parse', 'main')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'push' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git push origin HEAD:feat/remote', status: 'succeeded' })
    expect(git(path.join(folder, 'remote.git'), 'rev-parse', 'feat/remote')).toBe(git(shop, 'rev-parse', 'HEAD'))
    expect(git(path.join(folder, 'remote.git'), 'rev-parse', 'main')).toBe(before)
  })

  it('adds a worktree from a branch of a remote on a new branch following nothing, so that its first push makes a branch of its own', async () => {
    const shop = await createShopWithRemote()
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'feat-w', branch: 'feat/w', base: 'origin/main' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'for-each-ref', '--format=%(upstream)', 'refs/heads/feat/w')).toBe('')

    const first = git(shop, 'rev-parse', 'HEAD')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'later')
    await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'from-commit', branch: 'from-commit', base: first })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', 'from-commit')).toBe(first)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'x', branch: 'x', base: 'nope' })).error).toMatch(/not a branch or a commit/)

    git(shop, 'tag', 'twin', first)
    git(shop, 'branch', 'twin', 'HEAD')
    await page.run({ repository: 'shop', checkout: shop, action: 'worktreeAdd', name: 'from-branch', branch: 'from-branch', base: 'twin' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', 'from-branch')).toBe(git(shop, 'rev-parse', 'HEAD'))
    expect(git(shop, 'rev-parse', 'from-branch')).not.toBe(first)
  })

  it('runs one command at a time from the same place, even asked twice at once, and keeps the one before when the second is refused', async () => {
    const shop = await createShopWithRemote()
    const { page } = createPage([{ path: shop }])

    const results = await Promise.all([page.run({ repository: 'shop', checkout: shop, action: 'fetch' }), page.run({ repository: 'shop', checkout: shop, action: 'fetch' })])
    expect(results.map(result => result.error)).toEqual([null, 'a git command started from here is already running'])
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'switch', branch: 'nope' })).error).toMatch(/not a branch/)
    expect(await actionOf(page, 'shop')).toMatchObject({ label: 'git fetch --all --prune', status: 'succeeded' })
  })

  it('deletes a branch of a remote on that remote only', async () => {
    const shop = await createShopWithRemote()
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'origin/nope' })).error).toMatch(/not a branch of a remote/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'main' })).error).toMatch(/not a branch of a remote/)
    await page.run({ repository: 'shop', checkout: shop, action: 'branchDeleteRemote', branch: 'origin/feat/remote' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git push origin --delete feat/remote', status: 'succeeded' })
    expect(git(path.join(folder, 'remote.git'), 'branch', '--list')).not.toContain('feat/remote')
    expect(git(shop, 'branch', '--list', 'main')).toContain('main')
  })

  it('creates a lightweight and an annotated tag on a commit, refusing names git or the repository do not accept, pushes one to origin, deletes it there then here', async () => {
    const shop = await createShopWithRemote()
    const remote = path.join(folder, 'remote.git')
    const head = git(shop, 'rev-parse', 'HEAD')
    const { page } = createPage([{ path: shop }])

    for (const name of ['-x', 'bad..name', 'a b']) {
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'tagCreate', name, commit: head, message: '' })).error).toMatch(/not a new tag name/)
    }
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'tagCreate', name: 'v0', commit: 'main', message: '' })).error).toMatch(/not a commit/)
    await page.run({ repository: 'shop', checkout: shop, action: 'tagCreate', name: 'v1', commit: head.slice(0, 8), message: ' first release ' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: `git tag -a -m first release v1 ${head}`, status: 'succeeded' })
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'tagCreate', name: 'v1', commit: head, message: '' })).error).toMatch(/not a new tag name/)
    await page.run({ repository: 'shop', checkout: shop, action: 'tagCreate', name: 'light', commit: head, message: '' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    const { tags } = await page.branchList('shop')
    expect(tags).toHaveLength(2)
    expect(tags).toEqual(expect.arrayContaining([
      { name: 'v1', commit: head, message: 'first release', date: expect.any(Number) as number },
      { name: 'light', commit: head, message: null, date: expect.any(Number) as number }
    ]))
    expect(tags[0].date).toBeGreaterThan(Date.now() - 60000)

    await page.run({ repository: 'shop', checkout: shop, action: 'tagPush', tag: 'v1' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git push origin refs/tags/v1:refs/tags/v1', status: 'succeeded' })
    expect(git(remote, 'tag', '--list')).toBe('v1')
    await page.run({ repository: 'shop', checkout: shop, action: 'tagDeleteRemote', tag: 'v1' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(remote, 'tag', '--list')).toBe('')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'tagDelete', tag: 'nope' })).error).toMatch(/not a tag/)
    await page.run({ repository: 'shop', checkout: shop, action: 'tagDelete', tag: 'v1' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git tag -d -- v1', status: 'succeeded' })
    expect(git(shop, 'tag', '--list')).toBe('light')
  })

  it('deletes a tag whose name git would read as an option, made outside the page', async () => {
    const shop = await createRepository('shop')
    git(shop, 'update-ref', 'refs/tags/-f', 'HEAD')
    git(shop, 'tag', 'kept')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'tagDelete', tag: '-f' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'tag', '--list')).toBe('kept')
  })

  it('refuses to push a tag when the repository has several remotes and none is origin', async () => {
    const shop = await createRepository('shop')
    git(shop, 'remote', 'add', 'one', path.join(folder, 'one.git'))
    git(shop, 'remote', 'add', 'two', path.join(folder, 'two.git'))
    git(shop, 'tag', 'v1')
    const { page } = createPage([{ path: shop }])
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'tagPush', tag: 'v1' })).error).toMatch(/several remotes and no origin/)
  })

  it('makes a local branch follow a branch of a remote, then none', async () => {
    const shop = await createShopWithRemote()
    git(shop, 'branch', '--no-track', 'feat/x')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'upstreamSet', branch: 'feat/x', upstream: 'origin/nope' })).error).toMatch(/not a branch of a remote/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'upstreamSet', branch: 'nope', upstream: 'origin/feat/remote' })).error).toMatch(/not a local branch/)
    await page.run({ repository: 'shop', checkout: shop, action: 'upstreamSet', branch: 'feat/x', upstream: 'origin/feat/remote' })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', '--abbrev-ref', 'feat/x@{upstream}')).toBe('origin/feat/remote')
    expect((await page.branchList('shop')).local.find(branch => branch.name === 'feat/x')?.upstream).toBe('origin/feat/remote')
    await page.run({ repository: 'shop', checkout: shop, action: 'upstreamSet', branch: 'feat/x', upstream: null })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ label: 'git branch --unset-upstream feat/x', status: 'succeeded' })
    expect(() => git(shop, 'rev-parse', '--abbrev-ref', 'feat/x@{upstream}')).toThrow()
  })
})

describe('reflog and .gitignore', () => {
  it('reads the positions HEAD of a checkout held, the latest first, with what moved it there', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'second')
    git(shop, 'reset', '-q', '--hard', 'HEAD~1')
    const { page } = createPage([{ path: shop }])

    const { entries, error } = await page.reflog('shop', shop)
    expect(error).toBeNull()
    expect(entries.map(entry => [entry.selector, entry.subject])).toEqual([
      ['HEAD@{0}', 'reset: moving to HEAD~1'],
      ['HEAD@{1}', 'commit: second'],
      ['HEAD@{2}', 'commit (initial): first']
    ])
    expect(entries[0].hash).toBe(first)
    expect(entries[0].date).toBeGreaterThan(Date.now() - 60000)
    expect((await page.reflog('shop', path.join(folder, 'nope'))).error).not.toBeNull()
  })

  it('reads the reflog and the stashes alone when git is set to show the signatures of commits', async () => {
    const shop = await createRepository('shop')
    const gpg = path.join(folder, 'gpg.sh')
    await fs.writeFile(gpg, '#!/bin/sh\necho "gpg: checking a signature" >&2\nexit 1\n', { mode: 0o755 })
    const tree = git(shop, 'rev-parse', 'HEAD^{tree}')
    const signature = '-----BEGIN PGP SIGNATURE-----\n \n fake\n -----END PGP SIGNATURE-----'
    await fs.writeFile(path.join(folder, 'commit.txt'), `tree ${tree}\nparent ${git(shop, 'rev-parse', 'HEAD')}\nauthor Test <test@example.dev> 1700000000 +0000\ncommitter Test <test@example.dev> 1700000000 +0000\ngpgsig ${signature}\n\nsigned\n`)
    git(shop, 'update-ref', '-m', 'commit: signed', 'HEAD', git(shop, 'hash-object', '-t', 'commit', '-w', path.join(folder, 'commit.txt')))
    await fs.writeFile(path.join(shop, 'a.txt'), 'stashed\n')
    git(shop, 'stash', 'push', '-q', '-m', 'kept')
    git(shop, 'config', 'log.showSignature', 'true')
    git(shop, 'config', 'gpg.program', gpg)
    const { page } = createPage([{ path: shop }])

    expect((await page.reflog('shop', shop)).entries.map(entry => entry.subject)).toEqual(['reset: moving to HEAD', 'commit: signed', 'commit (initial): first'])
    expect((await page.stashList('shop')).stashes.map(stash => stash.subject)).toEqual(['On main: kept'])
  })

  it('leaves out an untracked file, its folder or its extension through the .gitignore of the checkout, each name written literally', async () => {
    const shop = await createRepository('shop')
    await fs.mkdir(path.join(shop, 'build'))
    await fs.writeFile(path.join(shop, 'build', 'out.js'), 'x\n')
    await fs.writeFile(path.join(shop, 'notes.log'), 'x\n')
    await fs.writeFile(path.join(shop, 'data.csv'), 'x\n')
    await fs.writeFile(path.join(shop, 'odd #name!.txt'), 'x\n')
    await fs.writeFile(path.join(shop, 'other.txt'), 'x\n')
    await fs.writeFile(path.join(shop, 'noext'), 'x\n')
    await fs.writeFile(path.join(shop, '.gitignore'), 'dist')
    const { page } = createPage([{ path: shop }])
    const ignore = async (file: string, kind: 'file' | 'folder' | 'extension'): Promise<GitActionState> => {
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: file, kind })).error).toBeNull()
      return ended(page, 'shop')
    }

    expect(await ignore('notes.log', 'file')).toMatchObject({ label: 'git check-ignore -q -- notes.log', status: 'succeeded' })
    expect(await ignore('build', 'folder')).toMatchObject({ status: 'succeeded' })
    expect(await ignore('odd #name!.txt', 'file')).toMatchObject({ status: 'succeeded' })
    expect(await ignore('data.csv', 'extension')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, '.gitignore'), 'utf8')).toBe('dist\n/notes.log\n/build/\n/odd\\ \\#name\\!.txt\n*.csv\n')
    expect(git(shop, 'status', '--porcelain')).toBe('?? .gitignore\n?? noext\n?? other.txt')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'notes.log', kind: 'file' })).error).toMatch(/not an untracked file/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'a.txt', kind: 'file' })).error).toMatch(/not an untracked file/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'noext', kind: 'extension' })).error).toMatch(/no extension/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: '../shop', kind: 'folder' })).error).toMatch(/not a folder holding untracked files/)
  })

  it('leaves out files through a pattern checked first or through .git/info/exclude, and stops tracking files, kept on disk', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'secret.env'), 'key\n')
    git(shop, 'add', 'secret.env')
    git(shop, 'commit', '-q', '-m', 'secret')
    await fs.mkdir(path.join(shop, 'logs'))
    await fs.writeFile(path.join(shop, 'logs', 'one.log'), 'x\n')
    await fs.writeFile(path.join(shop, 'notes.md'), 'x\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'logs/', kind: 'pattern', pattern: '*.txt', into: 'exclude' })).error).toMatch(/does not leave out logs\//)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'logs/', kind: 'pattern', pattern: ' ', into: 'exclude' })).error).toMatch(/pattern is empty/)
    expect(existsSync(path.join(shop, '.gitignore'))).toBe(false)
    expect(await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'logs/', kind: 'pattern', pattern: '*.log', into: 'exclude' })).toMatchObject({ error: null })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, '.git', 'info', 'exclude'), 'utf8')).toMatch(/\n\*\.log\n$/)
    expect(existsSync(path.join(shop, '.gitignore'))).toBe(false)

    await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'secret.env', kind: 'file', untrack: true })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, '.gitignore'), 'utf8')).toBe('/secret.env\n')
    expect(git(shop, 'status', '--porcelain').split('\n')).toEqual(['D  secret.env', '?? .gitignore', '?? notes.md'])
    expect(await fs.readFile(path.join(shop, 'secret.env'), 'utf8')).toBe('key\n')

    await page.run({ repository: 'shop', checkout: shop, action: 'untrack', path: 'a.txt' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain', '--', 'a.txt').split('\n')).toEqual(['D  a.txt', '?? a.txt'])
    await page.run({ repository: 'shop', checkout: shop, action: 'untrack', path: 'notes.md' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'failed' })
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'notes.md', kind: 'file', untrack: true })).error).toMatch(/notes\.md is not tracked/)
    git(shop, 'reset', '-q')
    const index = git(shop, 'ls-files')
    expect(index).toMatch(/secret\.env/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'untrack', path: './' })).error).toMatch(/whole checkout/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: '.', kind: 'folder', untrack: true })).error).toMatch(/whole checkout/)
    expect(git(shop, 'ls-files')).toBe(index)
  })

  it('writes nothing when git would refuse to stop tracking a file, and stops tracking a whole folder', async () => {
    const shop = await createRepository('shop')
    await fs.mkdir(path.join(shop, 'logs'))
    await fs.writeFile(path.join(shop, 'logs', 'one.log'), 'x\n')
    await fs.writeFile(path.join(shop, 'logs', 'two.log'), 'y\n')
    git(shop, 'add', 'logs')
    git(shop, 'commit', '-q', '-m', 'logs')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'a.txt'), 'changed again\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'a.txt', kind: 'file', untrack: true })).error).toMatch(/staged content different/)
    expect(existsSync(path.join(shop, '.gitignore'))).toBe(false)
    expect(git(shop, 'status', '--porcelain', '--', 'a.txt')).toBe('MM a.txt')

    await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: './logs/', kind: 'folder', untrack: true, into: 'exclude' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain', '--', 'logs').split('\n')).toEqual(['D  logs/one.log', 'D  logs/two.log'])
    expect(await fs.readFile(path.join(shop, '.git', 'info', 'exclude'), 'utf8')).toMatch(/\n\/logs\/\n$/)
  })

  it('checks a pattern against every file of a folder, alone, whatever template the person gives git', async () => {
    const shop = await createRepository('shop')
    await fs.mkdir(path.join(shop, 'mixed'))
    await fs.writeFile(path.join(shop, 'mixed', 'a.md'), 'x\n')
    await fs.writeFile(path.join(shop, 'mixed', 'b.log'), 'y\n')
    git(shop, 'add', 'mixed')
    git(shop, 'commit', '-q', '-m', 'mixed')
    await fs.writeFile(path.join(shop, 'notes.md'), 'x\n')
    const template = path.join(folder, 'template')
    await fs.mkdir(path.join(template, 'info'), { recursive: true })
    await fs.writeFile(path.join(template, 'info', 'exclude'), '*\n')
    const before = process.env.GIT_TEMPLATE_DIR
    process.env.GIT_TEMPLATE_DIR = template
    try {
      const { page } = createPage([{ path: shop }])
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'mixed/', kind: 'pattern', pattern: '*.log', untrack: true })).error).toMatch(/does not leave out mixed\/: mixed\/a\.md stay/)
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'notes.md', kind: 'pattern', pattern: '/nothing' })).error).toMatch(/does not leave out notes\.md$/)
      expect(existsSync(path.join(shop, '.gitignore'))).toBe(false)
      expect(git(shop, 'status', '--porcelain')).toBe('?? notes.md')
    } finally {
      if (before === undefined) {
        delete process.env.GIT_TEMPLATE_DIR
      } else {
        process.env.GIT_TEMPLATE_DIR = before
      }
    }
  })

  it('refuses a .gitignore that is not a file, leaving what it points to as it was', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(folder, 'outside'), 'kept\n')
    await fs.symlink(path.join(folder, 'outside'), path.join(shop, '.gitignore'))
    await fs.writeFile(path.join(shop, 'notes.log'), 'x\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'ignore', path: 'notes.log', kind: 'file' })).error).toMatch(/\.gitignore is not a file/)
    expect(await fs.readFile(path.join(folder, 'outside'), 'utf8')).toBe('kept\n')
    expect((await fs.lstat(path.join(shop, '.gitignore'))).isSymbolicLink()).toBe(true)
  })
})

describe('blame', () => {
  it('tells which commit last changed each line of a file on disk, the lines not committed yet apart', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'one\ntwo\n')
    git(shop, 'commit', '-q', '-am', 'second line')
    await fs.writeFile(path.join(shop, 'a.txt'), 'one\nlocal\ntwo\n')
    await fs.writeFile(path.join(shop, 'b.bin'), Buffer.from([0, 1, 2, 10]))
    git(shop, 'add', 'b.bin')
    git(shop, 'commit', '-q', '-m', 'binary')
    await fs.writeFile(path.join(shop, 'new.txt'), 'x\n')
    const { page } = createPage([{ path: shop }])
    const first = git(shop, 'rev-parse', 'HEAD~2')
    const second = git(shop, 'rev-parse', 'HEAD~1')

    const blame = await page.blame('shop', shop, 'a.txt')
    expect(blame.error).toBeNull()
    expect(blame.lines.map(line => line.text)).toEqual(['one', 'local', 'two'])
    expect(blame.lines[0].commit).toBe(first)
    expect(isUncommittedHash(blame.lines[1].commit)).toBe(true)
    expect(blame.lines[2].commit).toBe(second)
    expect(blame.commits[second]).toMatchObject({ author: 'Test', email: 'test@example.dev', summary: 'second line' })
    expect(blame.commits[second].time).toBeGreaterThan(0)

    expect((await page.blame('shop', shop, 'b.bin')).error).toMatch(/binary/)
    expect((await page.blame('shop', shop, 'new.txt')).error).toMatch(/no such path/)
    expect((await page.blame('shop', shop, '../outside.txt')).error).toMatch(/lies outside/)
  })

  it('blames a file as a commit holds it, without a checkout, and refuses a commit the repository does not hold', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    await fs.writeFile(path.join(shop, 'a.txt'), 'one\ntwo\n')
    git(shop, 'commit', '-q', '-am', 'second line')
    const { page } = createPage([{ path: shop }])

    const blame = await page.blame('shop', null, 'a.txt', first)
    expect(blame).toMatchObject({ checkout: null, commit: first, path: 'a.txt', error: null })
    expect(blame.lines).toEqual([{ commit: first, text: 'one' }])
    expect((await page.blame('shop', null, 'a.txt', 'f'.repeat(40))).error).toMatch(/not a commit/)
  })
})

describe('history of a file', () => {
  it('reads the history of a file from a checkout by pages, renames followed, and from a commit, or from HEAD for a commit the repository does not hold', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    await fs.writeFile(path.join(shop, 'a.txt'), 'one\ntwo\n')
    git(shop, 'commit', '-q', '-am', 'edit a')
    git(shop, 'mv', 'a.txt', 'b.txt')
    git(shop, 'commit', '-q', '-m', 'move a')
    const { page } = createPage([{ path: shop }])

    const whole = await page.fileHistory('shop', 7, { checkout: shop }, 'b.txt', null)
    expect(whole).toMatchObject({ request: 7, after: null, next: null, fallback: false, error: null })
    expect(whole.commits.map(entry => [entry.subject, entry.status, entry.path])).toEqual([['move a', 'R', 'b.txt'], ['edit a', 'M', 'a.txt'], ['first', 'A', 'a.txt']])

    const old = await page.fileHistory('shop', 8, { commit: first }, 'a.txt', null)
    expect(old.commits.map(entry => entry.subject)).toEqual(['first'])
    const missing = await page.fileHistory('shop', 9, { commit: 'f'.repeat(40) }, 'b.txt', null)
    expect(missing).toMatchObject({ fallback: true, error: null })
    expect(missing.commits).toHaveLength(3)
  })

  it('reads a next page only from commits of the repository, and refuses what is not a place of the history', async () => {
    const shop = await createRepository('shop')
    const { page } = createPage([{ path: shop }])

    expect((await page.fileHistory('shop', 1, { checkout: shop }, 'a.txt', { revisions: ['--all'], path: 'a.txt', skip: 0 })).error).toMatch(/not a commit/)
    expect((await page.fileHistory('shop', 1, { checkout: shop }, 'a.txt', { revisions: [], path: 'a.txt', skip: 0 })).error).toMatch(/not a place/)
    expect((await page.fileHistory('shop', 1, { checkout: shop }, 'a.txt', { revisions: [git(shop, 'rev-parse', 'HEAD')], path: 'a.txt', skip: -1 })).error).toMatch(/not a place/)
    expect((await page.fileHistory('shop', 1, 'HEAD' as never, 'a.txt', null)).error).toMatch(/not a place/)
  })

  it('compares the file on disk with its version in a commit, at the path it had there, only inside the checkout', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    git(shop, 'mv', 'a.txt', 'b.txt')
    git(shop, 'commit', '-q', '-m', 'move a')
    await fs.writeFile(path.join(shop, 'b.txt'), 'one\nlocal\n')
    const { page } = createPage([{ path: shop }])

    const diff = await page.diff({ repository: 'shop', worktree: shop, commit: first, from: 'a.txt', path: 'b.txt' })
    expect(diff).toMatchObject({ error: null, content: { kind: 'text', before: 'one\n', after: 'one\nlocal\n' } })
    expect((await page.diff({ repository: 'shop', worktree: shop, commit: first, from: 'a.txt', path: '../outside.txt' })).error).toMatch(/lies outside/)
  })

  it('brings a file back on disk as a commit holds it, refusing to lose its changes unless asked, its index left as it is', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    await fs.writeFile(path.join(shop, 'a.txt'), 'one\ntwo\n')
    git(shop, 'commit', '-q', '-am', 'edit a')
    await fs.writeFile(path.join(shop, 'a.txt'), 'local\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'restoreFile', commit: first, path: 'a.txt', overwrite: false })).error).toMatch(/confirm losing them/)
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('local\n')

    await page.run({ repository: 'shop', checkout: shop, action: 'restoreFile', commit: first, path: 'a.txt', overwrite: true })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('one\n')
    expect(git(shop, 'diff', '--cached', '--name-only')).toBe('')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'restoreFile', commit: first, path: '../outside.txt', overwrite: true })).error).toMatch(/lies outside/)
  })
})

describe('opening a file', () => {
  it('refuses a place not offered, a path outside the checkout and a link leading outside, before running anything', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(folder, 'secret.txt'), 'x\n')
    await fs.symlink(path.join(folder, 'secret.txt'), path.join(shop, 'link.txt'))
    const { page } = createPage([{ path: shop }])
    const before = process.env.PATH
    const gitOnly = path.join(folder, 'git-only')
    const gitProgram = (before ?? '').split(path.delimiter).map(entry => path.join(entry, 'git')).find(candidate => existsSync(candidate))
    await fs.mkdir(gitOnly)
    await fs.symlink(gitProgram ?? 'git', path.join(gitOnly, 'git'))
    process.env.PATH = gitOnly
    try {
      expect((await page.open('shop', shop, 'a.txt', 'shell' as never)).error).toMatch(/not a place/)
      expect((await page.open('shop', shop, '../secret.txt', 'reveal')).error).toMatch(/lies outside/)
      expect((await page.open('shop', shop, 'link.txt', 'editor')).error).toMatch(/leads outside/)
    } finally {
      process.env.PATH = before
    }
  })
})

describe('stashes', () => {
  it('stashes only what is staged, or everything while keeping the index as it is', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'b.txt'), 'b\n')
    git(shop, 'add', 'b.txt')
    git(shop, 'commit', '-q', '-m', 'b')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'b.txt'), 'unstaged\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, staged: true })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ label: 'git stash push --staged', status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('M b.txt')
    expect(git(shop, 'stash', 'show', '--name-only', 'stash@{0}')).toBe('a.txt')

    git(shop, 'stash', 'pop', '-q', '--index')
    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, keepIndex: true })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ label: 'git stash push --keep-index', status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('M  a.txt')
    expect(git(shop, 'stash', 'show', '--name-only', 'stash@{0}').split('\n')).toEqual(['a.txt', 'b.txt'])
  })

  it('stashes the whole changes of files apart, names taken as written, and refuses files git cannot stash apart', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'star*.txt'), 'star\n')
    await fs.writeFile(path.join(shop, 'starX.txt'), 'x\n')
    await fs.writeFile(path.join(shop, 'old.txt'), 'old\n')
    await fs.writeFile(path.join(shop, 'gone.txt'), 'gone\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'files')
    await fs.writeFile(path.join(shop, 'star*.txt'), 'star changed\n')
    await fs.writeFile(path.join(shop, 'starX.txt'), 'x changed\n')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged then changed\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['star*.txt', 'a.txt', 'new.txt'] })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('M starX.txt')
    expect(git(shop, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').split('\n')).toEqual(['a.txt', 'new.txt', 'star*.txt'])

    git(shop, 'mv', 'old.txt', 'renamed.txt')
    git(shop, 'rm', '-q', 'gone.txt')
    const stashes = git(shop, 'stash', 'list')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['renamed.txt'] })).error).toMatch(/renamed\.txt is renamed or copied in the index/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['gone.txt'] })).error).toMatch(/gone\.txt is deleted in the index/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['b.txt'] })).error).toMatch(/not among the changes shown/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, staged: true, paths: ['starX.txt'] })).error).toMatch(/nothing else asked/)
    await fs.writeFile(path.join(shop, 'added.txt'), 'added\n')
    git(shop, 'add', 'added.txt')
    await fs.rm(path.join(shop, 'added.txt'))
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['added.txt'] })).error).toMatch(/added\.txt is added in the index then deleted/)
    await fs.writeFile(path.join(shop, 'intent.txt'), 'intent\n')
    git(shop, 'add', '-N', 'intent.txt')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['starX.txt'] })).error).toMatch(/intent\.txt is added with intent to add/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: Array.from({ length: 1001 }, (_, index) => `f${index}`) })).error).toMatch(/more than a stash of some files takes/)
    expect(git(shop, 'stash', 'list')).toBe(stashes)
  })

  it('stashes files apart keeping their staged changes in the checkout, refusing an untracked file then', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'c.txt'), 'c1\n')
    await fs.writeFile(path.join(shop, 'd.txt'), 'd1\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'files')
    await fs.writeFile(path.join(shop, 'a.txt'), 'staged\n')
    git(shop, 'add', 'a.txt')
    await fs.writeFile(path.join(shop, 'c.txt'), 'c2\n')
    git(shop, 'add', 'c.txt')
    await fs.writeFile(path.join(shop, 'c.txt'), 'c3\n')
    await fs.writeFile(path.join(shop, 'd.txt'), 'd2\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: 'kept', untracked: false, keepIndex: true, paths: ['a.txt', 'new.txt'] })).error).toMatch(/new\.txt is not tracked/)
    expect(git(shop, 'stash', 'list')).toBe('')
    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: 'kept', untracked: false, keepIndex: true, paths: ['a.txt', 'c.txt'] })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain').split('\n')).toEqual(['M  a.txt', 'M  c.txt', ' M d.txt', '?? new.txt'])
    expect(await fs.readFile(path.join(shop, 'c.txt'), 'utf8')).toBe('c2\n')
    expect(git(shop, 'stash', 'list')).toMatch(/kept$/)
    expect(git(shop, 'show', 'stash@{0}:c.txt')).toBe('c3')
  })

  it('refuses to stash apart a file with a conflict', async () => {
    const shop = await createRepository('shop')
    git(shop, 'switch', '-q', '-c', 'other')
    await fs.writeFile(path.join(shop, 'a.txt'), 'other\n')
    git(shop, 'commit', '-q', '-am', 'other')
    git(shop, 'switch', '-q', 'main')
    await fs.writeFile(path.join(shop, 'a.txt'), 'main\n')
    git(shop, 'commit', '-q', '-am', 'main')
    expect(() => git(shop, 'merge', '-q', 'other')).toThrow()
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: false, paths: ['a.txt'] })).error).toMatch(/a\.txt has a conflict/)
  })

  it('stashes the changes of a checkout with its untracked files, and pops them back, the stash kept when they conflict', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'stashed\n')
    await fs.writeFile(path.join(shop, 'new.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: 'half done', untracked: true })
    const pushed = await ended(page, 'shop', 'stash')
    expect(pushed).toMatchObject({ label: 'git stash push --include-untracked -m half done', status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('')
    const [stash] = (await page.stashList('shop')).stashes
    expect(stash).toMatchObject({ index: 0, subject: 'On main: half done', untracked: true })
    expect((await page.stashFiles('shop', stash.hash)).files.map(file => file.path)).toEqual(['a.txt', 'new.txt'])
    expect((await page.diff({ repository: 'shop', stash: stash.hash, path: 'new.txt' })).content).toEqual({ kind: 'text', before: '', after: 'new\n' })
    expect((await page.stashFiles('shop', git(shop, 'rev-parse', 'HEAD'))).error).toMatch(/not a stash/)

    await fs.writeFile(path.join(shop, 'a.txt'), 'other\n')
    git(shop, 'commit', '-q', '-am', 'other')
    await page.run({ repository: 'shop', checkout: shop, action: 'stashApply', stash: stash.hash, index: 0, pop: true })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'conflicts', folder: shop })
    expect((await page.stashList('shop')).stashes.map(entry => entry.hash)).toEqual([stash.hash])
    expect((await page.repositoryChanged('shop')).repositories[0].stashAction).toMatchObject({ status: 'conflicts' })
    git(shop, 'add', 'a.txt')
    expect((await page.checkoutChanged('shop', shop)).repositories[0].stashAction).toMatchObject({ status: 'resolved' })
    expect((await page.repositoryChanged('shop')).repositories[0].stashAction).toMatchObject({ status: 'resolved' })
  })

  it('acts on a stash only while it is still at the place it was seen', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'first\n')
    git(shop, 'stash', 'push', '-q', '-m', 'first')
    const { page } = createPage([{ path: shop }])
    const [first] = (await page.stashList('shop')).stashes
    await fs.writeFile(path.join(shop, 'a.txt'), 'second\n')
    git(shop, 'stash', 'push', '-q', '-m', 'second')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [{ stash: first.hash, index: 0 }] })).error).toMatch(/stashes changed/)
    expect((await page.stashList('shop')).stashes).toHaveLength(2)
    await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [{ stash: first.hash, index: 1 }] })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ label: 'git stash drop stash@{1}', status: 'succeeded' })
    expect((await page.stashList('shop')).stashes.map(entry => entry.subject)).toEqual(['On main: second'])
  })

  it('drops several stashes at once, the last first, refusing them all when one moved', async () => {
    const shop = await createRepository('shop')
    for (const name of ['alpha', 'beta', 'gamma', 'delta']) {
      await fs.writeFile(path.join(shop, 'a.txt'), `${name}\n`)
      git(shop, 'stash', 'push', '-q', '-m', name)
    }
    const { page } = createPage([{ path: shop }])
    const stashes = (await page.stashList('shop')).stashes
    const [four, three, two, one] = stashes

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [{ stash: four.hash, index: 0 }, { stash: two.hash, index: 1 }] })).error).toMatch(/stashes changed/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [{ stash: four.hash, index: 0 }, { stash: four.hash, index: 0 }] })).error).toMatch(/twice/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [] })).error).toMatch(/no stash to drop/)
    expect((await page.stashList('shop')).stashes).toHaveLength(4)

    await page.run({ repository: 'shop', checkout: shop, action: 'stashDrop', stashes: [{ stash: four.hash, index: 0 }, { stash: two.hash, index: 2 }, { stash: one.hash, index: 3 }] })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'succeeded' })
    expect((await page.stashList('shop')).stashes.map(entry => entry.hash)).toEqual([three.hash])
  })

  it('brings back files of a stash, tracked and untracked together, refusing to lose their changes unless accepted', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'from the stash\n')
    await fs.writeFile(path.join(shop, 'b.txt'), 'untracked of the stash\n')
    git(shop, 'stash', 'push', '-q', '-u', '-m', 'files')
    await fs.writeFile(path.join(shop, 'a.txt'), 'local change\n')
    const { page } = createPage([{ path: shop }])
    const [stash] = (await page.stashList('shop')).stashes

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: ['a.txt'], overwrite: false })).error).toMatch(/a\.txt has changes/)
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('local change\n')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: ['b.txt', 'missing.txt'], overwrite: true })).error).toMatch(/no file missing\.txt/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: [], overwrite: true })).error).toMatch(/no file to bring back/)
    await expect(fs.access(path.join(shop, 'b.txt'))).rejects.toThrow()

    await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: ['a.txt', 'b.txt'], overwrite: true })
    expect(await ended(page, 'shop', 'stash')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('from the stash\n')
    expect(await fs.readFile(path.join(shop, 'b.txt'), 'utf8')).toBe('untracked of the stash\n')
    expect((await page.stashList('shop')).stashes).toHaveLength(1)
  })

  it('refuses to bring back an untracked file of a stash over a file there, ignored included, unless accepted', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'local.env'), 'from the stash\n')
    git(shop, 'stash', 'push', '-q', '-u', '-m', 'env')
    await fs.writeFile(path.join(shop, '.git', 'info', 'exclude'), 'local.env\n')
    await fs.writeFile(path.join(shop, 'local.env'), 'written since, ignored\n')
    const { page } = createPage([{ path: shop }])
    const [stash] = (await page.stashList('shop')).stashes

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: ['local.env'], overwrite: false })).error).toMatch(/local\.env has changes/)
    expect(await fs.readFile(path.join(shop, 'local.env'), 'utf8')).toBe('written since, ignored\n')
  })

  it('refuses to bring back a tracked file of a stash over the same file there, untracked and ignored, unless accepted', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'g.cfg'), 'tracked\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'g')
    await fs.writeFile(path.join(shop, 'g.cfg'), 'stashed\n')
    git(shop, 'stash', 'push', '-q')
    git(shop, 'rm', '-q', '--cached', 'g.cfg')
    git(shop, 'commit', '-q', '-m', 'untrack g')
    await fs.writeFile(path.join(shop, '.git', 'info', 'exclude'), 'g.cfg\n')
    await fs.writeFile(path.join(shop, 'g.cfg'), 'local, ignored\n')
    const { page } = createPage([{ path: shop }])
    const [stash] = (await page.stashList('shop')).stashes

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashRestoreFiles', stash: stash.hash, index: 0, paths: ['g.cfg'], overwrite: false })).error).toMatch(/g\.cfg has changes/)
    expect(await fs.readFile(path.join(shop, 'g.cfg'), 'utf8')).toBe('local, ignored\n')
  })

  it('runs one thing at a time in a checkout, whatever tab started it, staging included', async () => {
    const shop = await createRepository('shop')
    const hook = path.join(shop, '.git', 'hooks', 'pre-commit')
    await fs.writeFile(hook, '#!/bin/sh\nsleep 30 &\nwait\n')
    await fs.chmod(hook, 0o755)
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    await fs.writeFile(path.join(shop, 'b.txt'), 'new\n')
    git(shop, 'add', 'a.txt')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'slow' })
    await vi.waitFor(async () => expect((await actionOf(page, 'shop'))?.status).toBe('running'))
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'stashPush', message: '', untracked: true })).error).toMatch(/already running in this checkout/)
    expect((await page.stage('shop', shop, ['b.txt'], true)).error).toMatch(/already running in this checkout/)
    expect((await page.discard('shop', shop, ['b.txt'])).error).toMatch(/already running in this checkout/)
    await page.action('shop', shop, true)
    expect(await ended(page, 'shop')).toMatchObject({ status: 'stopped' })
    await expect(fs.access(path.join(shop, '.git', 'index.lock'))).rejects.toThrow()
    expect((await page.stage('shop', shop, ['b.txt'], true)).error).toBeNull()
  })

  it('runs changes asked together in a checkout one after the other, none refused', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    await fs.writeFile(path.join(shop, 'b.txt'), 'new\n')
    await fs.writeFile(path.join(shop, 'c.txt'), 'new\n')
    const { page } = createPage([{ path: shop }])
    await page.repositories()

    const results = await Promise.all([page.stage('shop', shop, ['a.txt'], true), page.stage('shop', shop, ['b.txt'], true), page.stage('shop', shop, ['c.txt'], true)])
    expect(results.map(result => result.error)).toEqual([null, null, null])
    expect(git(shop, 'status', '--porcelain').split('\n')).toEqual(['M  a.txt', 'A  b.txt', 'A  c.txt'])
  })

  it('never starts git once stopped during the checks of a command', async () => {
    const shop = await createRepository('shop')
    git(shop, 'branch', 'feat/old')
    let release = (): void => undefined
    const checked = new Promise<void>(resolve => {
      release = resolve
    })
    const pulls = { slug: 'pulls', name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/shop', provider: { name: 'github', label: 'GitHub' }, filters: [], agentActions: [], refresh: 0 }
    const config = { adt: { sidebar: { git: true }, git: { repositories: [{ path: shop, integrations: [pulls], restore: null }], ignore: [], list: null, conflictPrompt: '', sort: 'config', order: [], groups: [] } }, projects: {} } as unknown as RuntimeConfig
    const page = new DevtoolGitPage({ config: () => config, publish: async () => undefined, forgeProtected: async () => checked.then(() => []), forgeAvatars: async () => ({}), media: new GitMediaShelf() })
    pages.push(page)
    await page.repositories()

    const started = page.run({ repository: 'shop', checkout: shop, action: 'branchDelete', branches: [{ branch: 'feat/old', lost: 0 }] })
    await vi.waitFor(async () => expect((await actionOf(page, 'shop', 'branches'))?.status).toBe('running'))
    await page.action('shop', 'branches', true)
    release()
    expect((await started).error).toBeNull()
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'stopped' })
    expect(git(shop, 'branch', '--list', 'feat/old')).toContain('feat/old')
  })
})

/**
 * Runs git where it is expected to stop on conflicts, its failure ignored.
 * @param cwd The folder.
 * @param args The arguments of git.
 */
function gitConflicting (cwd: string, ...args: string[]): void {
  try {
    git(cwd, ...args)
  } catch {
    return
  }
  throw new Error(`git ${args.join(' ')} did not conflict`)
}

/**
 * Creates a repository whose `main` and `other` branches change `a.txt` each their own way, `main` checked out.
 * @param name The name of its folder.
 * @param ours The text of `a.txt` on `main`.
 * @param theirs The text of `a.txt` on `other`, null to delete it there.
 * @returns Its folder.
 */
async function createDiverged (name: string, ours: string | Buffer, theirs: string | null): Promise<string> {
  const repository = await createRepository(name)
  git(repository, 'switch', '-q', '-c', 'other')
  if (theirs === null) {
    git(repository, 'rm', '-q', 'a.txt')
  } else {
    await fs.writeFile(path.join(repository, 'a.txt'), theirs)
  }
  git(repository, 'commit', '-q', '-am', 'theirs')
  git(repository, 'switch', '-q', 'main')
  await fs.writeFile(path.join(repository, 'a.txt'), ours)
  git(repository, 'commit', '-q', '-am', 'ours')
  return repository
}

describe('conflicts', () => {
  it('keeps a command stopped on conflicts as it is when a status read before it ended shows none', async () => {
    const origin = await createRepository('origin')
    git(folder, 'clone', '-q', origin, 'shop')
    const shop = path.join(folder, 'shop')
    await fs.writeFile(path.join(origin, 'a.txt'), 'theirs\n')
    git(origin, 'commit', '-q', '-am', 'theirs')
    await fs.writeFile(path.join(shop, 'a.txt'), 'ours\n')
    git(shop, 'commit', '-q', '-am', 'ours')
    const { page } = createPage([{ path: shop }])
    await page.repositories()

    const bin = path.join(folder, 'bin')
    const armed = path.join(folder, 'armed')
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
    await fs.mkdir(bin)
    await fs.writeFile(path.join(bin, 'git'), [
      '#!/bin/sh',
      'case " $* " in',
      `  *" status "*) if [ -f '${armed}' ]; then rm '${armed}'; '${real}' "$@" > '${folder}/status.out'; code=$?; touch '${folder}/status.read'; sleep 1; cat '${folder}/status.out'; exit $code; fi ;;`,
      `  *" pull "*) while [ ! -f '${folder}/status.read' ]; do sleep 0.05; done ;;`,
      'esac',
      `exec '${real}' "$@"`
    ].join('\n'), { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`)

    await page.run({ repository: 'shop', checkout: shop, action: 'pull', mode: 'merge' })
    await fs.writeFile(armed, '')
    await page.repositories()
    expect(await ended(page, 'shop')).toMatchObject({ status: 'conflicts' })
  })

  it('stops a pull on its conflicts, writes a resolution only over the file read, its mode kept, then continues the merge', async () => {
    const origin = await createRepository('origin')
    await fs.writeFile(path.join(origin, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    git(origin, 'add', '.')
    git(origin, 'commit', '-q', '-m', 'script')
    git(folder, 'clone', '-q', origin, 'shop')
    const shop = path.join(folder, 'shop')
    await fs.writeFile(path.join(origin, 'run.sh'), '#!/bin/sh\necho theirs\n')
    git(origin, 'commit', '-q', '-am', 'theirs')
    await fs.writeFile(path.join(shop, 'run.sh'), '#!/bin/sh\necho ours\n')
    git(shop, 'commit', '-q', '-am', 'ours')
    const { page } = createPage([{ path: shop }])

    await page.run({ repository: 'shop', checkout: shop, action: 'pull', mode: 'merge' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git pull --no-rebase --no-edit', status: 'conflicts' })
    expect((await page.repositories()).repositories[0].checkouts[0]).toMatchObject({ operation: 'merge', changes: [{ status: 'UU', path: 'run.sh' }] })
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictContinue' })).error).toMatch(/still conflict/)

    const read = await page.conflict('shop', shop, 'run.sh')
    expect(read).toMatchObject({ ours: { text: '#!/bin/sh\necho ours\n' }, theirs: { text: '#!/bin/sh\necho theirs\n' }, base: { text: '#!/bin/sh\n' }, error: null })
    expect(read.current).toMatchObject({ kind: 'text', text: expect.stringContaining('<<<<<<<') as unknown })
    await fs.appendFile(path.join(shop, 'run.sh'), 'echo edited elsewhere\n')
    const resolution = { repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'run.sh', take: 'content', content: '#!/bin/sh\necho both\n' } as const
    expect((await page.run({ ...resolution, seen: read.seen })).error).toMatch(/changed since it was read/)
    expect(await fs.readFile(path.join(shop, 'run.sh'), 'utf8')).toMatch(/echo edited elsewhere\n$/)

    expect((await page.run({ ...resolution, seen: (await page.conflict('shop', shop, 'run.sh')).seen })).error).toBeNull()
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git --literal-pathspecs add -- run.sh', status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'run.sh'), 'utf8')).toBe('#!/bin/sh\necho both\n')
    expect(git(shop, 'ls-files', '-s', 'run.sh')).toMatch(/^100755 /)
    expect(await fs.readdir(shop)).not.toContainEqual(expect.stringMatching(/\.resolve-/))

    await page.run({ repository: 'shop', checkout: shop, action: 'conflictContinue' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git commit --no-edit', status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%p').split(' ')).toHaveLength(2)
    expect((await page.repositories()).repositories[0].checkouts[0].operation).toBeNull()
  })

  it('takes a side as it is, deletes a file a side deleted, skips the commit of a cherry-pick left empty, and aborts a merge', async () => {
    const shop = await createDiverged('shop', 'ours\n', 'theirs\n')
    const { page } = createPage([{ path: shop }])

    gitConflicting(shop, 'cherry-pick', 'other')
    expect((await page.repositories()).repositories[0].checkouts[0].operation).toBe('cherry-pick')
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'ours', content: '', seen: null })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe('ours\n')
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictContinue' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git cherry-pick --continue', status: 'failed' })
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictSkip' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git cherry-pick --skip', status: 'succeeded' })
    expect((await page.repositories()).repositories[0].checkouts[0].operation).toBeNull()

    gitConflicting(shop, 'merge', 'other')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictSkip' })).error).toMatch(/merge cannot skip/)
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictAbort' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git merge --abort', status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('')

    const deleted = await createDiverged('deleted', 'ours\n', null)
    const second = createPage([{ path: deleted }]).page
    gitConflicting(deleted, 'merge', 'other')
    expect((await second.conflict('deleted', deleted, 'a.txt')).theirs).toEqual({ kind: 'absent' })
    await second.run({ repository: 'deleted', checkout: deleted, action: 'conflictResolve', path: 'a.txt', take: 'theirs', content: '', seen: null })
    expect(await ended(second, 'deleted')).toMatchObject({ label: 'git --literal-pathspecs rm -q -- a.txt', status: 'succeeded' })
    expect(git(deleted, 'status', '--porcelain')).toBe('D  a.txt')
  })

  it('resolves a file starting with a byte order mark, the mark kept', async () => {
    const mark = String.fromCharCode(0xfeff)
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'a.txt'), `${mark}head\nbase\n`)
    git(shop, 'commit', '-q', '-am', 'bom')
    git(shop, 'switch', '-q', '-c', 'other')
    await fs.writeFile(path.join(shop, 'a.txt'), `${mark}head\ntheirs\n`)
    git(shop, 'commit', '-q', '-am', 'theirs')
    git(shop, 'switch', '-q', 'main')
    await fs.writeFile(path.join(shop, 'a.txt'), `${mark}head\nours\n`)
    git(shop, 'commit', '-q', '-am', 'ours')
    gitConflicting(shop, 'merge', 'other')
    const { page } = createPage([{ path: shop }])

    const { seen } = await page.conflict('shop', shop, 'a.txt')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'content', content: `${mark}head\nboth\n`, seen })).error).toBeNull()
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toBe(`${mark}head\nboth\n`)
  })

  it('continues a rebase, which opens an editor even without a terminal, without any editor whatever GIT_EDITOR says', async () => {
    const shop = await createDiverged('shop', 'ours\n', 'theirs\n')
    git(shop, 'switch', '-q', 'other')
    gitConflicting(shop, 'rebase', 'main')
    vi.stubEnv('GIT_EDITOR', 'false')
    const { page } = createPage([{ path: shop }])

    const { seen } = await page.conflict('shop', shop, 'a.txt')
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'content', content: 'merged\n', seen })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    await page.run({ repository: 'shop', checkout: shop, action: 'conflictContinue' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git rebase --continue', status: 'succeeded' })
    expect(git(shop, 'log', '-2', '--format=%s')).toBe('theirs\nours')
    expect((await page.repositories()).repositories[0].checkouts[0].operation).toBeNull()
  })

  it('takes a side or deletes the file only while the file is the one read, when its fingerprint is given', async () => {
    const shop = await createDiverged('shop', 'ours\n', 'theirs\n')
    gitConflicting(shop, 'merge', 'other')
    const { page } = createPage([{ path: shop }])
    const { seen } = await page.conflict('shop', shop, 'a.txt')
    await fs.appendFile(path.join(shop, 'a.txt'), 'edited elsewhere\n')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'theirs', content: '', seen })).error).toMatch(/changed since it was read/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'delete', content: '', seen })).error).toMatch(/changed since it was read/)
    expect(await fs.readFile(path.join(shop, 'a.txt'), 'utf8')).toMatch(/edited elsewhere\n$/)
  })

  it('refuses to write a resolution over a file that is not UTF-8 text, and over a file that does not conflict', async () => {
    const shop = await createDiverged('shop', Buffer.from('caf\xe9 ours\n', 'latin1'), 'café theirs\n')
    const { page } = createPage([{ path: shop }])
    gitConflicting(shop, 'merge', 'other')
    const { seen } = await page.conflict('shop', shop, 'a.txt')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'a.txt', take: 'content', content: 'café\n', seen })).error).toMatch(/not UTF-8 text/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'conflictResolve', path: 'b.txt', take: 'ours', content: '', seen: null })).error).not.toBeNull()
    expect(git(shop, 'status', '--porcelain')).toBe('UU a.txt')
  })

  it('gives the prompt of an agent resolving the conflicts, and tells a command failing during a merge from one stopping on conflicts', async () => {
    const shop = await createDiverged('shop', 'ours\n', 'theirs\n')
    const { page } = createPage([{ path: shop }])
    expect((await page.conflictPrompt('shop', shop)).error).toMatch(/no file conflicts/)

    gitConflicting(shop, 'merge', 'other')
    expect(await page.conflictPrompt('shop', shop)).toEqual({ repository: 'shop', checkout: shop, prompt: 'Fix the merge on main:\n- a.txt', error: null })
    await page.run({ repository: 'shop', checkout: shop, action: 'switch', branch: 'other' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'failed' })
  })
})

describe('merging and rebasing branches', () => {
  it('merges a branch into the branch of the checkout and rebases it onto another, a conflict stopping on it', async () => {
    const shop = await createRepository('shop')
    git(shop, 'switch', '-q', '-c', 'feature')
    await fs.writeFile(path.join(shop, 'b.txt'), 'feature\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'feature b')
    git(shop, 'switch', '-q', 'main')
    await fs.writeFile(path.join(shop, 'c.txt'), 'main\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'main c')
    vi.stubEnv('GIT_EDITOR', 'false')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'merge', branch: 'nope' })).error).toMatch(/not a branch/)
    await page.run({ repository: 'shop', checkout: shop, action: 'merge', branch: 'feature' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git merge --no-edit feature', status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%p').split(' ')).toHaveLength(2)

    git(shop, 'reset', '-q', '--hard', 'HEAD~1')
    await page.run({ repository: 'shop', checkout: shop, action: 'rebase', branch: 'feature' })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git rebase feature', status: 'succeeded' })
    expect(git(shop, 'log', '--format=%s')).toBe('main c\nfeature b\nfirst')

    git(shop, 'switch', '-q', 'feature')
    await fs.writeFile(path.join(shop, 'c.txt'), 'feature\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'feature c')
    git(shop, 'switch', '-q', 'main')
    git(shop, 'reset', '-q', '--hard', 'HEAD~1')
    await fs.writeFile(path.join(shop, 'c.txt'), 'main\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'main c again')
    await page.run({ repository: 'shop', checkout: shop, action: 'merge', branch: 'feature' })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'conflicts' })
    expect((await page.repositories()).repositories[0].checkouts[0].operation).toBe('merge')
  })
})

describe('commits of the history', () => {
  it('cherry-picks and reverts a commit, a merge against its first parent, without any editor', async () => {
    const shop = await createRepository('shop')
    git(shop, 'switch', '-q', '-c', 'side')
    await fs.writeFile(path.join(shop, 'b.txt'), 'side\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'side b')
    const picked = git(shop, 'rev-parse', 'HEAD')
    git(shop, 'switch', '-q', 'main')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'main moves on')
    vi.stubEnv('GIT_EDITOR', 'false')
    const { page } = createPage([{ path: shop }])

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'cherryPick', commit: 'HEAD' })).error).toMatch(/not a commit/)
    await page.run({ repository: 'shop', checkout: shop, action: 'cherryPick', commit: picked })
    expect(await ended(page, 'shop')).toMatchObject({ label: `git cherry-pick ${picked}`, status: 'succeeded' })
    expect(await fs.readFile(path.join(shop, 'b.txt'), 'utf8')).toBe('side\n')

    await page.run({ repository: 'shop', checkout: shop, action: 'revert', commit: git(shop, 'rev-parse', 'HEAD') })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%s')).toBe('Revert "side b"')
    await expect(fs.access(path.join(shop, 'b.txt'))).rejects.toThrow()

    git(shop, 'merge', '-q', '--no-ff', '--no-edit', 'side')
    const merge = git(shop, 'rev-parse', 'HEAD')
    await page.run({ repository: 'shop', checkout: shop, action: 'revert', commit: merge })
    expect(await ended(page, 'shop')).toMatchObject({ label: `git revert --no-edit -m 1 ${merge}`, status: 'succeeded' })
    await expect(fs.access(path.join(shop, 'b.txt'))).rejects.toThrow()
  })

  it('checks out a commit alone, resets the branch to a commit three ways, and creates a branch from a commit', async () => {
    const shop = await createRepository('shop')
    const first = git(shop, 'rev-parse', 'HEAD')
    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    git(shop, 'commit', '-q', '-am', 'two')
    const { page } = createPage([{ path: shop }])
    const head = (): string => git(shop, 'rev-parse', 'HEAD')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: first, mode: 'hard', head: first })).error).toMatch(/HEAD moved/)
    await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: first, mode: 'soft', head: head() })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'status', '--porcelain')).toBe('M  a.txt')
    git(shop, 'commit', '-q', '-m', 'two again')
    await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: first, mode: 'mixed', head: head() })
    await ended(page, 'shop')
    expect(git(shop, 'status', '--porcelain')).toBe('M a.txt')
    await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: first, mode: 'hard', head: head() })
    await ended(page, 'shop')
    expect(git(shop, 'status', '--porcelain')).toBe('')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: first, mode: 'keep' as 'hard', head: head() })).error).toMatch(/not a way to reset/)

    await page.run({ repository: 'shop', checkout: shop, action: 'branchCreate', name: 'from-first', base: first })
    expect(await ended(page, 'shop', 'branches')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', 'from-first')).toBe(first)
    await page.run({ repository: 'shop', checkout: shop, action: 'checkoutCommit', commit: first })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD')
  })

  it('undoes the last commit, its changes kept staged, never the first commit, and amends the last commit', async () => {
    const shop = await createRepository('shop')
    const { page } = createPage([{ path: shop }])
    const head = (): string => git(shop, 'rev-parse', 'HEAD')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'undoCommit', head: head() })).error).toMatch(/first commit/)

    await fs.writeFile(path.join(shop, 'a.txt'), 'two\n')
    const before = head()
    git(shop, 'commit', '-q', '-am', 'two')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'undoCommit', head: before })).error).toMatch(/HEAD moved/)
    await page.run({ repository: 'shop', checkout: shop, action: 'undoCommit', head: head() })
    expect(await ended(page, 'shop')).toMatchObject({ label: 'git reset --soft HEAD~1', status: 'succeeded' })
    expect(git(shop, 'log', '-1', '--format=%s')).toBe('first')
    expect(git(shop, 'status', '--porcelain')).toBe('M  a.txt')

    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'amended', amend: true })).error).toMatch(/HEAD moved/)
    await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'first, amended', amend: true, head: head() })
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'log', '--format=%s')).toBe('first, amended')
    expect(git(shop, 'status', '--porcelain')).toBe('')
  })

  it('never undoes nor amends a commit while a merge runs in the checkout', async () => {
    const shop = await createDiverged('shop', 'ours\n', 'theirs\n')
    gitConflicting(shop, 'merge', 'other')
    const { page } = createPage([{ path: shop }])
    const head = git(shop, 'rev-parse', 'HEAD')
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'undoCommit', head })).error).toMatch(/a merge runs/)
    expect((await page.run({ repository: 'shop', checkout: shop, action: 'commit', message: 'x', amend: true, head })).error).toMatch(/a merge runs/)
  })

  it('never resets, undoes nor amends while git am or a series of cherry-picks runs in the checkout', async () => {
    const shop = await createRepository('shop')
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'second')
    const head = git(shop, 'rev-parse', 'HEAD')
    const { page } = createPage([{ path: shop }])
    for (const mark of ['rebase-apply', 'sequencer']) {
      await fs.mkdir(path.join(shop, '.git', mark))
      if (mark === 'rebase-apply') {
        await fs.writeFile(path.join(shop, '.git', mark, 'applying'), '')
      }
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'undoCommit', head })).error).toMatch(/git am, or a series/)
      expect((await page.run({ repository: 'shop', checkout: shop, action: 'reset', commit: head, mode: 'hard', head })).error).toMatch(/git am, or a series/)
      await fs.rm(path.join(shop, '.git', mark), { recursive: true })
    }
    expect(git(shop, 'rev-parse', 'HEAD')).toBe(head)
  })
})

describe('pictures of the authors', () => {
  /**
   * Names authors by their emails, each named after the part before its `@`.
   * @param emails The emails.
   * @returns The authors.
   */
  const authors = (...emails: string[]): GitAvatarAuthor[] => emails.map(email => ({ email, name: email.split('@')[0] }))
  /** Two persons of the forge. */
  const ada: GitAvatar = { url: 'https://avatars.example.dev/ada', username: 'ada' }
  const bob: GitAvatar = { url: 'https://avatars.example.dev/bob', username: 'bob' }

  it('reads each email once from the forge of the repository, leaves out pictures from Gravatar or not over HTTPS but not the usernames, and none without a forge', async () => {
    const shop = await createRepository('shop')
    const asked: GitAvatarAuthor[][] = []
    const integration = { type: 'pullRequests', slug: 'pulls', name: 'Pull requests' } as unknown as GitRepositorySetting['integrations'][number]
    const { page } = createPage([{ path: shop, integrations: [integration] }], [], async (_key, wanted) => {
      asked.push([...wanted])
      return { 'ada@example.dev': ada, 'bob@example.dev': { url: 'https://secure.gravatar.com/avatar/1', username: 'bob' }, 'eve@example.dev': { url: 'http://avatars.example.dev/eve', username: null } }
    })

    expect(await page.avatars('shop', authors('Ada@example.dev', 'bob@example.dev', 'eve@example.dev', 'joe@example.dev'))).toEqual({
      repository: 'shop',
      avatars: { 'ada@example.dev': ada, 'bob@example.dev': { url: null, username: 'bob' }, 'eve@example.dev': null, 'joe@example.dev': null }
    })
    expect(await page.avatars('shop', authors('ada@example.dev', 'kim@example.dev'))).toMatchObject({ avatars: { 'ada@example.dev': ada, 'kim@example.dev': null } })
    expect(asked).toEqual([
      [{ email: 'ada@example.dev', name: 'Ada' }, { email: 'bob@example.dev', name: 'bob' }, { email: 'eve@example.dev', name: 'eve' }, { email: 'joe@example.dev', name: 'joe' }],
      [{ email: 'kim@example.dev', name: 'kim' }]
    ])
    expect(await page.avatars('shop', authors('a b@example.dev', 'ada@example.dev'))).toEqual({ repository: 'shop', avatars: { 'a b@example.dev': null, 'ada@example.dev': ada } })
    expect(await page.avatars('shop', ['ada@example.dev'])).toEqual({ repository: 'shop', avatars: {} })
    expect(await page.avatars('gone', authors('ada@example.dev'))).toEqual({ repository: 'gone', avatars: {} })
    expect(asked).toHaveLength(2)

    const { page: bare } = createPage([{ path: shop }], [], async () => {
      throw new Error('never asked')
    })
    expect(await bare.avatars('shop', authors('ada@example.dev'))).toEqual({ repository: 'shop', avatars: { 'ada@example.dev': null } })
  })

  it('leaves out the authors a failing forge could not read, to be asked again, and keeps the other authors it gave', async () => {
    const shop = await createRepository('shop')
    const asked: string[][] = []
    let failing = true
    const integration = { type: 'pullRequests', slug: 'pulls', name: 'Pull requests' } as unknown as GitRepositorySetting['integrations'][number]
    const { page } = createPage([{ path: shop, integrations: [integration] }], [], async (_key, wanted) => {
      asked.push(wanted.map(author => author.email))
      if (failing) {
        throw new Error('rate limit')
      }
      return { 'ada@example.dev': ada, 'bob@example.dev': bob }
    })

    expect(await page.avatars('shop', authors('ada@example.dev'))).toEqual({ repository: 'shop', avatars: {} })
    failing = false
    expect(await page.avatars('shop', authors('ada@example.dev'))).toEqual({ repository: 'shop', avatars: { 'ada@example.dev': ada } })
    expect(await page.avatars('shop', authors('bob@example.dev'))).toEqual({ repository: 'shop', avatars: { 'bob@example.dev': bob } })
    expect(asked).toEqual([['ada@example.dev'], ['ada@example.dev']])
  })
})

describe('history and ranges', () => {
  it('reads a commit by its hash only and the files of a range found among those it changes', async () => {
    const shop = await createRepository('shop')
    await fs.writeFile(path.join(shop, 'b.txt'), 'b\n')
    git(shop, 'add', '.')
    git(shop, 'commit', '-q', '-m', 'second')
    const tip = git(shop, 'rev-parse', 'HEAD')
    const { page } = createPage([{ path: shop }])

    expect(await page.commitFiles('shop', null, tip)).toMatchObject({ files: [{ status: 'A', path: 'b.txt' }], error: null })
    expect((await page.commitFiles('shop', null, 'HEAD')).error).toMatch(/not a commit/)
    expect((await page.diff({ repository: 'shop', base: null, tip, path: 'a.txt' })).error).toMatch(/not changed/)
    expect((await page.diff({ repository: 'shop', base: null, tip, path: 'b.txt' })).content).toEqual({ kind: 'text', before: '', after: 'b\n' })
    expect((await page.tree('shop', 1, 0, '--all')).error).toMatch(/not a page/)
    expect(await page.tree('shop', 2, 0, null)).toMatchObject({ request: 2, commits: [{ subject: 'second' }, { subject: 'first' }] })
    expect((await page.tree('shop', 3, 0, null, { ...NO_TREE_FILTER, order: 'random' as 'date' })).error).toMatch(/not a filter/)
    expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, firstParent: 'yes' as unknown as boolean })).error).toMatch(/not a filter/)
    expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, branches: { branch: 'main' } as unknown as 'all' })).error).toMatch(/not a filter/)
    for (const date of ['--all', 'yesterday', '2026-13-45', '0.days.ago', '2026-12-31 08:00']) {
      expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, since: date })).error).toMatch(/not a filter/)
      expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, until: date })).error).toMatch(/not a filter/)
    }
    expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, authors: ['a@b.c>'] })).error).toMatch(/not a filter/)
    expect((await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, soloOwn: 'yes' as unknown as boolean })).error).toMatch(/not a filter/)
    expect(await page.tree('shop', 4, 0, null, { ...NO_TREE_FILTER, authors: ['nobody@example.dev'], since: '2.weeks.ago', until: '2099-12-31T23:59:00.000Z' })).toMatchObject({ commits: [], error: null })
    for (const [hidden, solo] of [
      [{ local: ['--all'], remote: [], tag: [] }, NO_REF_NAMES],
      [{ local: ['feat/*'], remote: [], tag: [] }, NO_REF_NAMES],
      [{ local: [], remote: ['*/main'], tag: [] }, NO_REF_NAMES],
      [{ local: [] }, NO_REF_NAMES],
      [NO_REF_NAMES, { local: ['*'], remote: [], tag: [] }],
      [NO_REF_NAMES, { local: [], remote: ['origin/*'], tag: [] }]
    ]) {
      expect((await page.tree('shop', 5, 0, null, { ...NO_TREE_FILTER, hidden: hidden as GitRefNames, solo: solo as GitRefNames })).error).toMatch(/not a filter/)
    }
    expect(await page.tree('shop', 6, 0, null, { ...NO_TREE_FILTER, hidden: { local: ['main'], remote: ['origin/*'], tag: ['*'] } })).toMatchObject({ commits: [], error: null })

    const feat = path.join(folder, 'feat')
    git(shop, 'worktree', 'add', '-q', '-b', 'feat', feat)
    await fs.writeFile(path.join(feat, 'c.txt'), 'c\n')
    git(feat, 'add', '.')
    git(feat, 'commit', '-q', '-m', 'on feat')
    const subjects = async (checkout: string | null): Promise<unknown> => (await page.tree('shop', 7, 0, null, { ...NO_TREE_FILTER, branches: 'head', checkout })).commits.map(entry => entry.subject)
    expect(await subjects(feat)).toEqual(['on feat', 'second', 'first'])
    expect(await subjects(null)).toEqual(['second', 'first'])
    expect((await page.tree('shop', 8, 0, null, { ...NO_TREE_FILTER, branches: 'head', checkout: folder })).error).toMatch(/not a checkout/)
    expect((await page.tree('shop', 8, 0, null, { ...NO_TREE_FILTER, checkout: 3 as unknown as string })).error).toMatch(/not a filter/)
  })
})

describe('checking out a pull request', () => {
  /**
   * Creates `shop` following a bare remote, where another clone pushed the branch `feat/req` and the reference a
   * forge keeps of a pull request on it, `shop` holding neither.
   * @returns The folder of `shop`, the other clone and the last commit of the pull request.
   */
  async function createRequest (): Promise<{ shop: string, author: string, head: string }> {
    const shop = await createRepository('shop')
    const remote = path.join(folder, 'remote.git')
    git(folder, 'init', '-q', '--bare', '-b', 'main', remote)
    git(shop, 'remote', 'add', 'origin', remote)
    git(shop, 'push', '-q', '-u', 'origin', 'main')
    const author = path.join(folder, 'author')
    git(folder, 'clone', '-q', remote, author)
    git(author, 'switch', '-q', '-c', 'feat/req')
    git(author, 'commit', '-q', '--allow-empty', '-m', 'request')
    git(author, 'push', '-q', 'origin', 'feat/req', 'feat/req:refs/merge-requests/7/head')
    return { shop, author, head: git(author, 'rev-parse', 'HEAD') }
  }

  /**
   * Builds the checkout of the pull request of {@link createRequest}.
   * @param shop The folder of `shop`.
   * @param head The last commit of the pull request.
   * @param fields What differs from a checkout in the main folder of a pull request of the same repository.
   * @returns The command.
   */
  function checkout (shop: string, head: string, fields: Partial<Extract<GitActionRequest, { action: 'requestCheckout' }>> = {}): GitActionRequest {
    return { repository: 'shop', checkout: shop, action: 'requestCheckout', ref: 'refs/merge-requests/7/head', head, branch: 'feat/req', fork: false, worktree: null, ...fields }
  }

  it('creates the branch on the last commit in the main folder, following the branch of origin of the same name', async () => {
    const { shop, head } = await createRequest()
    const { page } = createPage([{ path: shop }])

    expect(await page.run(checkout(shop, head))).toMatchObject({ error: null })

    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'branch', '--show-current')).toBe('feat/req')
    expect(git(shop, 'rev-parse', 'HEAD')).toBe(head)
    expect([git(shop, 'config', 'branch.feat/req.remote'), git(shop, 'config', 'branch.feat/req.merge')]).toEqual(['origin', 'refs/heads/feat/req'])
  })

  it('checks out a pull request of a fork in a new worktree, its branch following nothing', async () => {
    const { shop, head } = await createRequest()
    const { page } = createPage([{ path: shop }])

    await page.run(checkout(shop, head, { fork: true, worktree: 'req' }))

    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(path.join(shop, '.worktrees', 'req'), 'rev-parse', 'HEAD')).toBe(head)
    expect(git(shop, 'branch', '--show-current')).toBe('main')
    expect(() => git(shop, 'config', 'branch.feat/req.merge')).toThrow()
  })

  it('moves a branch already there forward to the last commit, and leaves one holding commits the pull request does not', async () => {
    const { shop, author, head } = await createRequest()
    git(shop, 'branch', 'feat/req', 'main')
    const { page } = createPage([{ path: shop }])

    await page.run(checkout(shop, head))
    expect(await ended(page, 'shop')).toMatchObject({ status: 'succeeded' })
    expect(git(shop, 'rev-parse', 'feat/req')).toBe(head)

    git(shop, 'commit', '-q', '--allow-empty', '-m', 'local')
    const local = git(shop, 'rev-parse', 'HEAD')
    git(shop, 'switch', '-q', 'main')
    git(author, 'commit', '-q', '--allow-empty', '-m', 'more')
    git(author, 'push', '-q', '-f', 'origin', 'feat/req', 'feat/req:refs/merge-requests/7/head')

    await page.run(checkout(shop, git(author, 'rev-parse', 'HEAD')))

    expect(await ended(page, 'shop')).toMatchObject({ status: 'failed' })
    expect(git(shop, 'rev-parse', 'feat/req')).toBe(local)
  })

  it('never moves a branch already there to the commits of a fork', async () => {
    const { shop, head } = await createRequest()
    const main = git(shop, 'rev-parse', 'main')
    const { page } = createPage([{ path: shop }])

    expect((await page.run(checkout(shop, head, { fork: true, branch: 'main' }))).error).toMatch(/already exists/)

    expect(git(shop, 'rev-parse', 'main')).toBe(main)
    expect(await actionOf(page, 'shop')).toBeNull()
  })

  it('gives the address of the patch of a pull request once git made it, and tells why when it cannot', async () => {
    const { shop, head } = await createRequest()
    const { page } = createPage([{ path: shop }])
    const request: GitRequestDownloadRequest = { repository: 'shop', format: 'patch', ref: 'refs/merge-requests/7/head', base: git(shop, 'rev-parse', 'main'), head }

    const given = await page.requestDownload(request)
    expect(given.error).toBeNull()
    expect(given.address?.startsWith('/git-media/')).toBe(true)

    const missing = await page.requestDownload({ ...request, ref: 'refs/merge-requests/8/head', head: 'f'.repeat(40) })
    expect([missing.address, typeof missing.error]).toEqual([null, 'string'])
    for (const refused of [{ ...request, ref: '--upload-pack=touch' }, { ...request, base: 'main' }, { ...request, format: 'zip' as 'patch' }]) {
      expect((await page.requestDownload(refused)).address).toBeNull()
    }
  })

  it('refuses a reference, a commit, a branch or a worktree git or the repository would not take, running nothing', async () => {
    const { shop, head } = await createRequest()
    await fs.mkdir(path.join(shop, '.worktrees', 'taken'), { recursive: true })
    const { page } = createPage([{ path: shop }])

    for (const fields of [{ ref: 'refs/heads/main' }, { ref: 'refs/pull/0/head' }, { head: head.slice(0, 12) }, { branch: 'bad..name' }, { worktree: '../x' }, { worktree: 'taken' }]) {
      expect((await page.run(checkout(shop, head, fields))).error).not.toBeNull()
    }
    expect(await actionOf(page, 'shop')).toBeNull()
    expect(git(shop, 'branch', '--list', 'feat/req')).toBe('')
  })
})

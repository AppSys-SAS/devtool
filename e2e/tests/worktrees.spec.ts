import { execFileSync } from 'node:child_process'
import { readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { callAsNewAgent } from '../mcp.js'

const folder = process.env.E2E_FOLDER ?? ''
const repository = path.join(folder, 'workspace', 'repo')
const worktree = path.join(repository, '.worktrees', 'feature-login')
const stateFile = path.join(folder, 'devtool', 'worktrees.json')
const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
/** The name of the button choosing the worktree a section shows, whether one is shown or not. */
const WORKTREE_PICKER = /^(Choose a worktree|Worktree .+, choose another)$/

/**
 * Runs git in the repository of the fixture, without the git variables of the environment.
 * @param args - The arguments of git.
 */
function git (...args: string[]): void {
  execFileSync('git', args, { cwd: repository, stdio: 'ignore', env: gitEnv })
}

/**
 * Asks the load balancer of the devtool for a host.
 * @param host - The host.
 * @param requestPath - The path asked for.
 * @returns The status and body of the answer.
 */
async function askHost (host: string, requestPath = '/'): Promise<{ status: number, body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 16731, path: requestPath, headers: { host } }, response => {
      let body = ''
      response.on('data', (chunk: Buffer) => (body += chunk.toString()))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
    }).on('error', reject)
  })
}

/**
 * Tells whether something listens on a port of the loopback.
 * @param port - The port.
 * @returns True when a connection is accepted.
 */
async function portListening (port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

/**
 * Opens the worktree menu of the section Repo.
 * @param page - The page.
 */
async function openWorktreeMenu (page: Page): Promise<void> {
  await page.getByRole('complementary').first().getByRole('button', { name: WORKTREE_PICKER }).click()
}

test.describe.configure({ mode: 'serial' })

test.describe('worktrees', () => {
  test.beforeAll(async ({ browser }) => {
    if (!await stat(worktree).then(() => true, () => false)) {
      git('worktree', 'prune')
      git('worktree', 'add', '-q', worktree, 'feat/login')
    }
    await rm(path.join(worktree, 'shop', '.env'), { force: true })
    await rm(path.join(worktree, 'notes.txt'), { force: true })
    const state = await readFile(stateFile, 'utf8').then(text => JSON.parse(text) as Record<string, unknown>, () => null)
    if (state) {
      await writeFile(stateFile, `${JSON.stringify({ ...state, servedBy: {}, dependencies: [] })}\n`)
    }

    const page = await browser.newPage()
    await page.goto('/')
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    if ((await askHost('shop-feature-login.example.test')).status !== 503) {
      await page.goto('/p/repo@feature-login/d/shop')
      await page.getByRole('complementary').first().getByRole('button', { name: 'Stop the section' }).click({ force: true })
      await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(503)
    }
    await page.close()
  })

  test('offers the worktrees of the repository of a section, showing the projects of the one chosen with their own ports', async ({ page }) => {
    await page.goto('/')
    await openWorktreeMenu(page)
    await expect(page.getByRole('menuitem', { name: 'base' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'feature-login' }).click()
    await expect(page.getByRole('complementary').first().getByRole('button', { name: 'Worktree feature-login, choose another' })).toBeVisible()

    await page.getByRole('complementary').first().locator('a[href="/p/repo@feature-login/d/shop"]').click()
    await expect(page).toHaveURL(/\/p\/repo@feature-login\/d\/shop$/)
    const details = page.getByRole('complementary').last()
    await expect(details.getByText('shop-feature-login.example.test', { exact: true })).toBeVisible()
    await expect(details.getByText('16750')).toBeVisible()
  })

  test('runs a command in the worktree on its own port and host, each shared host going to it only while it serves it', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    const sidebar = page.getByRole('complementary').first()
    await expect(sidebar.getByRole('button', { name: 'Worktree feature-login, choose another' })).toBeVisible()
    await sidebar.locator('a[href="/p/repo@feature-login/d/shop"]').getByRole('button', { name: 'Shop', exact: true }).click()
    const label = 'shop-feature-login on feat/login'
    await expect.poll(async () => (await askHost('shop-feature-login.example.test')).body).toBe(label)
    expect((await askHost('front-feature-login.example.test')).body).toBe(label)
    expect((await askHost('shared.example.test')).status).toBe(503)
    expect((await askHost('front.example.test')).status).toBe(503)

    const details = page.getByRole('complementary').last()
    await expect(details.getByRole('button', { name: 'Serve front-feature-login.example.test here' })).toHaveCount(0)
    expect((await askHost('shared.example.test', '/api')).status).toBe(503)
    await details.getByRole('button', { name: 'Serve shared.example.test here' }).click()
    await expect.poll(async () => (await askHost('shared.example.test')).body).toBe(label)
    await expect.poll(async () => (await askHost('shared.example.test', '/api')).body).toBe(label)
    await expect(details.getByRole('button', { name: 'Give shared.example.test back' })).toBeVisible()
    expect((await askHost('front.example.test')).status).toBe(503)

    await details.getByRole('button', { name: 'Serve every shared host here' }).click()
    await expect.poll(async () => (await askHost('front.example.test')).body).toBe(label)
    await expect(details.getByRole('button', { name: 'Serve every shared host here' })).toHaveCount(0)

    await details.getByRole('button', { name: 'Give shared.example.test back' }).click()
    await expect.poll(async () => (await askHost('shared.example.test')).status).toBe(503)
    await expect.poll(async () => (await askHost('shared.example.test', '/api')).status).toBe(503)
    expect((await askHost('front.example.test')).body).toBe(label)

    await details.getByRole('button', { name: 'Give the shared hosts back' }).click()
    await expect.poll(async () => (await askHost('front.example.test')).status).toBe(503)
    await expect(details.getByRole('button', { name: 'Give the shared hosts back' })).toHaveCount(0)
    await sidebar.getByRole('button', { name: 'Stop the section' }).click({ force: true })
    await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(503)
  })

  test('takes a dependency of a project from the section for that project only, its running command told and restarted with it', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/client')
    const details = page.getByRole('complementary').last()
    const dependency = details.getByTestId('dependency-shop:service:web')
    await details.getByRole('button', { name: /^Call/ }).locator('..').getByTitle('Start').click()
    await expect(page.locator('.xterm-rows')).toContainText('calls http://shop-feature-login.example.test:16731')
    await expect(page.getByTestId('stream-outdated')).toHaveCount(0)

    await details.getByRole('tab', { name: 'Dependencies' }).click()
    await expect(details.getByRole('link', { name: /From Shop/ })).toHaveAttribute('href', '/p/repo@feature-login/d/shop')
    await expect(dependency).toContainText('Service web')
    await expect(dependency).toContainText('shop-feature-login.example.test')
    const picker = dependency.getByRole('button', { name: /^Copy of Shop giving Service web/ })
    await expect(picker).toHaveAccessibleName('Copy of Shop giving Service web: feature-login')

    await picker.click()
    await expect(page.getByRole('menuitem', { name: 'feature-login default' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'base', exact: true }).click()
    await expect(dependency).toContainText('shop.example.test')
    await expect(picker).toHaveAccessibleName('Copy of Shop giving Service web: base')
    await expect(page.getByTestId('stream-outdated')).toBeVisible()
    await page.getByRole('button', { name: 'Restart with the new values' }).click()
    await expect(page.locator('.xterm-rows')).toContainText('calls http://shop.example.test:16731')
    await expect(page.getByTestId('stream-outdated')).toHaveCount(0)
    expect((JSON.parse(await readFile(stateFile, 'utf8')) as { dependencies: unknown[] }).dependencies).toEqual([
      { section: 'repo', project: 'client', owner: { repository: path.join(await realpath(repository), '.git'), worktree: await realpath(worktree) }, dependency: 'shop:service:web', source: null }
    ])

    await page.goto('/p/repo/d/client')
    const base = page.getByRole('complementary').last().getByTestId('dependency-shop:service:web')
    await expect(base).toContainText('shop.example.test')
    await base.getByRole('button', { name: 'Copy of Shop giving Service web: base' }).click()
    await expect(page.getByRole('menuitem', { name: 'base default' })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.goto('/p/repo@feature-login/d/client')
    await picker.click()
    await page.getByRole('menuitem', { name: 'feature-login default' }).click()
    await expect(dependency).toContainText('shop-feature-login.example.test')
    await expect.poll(async () => (JSON.parse(await readFile(stateFile, 'utf8')) as { dependencies: unknown[] }).dependencies).toEqual([])
    await page.getByRole('complementary').first().getByRole('button', { name: 'Stop the section' }).click({ force: true })
  })

  test('changes every dependency of a project at once in its own tab, still open after a reload', async ({ page }) => {
    const chosen = async (): Promise<unknown[]> => (JSON.parse(await readFile(stateFile, 'utf8')) as { dependencies: { dependency: string, source: unknown }[] }).dependencies.map(({ dependency, source }) => [dependency, source])
    await page.goto('/p/repo/d/shop')
    const details = page.getByRole('complementary').last()
    await expect(details.getByText('16740')).toBeVisible()
    await expect(details.getByRole('tab')).toHaveCount(0)

    await page.goto('/p/repo@feature-login/d/client')
    await expect(details.getByRole('tab', { name: 'Project' })).toHaveAttribute('aria-selected', 'true')
    await details.getByRole('tab', { name: 'Dependencies 3' }).click()
    await expect(details.getByRole('button', { name: /^Call/ })).toBeHidden()
    const every = details.getByRole('button', { name: /^The copy giving every dependency/ })
    const shop = details.getByRole('button', { name: /^The copy of Shop giving every value/ })
    await expect(every).toHaveAccessibleName('The copy giving every dependency: mixed')
    await expect(shop).toHaveAccessibleName('The copy of Shop giving every value: feature-login')
    await every.click()
    await expect(page.getByRole('menuitem', { name: 'feature-login 2 of 3' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Reset to default' })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'base 3 of 3' }).click()
    await expect(every).toHaveAccessibleName('The copy giving every dependency: base')
    expect(await chosen()).toEqual([['shop:service:web', null], ['shop:port:http', null]])

    await page.reload()
    await expect(details.getByRole('tab', { name: 'Dependencies 3' })).toHaveAttribute('aria-selected', 'true')
    await shop.click()
    await page.getByRole('menuitem', { name: 'feature-login 2 of 2' }).click()
    await expect(shop).toHaveAccessibleName('The copy of Shop giving every value: feature-login')
    expect(await chosen()).toEqual([])

    await details.getByTestId('dependency-shop:port:http').getByRole('button', { name: /^Copy of Shop giving Port http/ }).click()
    await page.getByRole('menuitem', { name: 'base', exact: true }).click()
    await expect(shop).toHaveAccessibleName('The copy of Shop giving every value: mixed')
    await every.click()
    await page.getByRole('menuitem', { name: 'Reset to default' }).click()
    await expect(shop).toHaveAccessibleName('The copy of Shop giving every value: feature-login')
    expect(await chosen()).toEqual([])
    await details.getByRole('tab', { name: 'Project' }).click()
    await expect(details.getByRole('button', { name: /^Call/ })).toBeVisible()
  })

  test('tells a dependency chosen from a worktree holding no copy of its project, and forgets the choice on reset', async ({ page }) => {
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as Record<string, unknown>
    const gone = { section: 'repo', project: 'client', owner: null, dependency: 'shop:service:web', source: { repository: '/elsewhere/.git', worktree: '/elsewhere/wt' } }
    await writeFile(stateFile, `${JSON.stringify({ ...state, dependencies: [gone] })}\n`)
    await page.goto('/')
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()

    await page.goto('/p/repo/d/client')
    await page.getByRole('tab', { name: 'Dependencies' }).click()
    const dependency = page.getByRole('complementary').last().getByTestId('dependency-shop:service:web')
    await expect(dependency).toContainText('/elsewhere/wt holds no copy of Shop')
    await expect(dependency).toContainText('shop.example.test')
    await dependency.getByRole('button', { name: 'Reset' }).click()
    await expect(dependency).not.toContainText('holds no copy')
    expect((JSON.parse(await readFile(stateFile, 'utf8')) as { dependencies: unknown[] }).dependencies).toEqual([])
  })

  test('tells a command whose inputs changed in the configuration, and starts it again with its inputs asked', async ({ page }) => {
    const configPath = path.join(folder, 'devtool', 'config.yml')
    const original = await readFile(configPath, 'utf8')
    const call = `args: [ sh, -c, 'echo "calls $SHOP_URL"; sleep 60' ]`
    expect(original).toContain(call)
    try {
      await page.goto('/p/repo/d/client')
      await page.getByRole('complementary').last().getByRole('button', { name: /^Call/ }).locator('..').getByTitle('Start').click()
      await expect(page.locator('.xterm-rows')).toContainText('calls http://shop.example.test:16731')
      const terminal = page.url()

      await writeFile(configPath, original.replace(call, `args: [ sh, -c, 'echo "calls $SHOP_URL in $0"; sleep 60', { name: mode, choices: [ fast, slow ] } ]`))
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await page.goto(terminal)
      await expect(page.getByTestId('stream-outdated')).toContainText('The inputs of this command changed in the configuration')
      await expect(page.getByRole('button', { name: 'Restart with the new values' })).toHaveCount(0)

      await page.getByRole('button', { name: 'Start it again' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'slow', exact: true }).click()
      await dialog.getByRole('button', { name: 'Run' }).click()
      await expect(page.locator('.xterm-rows')).toContainText('calls http://shop.example.test:16731 in slow')
    } finally {
      await writeFile(configPath, original)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await page.goto('/p/repo/d/client')
      await page.getByRole('complementary').first().getByRole('button', { name: 'Stop the section' }).click({ force: true })
    }
  })

  test('copies the local files the worktree is missing from the folder of the section', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    await openWorktreeMenu(page)
    await page.getByRole('menuitem', { name: 'Copy the local files' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('shop/.env')).toBeVisible()
    await expect(dialog.getByText(/\/workspace\/repo$/)).toBeVisible()
    await expect(dialog.getByText(/\/workspace\/repo\/\.worktrees\/feature-login$/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Copy 1 file' }).click()
    await expect(dialog.getByText('Copied:')).toBeVisible()
    expect(await readFile(path.join(worktree, 'shop', '.env'), 'utf8')).toBe('SECRET=local\n')
  })

  test('lists the main command of another worktree under its project, opening its own page, once every worktree is shown', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    const sidebar = page.getByRole('complementary').first()
    await sidebar.locator('a[href="/p/repo@feature-login/d/shop"]').getByRole('button', { name: 'Shop', exact: true }).click()
    try {
      await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(200)
      await openWorktreeMenu(page)
      await page.getByRole('menuitem', { name: 'base', exact: true }).click()
      const shop = sidebar.locator('a[href="/p/repo/d/shop"]')
      const copy = sidebar.locator('a[href^="/p/repo@feature-login/d/shop/s/"]')
      const copies = shop.getByRole('button', { name: 'Runs in the worktrees feature-login' })
      await expect(copies).toBeVisible()
      await expect(copy).toHaveCount(0)

      await sidebar.getByRole('button', { name: 'Show the terminals of every worktree' }).click()
      await expect(copy.locator('.truncate')).toHaveText(['Shop', 'feature-login'])
      await expect(copies).toHaveCount(0)
      await shop.getByRole('button', { name: 'Shop', exact: true }).click()
      await expect.poll(async () => (await askHost('shop.example.test')).status).toBe(200)
      await copy.click()
      await expect(page).toHaveURL(/\/p\/repo@feature-login\/d\/shop\/s\/[^/]+$/)
      await expect(page.getByRole('main').getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
      await expect(sidebar.locator('a[href^="/p/repo/d/shop/s/"] .truncate')).toHaveText(['Shop', 'base'])
    } finally {
      await page.goto('/p/repo/d/shop')
      await sidebar.getByRole('button', { name: 'Stop the section' }).click({ force: true })
      await expect.poll(async () => (await askHost('shop.example.test')).status).toBe(503)
      await page.goto('/p/repo@feature-login/d/shop')
      await sidebar.getByRole('button', { name: 'Stop the section' }).click({ force: true })
      await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(503)
    }
  })

  test('opens a terminal an agent started in the copy of a section from its row of the sidebar', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    const answer = callAsNewAgent('e2e-copy-agent', 'run_shell', { command: 'echo e2e-copy-terminal', cwd: 'repo@feature-login' })
    await page.getByRole('dialog', { name: /^New client: e2e-copy-agent/ }).getByRole('button', { name: 'This session' }).click()
    await page.getByRole('dialog').filter({ hasText: 'echo e2e-copy-terminal' }).getByRole('button', { name: 'Allow once' }).click()
    expect(await answer).toContain('e2e-copy-terminal')

    const row = page.getByRole('complementary').first().getByRole('link', { name: /echo e2e-copy-terminal/ })
    await expect(row.getByTitle('Runs in the worktree feature-login')).toBeVisible()
    await row.click()
    await expect(page).toHaveURL(/\/p\/repo@feature-login\/s\/[^/]+$/)
    await expect(page.locator('.xterm-rows')).toContainText('e2e-copy-terminal')
    await expect(page.locator('footer').getByTitle('Runs in the worktree feature-login')).toBeVisible()
  })

  test('marks the commands of the copy of a section with its worktree, and leaves those of the section itself unmarked', async ({ page }) => {
    const mark = 'Runs in the worktree feature-login'
    const content = page.getByRole('main')

    await page.goto('/p/repo@feature-login')
    await expect(content.getByRole('link', { name: /^Call/ }).first().getByTitle(mark)).toBeVisible()
    await page.goto('/p/repo@feature-login/d/client')
    await expect(content.getByRole('complementary').getByRole('button', { name: /^Call/ }).locator('xpath=..').getByTitle(mark)).toBeVisible()
    await page.goto('/p/repo@feature-login/d/client/c/call')
    await expect(content.getByTitle(mark).first()).toBeVisible()

    await page.goto('/p/repo')
    await expect(content.getByRole('link', { name: /^Call/ }).first()).toBeVisible()
    await expect(content.getByTitle(/^Runs in the worktree /)).toHaveCount(0)
    await page.goto('/p/repo/d/client')
    await expect(content.getByRole('complementary').getByRole('button', { name: /^Call/ })).toBeVisible()
    await expect(content.getByTitle(/^Runs in the worktree /)).toHaveCount(0)
  })

  test('folds a section, remembered once the page is reloaded, and folds or unfolds every section at once', async ({ page }) => {
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    const app = sidebar.locator('a[href="/p/demo/d/app"]')
    const shop = sidebar.locator('a[href="/p/repo/d/shop"]')
    await expect(shop).toBeVisible()
    await sidebar.getByRole('button', { name: 'Fold Repo', exact: true }).click()
    await expect(shop).toHaveCount(0)
    await page.reload()
    await expect(sidebar.getByRole('button', { name: 'Unfold Repo', exact: true })).toBeVisible()
    await expect(shop).toHaveCount(0)
    await expect(app).toBeVisible()

    await sidebar.getByRole('button', { name: 'Fold every section', exact: true }).click()
    await expect(app).toHaveCount(0)
    await expect(shop).toHaveCount(0)
    await sidebar.getByRole('button', { name: 'Unfold every section', exact: true }).click()
    await expect(app).toBeVisible()
    await expect(shop).toBeVisible()
    await expect(sidebar.getByRole('button', { name: 'Fold every section', exact: true })).toBeVisible()
  })

  test('removes a worktree from its menu, telling what is lost and stopping what runs in it, the window closing while it goes on, its branch kept', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    const sidebar = page.getByRole('complementary').first()
    await sidebar.locator('a[href="/p/repo@feature-login/d/shop"]').getByRole('button', { name: 'Shop', exact: true }).click()
    await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(200)
    await writeFile(path.join(worktree, 'notes.txt'), 'mine\n')

    await openWorktreeMenu(page)
    await page.getByRole('menuitem', { name: 'Remove the worktree…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Uncommitted: 1 change is lost once it is removed.')).toBeVisible()
    await expect(dialog.getByText('notes.txt')).toBeVisible()
    await expect(dialog.getByText('Stopped first: Shop.')).toBeVisible()
    await expect(dialog.getByText('Commands run detached are not stopped: stop those still running in the worktree yourself.')).toBeVisible()
    await expect(dialog.getByText('The branch feat/login is kept, with its commits.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove the worktree' }).click()

    await expect(dialog).toBeHidden()
    await expect.poll(async () => stat(worktree).then(() => true, () => false), { timeout: 30_000 }).toBe(false)
    await expect.poll(async () => portListening(16750)).toBe(false)
    await expect(sidebar.getByRole('button', { name: WORKTREE_PICKER })).toHaveCount(0)
    expect(execFileSync('git', ['branch', '--list', 'feat/login'], { cwd: repository, encoding: 'utf8', env: gitEnv }).trim()).toBe('feat/login')
  })

  test('drops a worktree removed from git, stopping what runs in it, the sidebar going back to the folder of the section', async ({ page }) => {
    git('worktree', 'prune')
    git('worktree', 'add', '-q', worktree, 'feat/login')
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    await expect(sidebar.getByRole('button', { name: WORKTREE_PICKER })).toBeVisible()
    await openWorktreeMenu(page)
    await page.getByRole('menuitem', { name: 'feature-login' }).click()
    await sidebar.locator('a[href="/p/repo@feature-login/d/shop"]').getByRole('button', { name: 'Shop', exact: true }).click()
    await expect.poll(async () => portListening(16750)).toBe(true)

    git('worktree', 'remove', '--force', worktree)
    await expect(stat(worktree)).rejects.toThrow()
    await expect(sidebar.getByRole('button', { name: WORKTREE_PICKER })).toHaveCount(0)
    await expect.poll(async () => portListening(16750)).toBe(false)
    await sidebar.locator('a[href="/p/repo/d/shop"]').click()
    await expect(page).toHaveURL(/\/p\/repo\/d\/shop$/)
    await expect(page.getByRole('complementary').last().getByText('16740')).toBeVisible()
  })
})

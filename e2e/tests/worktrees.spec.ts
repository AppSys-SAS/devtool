import { execFileSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { expect, type Page, test } from '@playwright/test'

const repository = path.join(process.env.E2E_FOLDER ?? '', 'workspace', 'repo')
const worktree = path.join(repository, '.worktrees', 'feature-login')

/**
 * Asks the load balancer of the devtool for a host.
 * @param host - The host.
 * @returns The status and body of the answer.
 */
async function askHost (host: string): Promise<{ status: number, body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: 16731, path: '/', headers: { host } }, response => {
      let body = ''
      response.on('data', (chunk: Buffer) => (body += chunk.toString()))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }))
    }).on('error', reject)
  })
}

/**
 * Opens the worktree menu of the section Repo.
 * @param page - The page.
 */
async function openWorktreeMenu (page: Page): Promise<void> {
  await page.getByRole('complementary').first().getByRole('button', { name: /worktree/i }).click()
}

test.describe.configure({ mode: 'serial' })

test.describe('worktrees', () => {
  test('offers the worktrees of the repository of a section, showing the projects of the one chosen with their own ports', async ({ page }) => {
    await page.goto('/')
    await openWorktreeMenu(page)
    await expect(page.getByRole('menuitem', { name: 'base' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'feature-login' }).click()
    await expect(page.getByRole('complementary').first().getByRole('button', { name: 'Worktree feature-login, choose another' })).toBeVisible()

    await page.getByRole('link', { name: 'Shop', exact: true }).click()
    await expect(page).toHaveURL(/\/p\/repo@feature-login\/d\/shop$/)
    const details = page.getByRole('complementary').last()
    await expect(details.getByText('shop-feature-login.example.test', { exact: true })).toBeVisible()
    await expect(details.getByText('16750')).toBeVisible()
  })

  test('runs a command in the worktree on its own port and host, a shared host going to it only while it serves it', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    const sidebar = page.getByRole('complementary').first()
    await expect(sidebar.getByRole('button', { name: 'Worktree feature-login, choose another' })).toBeVisible()
    await sidebar.getByRole('link', { name: 'Shop', exact: true }).getByRole('button', { name: 'Shop' }).click()
    await expect.poll(async () => (await askHost('shop-feature-login.example.test')).body).toBe('shop-feature-login on feat/login')
    expect((await askHost('shared.example.test')).status).toBe(503)

    const details = page.getByRole('complementary').last()
    await details.getByRole('button', { name: 'Serve here' }).click()
    await expect.poll(async () => (await askHost('shared.example.test')).body).toBe('shop-feature-login on feat/login')
    await expect(details.getByText('Served here')).toBeVisible()

    await details.getByRole('button', { name: 'Give back' }).click()
    await expect.poll(async () => (await askHost('shared.example.test')).status).toBe(503)
    await sidebar.getByRole('button', { name: 'Stop the section' }).click({ force: true })
    await expect.poll(async () => (await askHost('shop-feature-login.example.test')).status).toBe(503)
  })

  test('copies the local files the worktree is missing from the folder of the section', async ({ page }) => {
    await page.goto('/p/repo@feature-login/d/shop')
    await openWorktreeMenu(page)
    await page.getByRole('menuitem', { name: 'Copy the local files' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('shop/.env')).toBeVisible()
    await dialog.getByRole('button', { name: 'Copy 1 file' }).click()
    await expect(dialog.getByText('Copied:')).toBeVisible()
    expect(await readFile(path.join(worktree, 'shop', '.env'), 'utf8')).toBe('SECRET=local\n')
  })

  test('folds a section, remembered once the page is reloaded, and folds or unfolds every section at once', async ({ page }) => {
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    await sidebar.getByRole('button', { name: 'Fold Repo', exact: true }).click()
    await expect(sidebar.getByRole('link', { name: 'Shop', exact: true })).toHaveCount(0)
    await page.reload()
    await expect(sidebar.getByRole('button', { name: 'Unfold Repo', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('link', { name: 'Shop', exact: true })).toHaveCount(0)

    await sidebar.getByRole('button', { name: 'Unfold every section', exact: true }).click()
    await expect(sidebar.getByRole('link', { name: 'Shop', exact: true })).toBeVisible()
    await sidebar.getByRole('button', { name: 'Fold every section', exact: true }).click()
    await expect(sidebar.getByRole('link', { name: 'App', exact: true })).toHaveCount(0)
    await expect(sidebar.getByRole('link', { name: 'Shop', exact: true })).toHaveCount(0)
    await sidebar.getByRole('button', { name: 'Unfold every section', exact: true }).click()
  })

  test('drops a worktree removed from git, the sidebar going back to the folder of the section', async ({ page }) => {
    await page.goto('/')
    await openWorktreeMenu(page)
    await page.getByRole('menuitem', { name: 'feature-login' }).click()
    execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: repository, stdio: 'ignore' })
    await expect(stat(worktree)).rejects.toThrow()

    const sidebar = page.getByRole('complementary').first()
    await expect(sidebar.getByRole('button', { name: /worktree/i })).toHaveCount(0)
    await sidebar.locator('a[href="/p/repo/d/shop"]').click()
    await expect(page).toHaveURL(/\/p\/repo\/d\/shop$/)
    await expect(page.getByRole('complementary').last().getByText('16740')).toBeVisible()
  })
})

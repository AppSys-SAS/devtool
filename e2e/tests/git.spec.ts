import { execFileSync } from 'node:child_process'
import { access, cp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'

const folder = process.env.E2E_FOLDER ?? ''
const configPath = path.join(folder, 'devtool', 'config.yml')
const tools = path.join(folder, 'workspace', 'tools')
const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: path.join(folder, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }

/**
 * Runs git in the repository `tools` of the fixture.
 * @param args - The arguments of git.
 * @returns What git wrote, trimmed.
 */
function git (...args: string[]): string {
  return execFileSync('git', args, { cwd: tools, encoding: 'utf8', env: gitEnv }).trim()
}

/**
 * Opens the checkouts of the repository `tools`, read again, and gives its main folder.
 * @param page - The page.
 * @returns The card of the main folder.
 */
async function openTools (page: Page): Promise<Locator> {
  await page.goto('/git/tools/checkouts')
  await page.getByRole('button', { name: 'Read the repositories again' }).click()
  const main = page.locator('section[data-checkout]').first()
  await expect(main.getByText('Main folder')).toBeVisible()
  return main
}

/**
 * Unfolds the changed files of a checkout.
 * @param checkout - The card of the checkout.
 * @param count - How many files it shows changed.
 */
async function unfoldFiles (checkout: Locator, count: number): Promise<void> {
  await checkout.getByRole('button', { name: new RegExp(`^${count} files? changed`) }).click()
}

test.describe.configure({ mode: 'serial' })

test.describe('the Git page', () => {
  test.beforeAll(async () => {
    for (const name of ['tools', 'tools-remote.git']) {
      await rm(path.join(folder, 'workspace', name), { recursive: true, force: true })
      await cp(path.join(folder, 'seed', name), path.join(folder, 'workspace', name), { recursive: true })
    }
  })

  test('shows its link in the sidebar once adt.sidebar.git is on', async ({ page }) => {
    const original = await readFile(configPath, 'utf8')
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    const link = sidebar.getByRole('link', { name: 'Git', exact: true })
    await expect(link).toHaveCount(1)
    try {
      await writeFile(configPath, original.replace('    configs: true\n    git: true\n', '    configs: true\n'))
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await expect(link).toHaveCount(0)
    } finally {
      await writeFile(configPath, original)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await link.click()
      await expect(page).toHaveURL(/\/git\/[^/]+$/)
    }
  })

  test('opens the pull requests of an integration on the tab of its repository, without the tabs and the list git needs once it is off', async ({ page }) => {
    const original = await readFile(configPath, 'utf8')
    const integrated = original.replace('    name: Client\n', '    name: Client\n    integrations: { pulls: { name: Merge requests, type: pullRequests, provider: gitlab, url: "http://127.0.0.1:9/acme/repo", refresh: 0 } }\n    lines: [ integration:pulls ]\n')
    const sidebar = page.getByRole('complementary').first()
    const tabs = page.locator('main header nav a[href^="/git/"]')
    const order = page.getByRole('button', { name: 'Order and group the repositories' })
    const requests = sidebar.getByRole('button', { name: 'Merge requests' })
    try {
      await writeFile(configPath, integrated)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await requests.click()
      await expect(page).toHaveURL(/\/git\/repo\/pulls$/)
      await expect(tabs).toHaveText(['Checkouts', 'Stash', 'Tree', 'Branches', 'Pull requests', 'Pipelines'])
      await expect(order).toBeVisible()

      await writeFile(configPath, integrated.replace('    configs: true\n    git: true\n', '    configs: true\n'))
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await expect(sidebar.getByRole('link', { name: 'Git', exact: true })).toHaveCount(0)
      await requests.click()
      await expect(page).toHaveURL(/\/git\/repo\/pulls$/)
      await expect(tabs).toHaveText(['Pull requests', 'Pipelines'])
      await expect(order).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Optimize' })).toHaveCount(0)

      await page.goto('/p/repo/d/client/i/pulls/12?show=files')
      await expect(page).toHaveURL(/\/git\/repo\/pulls\/12\?.*show=files/)
      await page.goto('/git/repo/tree')
      await expect(page).toHaveURL(/\/git\/repo\/pulls$/)
    } finally {
      await writeFile(configPath, original)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await expect(requests).toHaveCount(0)
    }
  })

  test('moves a group of repositories up or down in the window ordering them, the first never up and the last never down', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await page.getByRole('button', { name: 'Order and group the repositories' }).click()
    const dialog = page.getByRole('dialog')
    const names = dialog.getByRole('textbox', { name: 'Name of the group' })
    const groupsBefore = await names.count()
    await dialog.getByRole('button', { name: 'Add a group' }).click()
    await dialog.getByRole('button', { name: 'Add a group' }).click()
    await expect(names).toHaveCount(groupsBefore + 2)
    const last = await names.last().inputValue()
    const before = await names.nth(groupsBefore).inputValue()

    await expect(dialog.getByRole('button', { name: `Move the group ${last} down` })).toBeDisabled()
    await dialog.getByRole('button', { name: `Move the group ${last} up` }).click()
    await expect(names.nth(groupsBefore)).toHaveValue(last)
    await expect(names.last()).toHaveValue(before)
    await expect(dialog.getByRole('button', { name: `Move the group ${last} down` })).toBeEnabled()
    await expect(dialog.getByRole('button', { name: `Move the group ${await names.first().inputValue()} up` })).toBeDisabled()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('keeps the window ordering the repositories working while a group has no name or the name of another, each repository in one group', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await page.getByRole('button', { name: 'Order and group the repositories' }).click()
    const dialog = page.getByRole('dialog')
    const names = dialog.getByRole('textbox', { name: 'Name of the group' })
    const empty = dialog.getByText('No repository yet: choose this group for one of them.')
    const groupsBefore = await names.count()
    const emptyBefore = await empty.count()
    await dialog.getByRole('button', { name: 'Add a group' }).click()
    await dialog.getByRole('button', { name: 'Add a group' }).click()
    await expect(empty).toHaveCount(emptyBefore + 2)

    await names.nth(groupsBefore).fill('')
    await expect(dialog.getByText('Every group needs a name.')).toBeVisible()
    await dialog.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: 'Unnamed group' }).click()
    await expect(empty).toHaveCount(emptyBefore + 1)

    await names.nth(groupsBefore).fill(await names.last().inputValue())
    await expect(dialog.getByText('Two groups have the same name.')).toBeVisible()
    await expect(empty).toHaveCount(emptyBefore + 1)
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('opens again on the repository and the tab chosen last when the page is opened without naming one, each repository on its own tab', async ({ page }) => {
    await page.goto('/git/tools/tree')
    await expect(page.getByTestId('git-tree').locator('[data-commit]').first()).toBeVisible()
    await page.goto('/git')
    await expect(page).toHaveURL(/\/git\/tools\/tree$/)
    await expect(page.getByTestId('git-tree').locator('[data-commit]').first()).toBeVisible()

    await page.locator('[data-repository="repo"]').click()
    await page.getByRole('link', { name: 'Stash', exact: true }).click()
    await expect(page).toHaveURL(/\/git\/repo\/stash$/)
    await page.locator('[data-repository="tools"]').click()
    await expect(page).toHaveURL(/\/git\/tools\/tree$/)
    await page.locator('[data-repository="repo"]').click()
    await expect(page).toHaveURL(/\/git\/repo\/stash$/)

    const order = await page.locator('[data-repository]').evaluateAll(rows => rows.map(row => row.getAttribute('data-repository')))
    const below = order[order.indexOf('repo') + 1]
    await page.keyboard.press('ArrowDown')
    await expect(page).toHaveURL(new RegExp(`/git/${below}(/|$)`))
    await page.keyboard.press('ArrowUp')
    await expect(page).toHaveURL(/\/git\/repo\/stash$/)
  })

  test('lists the repositories, a missing one greyed with its restore button, never an ignored one, and keeps the one chosen on reload', async ({ page }) => {
    await page.goto('/git')
    await expect(page.locator('[data-repository="repo"]')).toBeVisible()
    await expect(page.locator('[data-repository="archive"]')).toHaveCount(0)
    const missing = page.locator('[data-repository="infra"]')
    await expect(missing).toContainText('Missing on this machine')
    await missing.click()
    await expect(page.getByRole('button', { name: 'Clone' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Tree', exact: true })).toHaveCount(0)

    await page.locator('[data-repository="tools"]').click()
    await expect(page).toHaveURL(/\/git\/tools$/)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'tools' })).toBeVisible()
    await expect(page.locator('section[data-checkout]').first()).toContainText('origin/main')
  })

  test('shows the content of each tab once clicked, and of the first again on coming back', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await expect(page.getByRole('button', { name: 'New worktree' })).toBeVisible()
    await page.getByRole('link', { name: 'Tree', exact: true }).click()
    await expect(page.getByTestId('git-tree')).toBeVisible()
    await expect(page.getByRole('button', { name: 'New worktree' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Stash', exact: true }).click()
    await expect(page.getByRole('button', { name: 'New stash' })).toBeVisible()
    await page.getByRole('link', { name: 'Branches', exact: true }).click()
    await expect(page.getByRole('list', { name: 'Local branches' })).toBeVisible()
    await page.getByRole('link', { name: 'Checkouts', exact: true }).click()
    await expect(page.getByRole('button', { name: 'New worktree' })).toBeVisible()
    await expect(page.getByTestId('git-tree')).toHaveCount(0)
  })

  test('draws the history with its branches and its merge, and shows the files of a commit and their diff', async ({ page }) => {
    await page.goto('/git/tools/tree')
    const tree = page.getByTestId('git-tree')
    await expect(tree.getByText('Merge branch side')).toBeVisible()
    await expect(tree.getByText('origin/main', { exact: true })).toBeVisible()
    await expect(tree.getByText('side', { exact: true })).toBeVisible()
    await expect(tree.getByText('HEAD → main')).toBeVisible()
    await expect(tree.getByText('Beginning of history')).toBeVisible()

    await tree.getByRole('button', { name: /feat: side work/ }).click()
    await expect(page.getByRole('button', { name: /side\.txt/ })).toBeVisible()
    await expect(page.locator('.monaco-diff-editor')).toContainText('side')

    const hashes = await tree.locator('[data-commit]').evaluateAll(rows => rows.map(row => row.getAttribute('data-commit')))
    const side = await tree.getByRole('button', { name: /feat: side work/ }).getAttribute('data-commit')
    const below = hashes[hashes.indexOf(side) + 1]
    await page.keyboard.press('ArrowDown')
    await expect(tree.locator(`[data-commit="${below}"]`)).toHaveClass(/(^|\s)bg-accent(\s|$)/)
    await expect(tree.locator(`[data-commit="${side}"]`)).not.toHaveClass(/(^|\s)bg-accent(\s|$)/)
    await page.keyboard.press('ArrowUp')
    await expect(tree.locator(`[data-commit="${side}"]`)).toHaveClass(/(^|\s)bg-accent(\s|$)/)
  })

  test('shows the history of a file of a commit in its window, its diff, the file it gives, and moves with the arrows', async ({ page }) => {
    await page.goto('/git/tools/tree')
    const tree = page.getByTestId('git-tree')
    await tree.getByRole('button', { name: /feat: side work/ }).click()
    await page.getByRole('button', { name: /side\.txt/ }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Show the history of the file…' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading')).toContainText('side.txt')
    const commits = dialog.getByRole('option')
    await expect(commits.first()).toContainText('feat: side work')
    await expect(commits.first()).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.locator('.monaco-diff-editor')).toContainText('side')
    await dialog.getByRole('tab', { name: 'File' }).click()
    await expect(dialog.getByRole('tab', { name: 'File' })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.locator('.monaco-diff-editor')).toContainText('side')
    await expect(dialog.getByRole('button', { name: 'Restore this version…' })).toBeVisible()

    const count = await commits.count()
    if (count > 1) {
      await dialog.getByRole('listbox').focus()
      await page.keyboard.press('ArrowDown')
      await expect(commits.nth(1)).toHaveAttribute('aria-selected', 'true')
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('puts a diff filling the window back in its page once the page is left', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await page.getByRole('link', { name: 'Tree', exact: true }).click()
    await page.getByTestId('git-tree').getByRole('button', { name: /feat: side work/ }).click()
    await expect(page.locator('.monaco-diff-editor')).toContainText('side')
    await page.getByRole('button', { name: 'Fill the window' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL(/\/git\/tools\/checkouts$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New worktree' })).toBeVisible()
  })

  test('shows a file changed and a commit made outside the page without reading the repositories again', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    const main = await openTools(page)
    await expect(main.getByText('No change to commit.')).toBeVisible()
    try {
      await writeFile(path.join(tools, 'outside.txt'), 'changed outside the page\n')
      await expect(main.getByRole('button', { name: /^1 file changed/ })).toBeVisible({ timeout: 10_000 })

      git('add', 'outside.txt')
      git('commit', '-q', '-m', 'e2e outside the page')
      await expect(main.getByText('No change to commit.')).toBeVisible({ timeout: 10_000 })
      await page.getByRole('link', { name: 'Tree', exact: true }).click()
      await expect(page.getByTestId('git-tree').getByText('e2e outside the page')).toBeVisible({ timeout: 10_000 })
    } finally {
      git('reset', '-q', '--hard', start)
      await rm(path.join(tools, 'outside.txt'), { force: true })
    }
  })

  test('keeps where the history is scrolled to once another tab is shown and the history again', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    for (let index = 0; index < 60; index++) {
      git('commit', '-q', '--allow-empty', '-m', `e2e scroll ${index}`)
    }
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      await expect(tree.getByText('e2e scroll 59')).toBeVisible()
      const scrolled = async (top: number | null): Promise<number> => tree.locator('[data-commit]').first().evaluate((row, wanted) => {
        let target = row.parentElement
        while (target && !(target.scrollHeight > target.clientHeight && /auto|scroll/.test(getComputedStyle(target).overflowY))) {
          target = target.parentElement
        }
        if (target && wanted !== null) {
          target.dispatchEvent(new WheelEvent('wheel'))
          target.scrollTop = wanted
          target.dispatchEvent(new Event('scroll'))
        }
        return target?.scrollTop ?? -1
      }, top)
      expect(await scrolled(600)).toBe(600)
      await expect.poll(async () => page.evaluate(() => Object.keys(sessionStorage).some(key => key.includes('git-tree:') && key.endsWith(':history')))).toBe(true)

      await page.getByRole('link', { name: 'Checkouts', exact: true }).click()
      await expect(page.getByRole('button', { name: 'New worktree' })).toBeVisible()
      await page.getByRole('link', { name: 'Tree', exact: true }).click()
      await expect.poll(async () => scrolled(null)).toBe(600)
    } finally {
      git('reset', '-q', '--hard', start)
    }
  })

  test('cuts a branch line far from its fork point short with arrows leading to its other end, drawn whole from the view options', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    git('branch', 'e2e-long')
    for (let index = 0; index < 35; index++) {
      git('commit', '-q', '--allow-empty', '-m', `e2e main ${index}`)
    }
    git('switch', '-q', 'e2e-long')
    git('commit', '-q', '--allow-empty', '-m', 'e2e long tip')
    git('switch', '-q', 'main')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      await expect(tree.getByText('e2e long tip')).toBeVisible()
      await tree.getByRole('button', { name: `Go to the parent ${start.slice(0, 7)}` }).click()
      await expect(tree.locator(`[data-commit="${start}"]`)).toHaveClass(/(^|\s)bg-accent(\s|$)/)
      await expect(tree.getByRole('button', { name: /^Go to the child / })).toHaveCount(1)
      await expect(tree.locator('[data-graph-arrow="whole"]')).toHaveCount(0)

      await page.getByRole('button', { name: 'View options' }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Long edges' }).click()
      await expect(page.getByRole('menuitemcheckbox', { name: 'Long edges' })).toHaveAttribute('aria-checked', 'true')
      await expect(tree.locator('[data-graph-arrow="cut"]')).toHaveCount(0)
      await expect(tree.locator('[data-graph-arrow="whole"][aria-label^="Go to the child "]')).toHaveCount(1)
      await page.getByRole('menuitemcheckbox', { name: 'Long edges' }).click()
      await page.keyboard.press('Escape')
    } finally {
      git('reset', '-q', '--hard', start)
      git('branch', '-q', '-D', 'e2e-long')
    }
  })

  test('folds the linear branches into dotted lines from the view options, one shown again on a click, all from Expand', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    for (let index = 0; index < 60; index++) {
      git('commit', '-q', '--allow-empty', '-m', `e2e fold ${index}`)
    }
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      const folded = tree.getByText('e2e fold 58', { exact: true })
      await expect(folded).toBeVisible()
      await tree.evaluate(element => element.scrollTo({ top: element.scrollHeight }))

      await page.getByRole('button', { name: 'View options' }).click()
      await page.getByRole('menuitem', { name: 'Collapse linear branches' }).click()
      await expect(tree.locator('[data-commit]').first()).toBeVisible()
      await expect(tree.getByText('e2e fold 59', { exact: true })).toBeVisible()
      await expect(folded).toHaveCount(0)
      await tree.locator('[data-graph-fold]').first().click()
      await expect(folded).toBeVisible()

      await page.getByRole('button', { name: 'View options' }).click()
      await page.getByRole('menuitem', { name: 'Collapse linear branches' }).click()
      await expect(folded).toHaveCount(0)
      await page.getByRole('button', { name: 'View options' }).click()
      await page.getByRole('menuitem', { name: 'Expand linear branches' }).click()
      await expect(folded).toBeVisible()
    } finally {
      git('reset', '-q', '--hard', start)
    }
  })

  test('draws each commit as the initials of its author from the view options, the merges as dots, the picture in the author column', async ({ page }) => {
    await page.goto('/git/tools/tree')
    const tree = page.getByTestId('git-tree')
    await expect(tree.getByText('Merge branch side')).toBeVisible()
    await expect(tree.locator('[data-graph-avatar]')).toHaveCount(0)
    const merge = tree.locator('[data-commit]').filter({ hasText: 'Merge branch side' })
    await expect(merge.locator('span[aria-hidden="true"]').filter({ hasText: /^[A-Z?]{1,2}$/ })).toHaveCount(1)

    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Avatar graph' }).click()
    await page.keyboard.press('Escape')
    await expect(tree.locator('[data-graph-avatar]').first()).toBeVisible()
    await expect(merge.locator('[data-graph-avatar]')).toHaveCount(0)
    const side = tree.locator('[data-commit]').filter({ hasText: 'feat: side work' })
    await expect(side.locator('[data-graph-avatar] text')).toHaveText(/^[A-Z?]{1,2}$/)

    await page.getByRole('button', { name: 'View options' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Avatar graph' }).click()
    await page.keyboard.press('Escape')
    await expect(tree.locator('[data-graph-avatar]')).toHaveCount(0)
  })

  test('shows the changes of the checkout chosen not committed yet on top of its history, their files below once clicked', async ({ page }) => {
    const wipFile = path.join(tools, 'e2e-wip.txt')
    const wipImage = path.join(tools, 'e2e-wip.png')
    await writeFile(wipFile, 'wip\n')
    await writeFile(wipImage, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'))
    const wipMarkdown = path.join(tools, 'e2e-wip.md')
    await writeFile(wipMarkdown, '# E2E rendered title\n')
    const wipBom = path.join(tools, 'e2e-wip-bom.txt')
    await writeFile(wipBom, '﻿bom\n')
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      const wip = tree.locator('[data-commit="uncommitted"]')
      await expect(wip).toContainText(/uncommitted changes?$/)
      await expect(tree.locator('[data-commit]').first()).toHaveAttribute('data-commit', 'uncommitted')
      await wip.click()
      await expect(page.getByTestId('git-tree-changes').getByText('e2e-wip.txt')).toBeVisible()
      await page.getByTestId('git-tree-changes').getByText('e2e-wip.png').click()
      const image = page.getByTestId('git-media-diff')
      await expect(image.locator('figure')).toHaveCount(1)
      await expect(image.locator('figure[data-side="after"]')).toContainText('Added')
      await expect(image.locator('figure[data-side="after"]')).toContainText('1 × 1 px')

      await page.getByTestId('git-tree-changes').getByText('e2e-wip.md').click()
      await page.getByRole('button', { name: 'Show the preview' }).click()
      const markdown = page.getByTestId('git-markdown-diff')
      await expect(markdown.getByRole('heading', { name: 'E2E rendered title' })).toBeVisible()
      await expect(markdown.locator('figure[data-side="after"]')).toContainText('Added')
      await page.getByRole('button', { name: 'Show the code' }).click()
      await expect(markdown).toHaveCount(0)

      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip.md' }).click()
      await page.keyboard.press('ArrowDown')
      await expect(image).toBeVisible()
      await page.keyboard.press('ArrowUp')
      await expect(image).toHaveCount(0)

      await page.getByTestId('git-tree-changes').locator('.group').filter({ hasText: 'e2e-wip.txt' }).click({ position: { x: 3, y: 26 } })
      const edited = page.getByTestId('git-tree-changes').locator('.monaco-diff-editor .editor.modified .view-lines:not(.line-delete)')
      await expect(edited).toContainText('wip')
      const plainWords = page.getByTestId('git-tree-changes').locator('.monaco-diff-editor .editor.modified .view-overlays > div:has(> .diff-plain-line) > .char-insert')
      await expect(plainWords.first()).toBeAttached()
      expect(await plainWords.evaluateAll(words => [...new Set(words.map(word => getComputedStyle(word).backgroundColor))])).toEqual(['rgba(0, 0, 0, 0)'])
      await edited.locator('.view-line').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type('\nedited')
      await page.getByRole('button', { name: 'Save', exact: true }).dblclick()
      await expect.poll(async () => readFile(wipFile, 'utf8')).toBe('wip\nedited\n')
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
      await expect(page.getByText(/changed on disk/)).toHaveCount(0)

      await edited.locator('.view-line').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type(' not saved')
      await expect(page.getByTestId('git-tree-changes').getByLabel('Edits not saved')).toHaveCount(1)
      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip.md' }).click()
      await expect(edited).not.toContainText('not saved')
      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip.txt' }).click()
      await expect(edited).toContainText('not saved')
      await page.getByRole('button', { name: 'Revert', exact: true }).click()
      await expect(page.getByTestId('git-tree-changes').getByLabel('Edits not saved')).toHaveCount(0)
      await expect(edited).not.toContainText('not saved')
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
      expect(await readFile(wipFile, 'utf8')).toBe('wip\nedited\n')

      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip-bom.txt' }).click()
      await expect(edited).toContainText('bom')
      await edited.locator('.view-line').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type(' edited')
      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip.md' }).click()
      await expect(edited).not.toContainText('bom edited')
      await page.getByTestId('git-tree-changes').getByRole('button').filter({ hasText: 'e2e-wip-bom.txt' }).click()
      await expect(edited).toContainText('bom edited')
      await page.getByRole('button', { name: 'Save', exact: true }).dblclick()
      await expect.poll(async () => readFile(wipBom, 'utf8')).toBe('﻿bom edited\n')
      expect(pageErrors).toEqual([])
    } finally {
      await rm(wipBom, { force: true })
      await rm(wipFile, { force: true })
      await rm(wipImage, { force: true })
      await rm(wipMarkdown, { force: true })
    }
  })

  test('keeps the edits of a file staged whole in reach, and writes them into the commit once asked', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    const file = path.join(tools, 'e2e-draft.txt')
    await writeFile(file, 'draft\n')
    const second = path.join(tools, 'e2e-draft-two.txt')
    await writeFile(second, 'second\n')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.getByTestId('git-tree').locator('[data-commit="uncommitted"]').click()
      const changes = page.getByTestId('git-tree-changes')
      const edited = changes.locator('.monaco-diff-editor .editor.modified .view-lines:not(.line-delete)')
      await changes.getByRole('button').filter({ hasText: 'e2e-draft.txt' }).click()
      await expect(edited).toContainText('draft')
      await edited.locator('.view-line').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type(' kept')
      await expect(changes.getByLabel('Edits not saved')).toHaveCount(1)

      await changes.getByRole('button', { name: 'Stage e2e-draft.txt', exact: true }).click()
      await expect(changes.getByRole('button', { name: 'Unstage e2e-draft.txt', exact: true })).toBeAttached()
      await expect(changes.getByRole('button', { name: 'Stage e2e-draft.txt', exact: true })).toHaveCount(0)
      await expect(changes.getByLabel('Edits not saved')).toHaveCount(1)
      await changes.locator('.group').filter({ has: page.getByRole('button', { name: 'Unstage e2e-draft.txt', exact: true }) }).getByRole('button').first().click()
      await changes.locator('.group').filter({ has: page.getByLabel('Edits not saved') }).getByRole('button').first().click()
      await expect(edited).toContainText('draft kept')
      await expect(changes.getByText(/not among the changes/)).toHaveCount(0)

      await changes.getByRole('button').filter({ hasText: 'e2e-draft-two.txt' }).click()
      await expect(edited).toContainText('second')
      await edited.locator('.view-line').first().click()
      await page.keyboard.press('End')
      await page.keyboard.type(' too')
      await expect(changes.getByLabel('Edits not saved')).toHaveCount(2)
      await changes.getByRole('button', { name: 'Stage e2e-draft-two.txt', exact: true }).click()
      await expect(changes.getByRole('button', { name: 'Unstage e2e-draft-two.txt', exact: true })).toBeAttached()

      await changes.getByRole('textbox', { name: 'Message of the commit' }).fill('e2e draft')
      await changes.getByRole('button', { name: /^Commit · / }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('e2e-draft.txt')
      await expect(dialog).toContainText('e2e-draft-two.txt')
      await dialog.getByRole('button', { name: 'Save all and commit' }).click()
      await expect.poll(() => git('log', '-1', '--format=%s')).toBe('e2e draft')
      expect(git('show', 'HEAD:e2e-draft.txt')).toBe('draft kept')
      expect(git('show', 'HEAD:e2e-draft-two.txt')).toBe('second too')
      await expect(changes.getByLabel('Edits not saved')).toHaveCount(0)
    } finally {
      git('reset', '-q', '--hard', start)
      await rm(file, { force: true })
      await rm(second, { force: true })
    }
  })

  test('stages the lines chosen in a file being edited as they are shown, the file on disk left as it is', async ({ page }) => {
    const file = path.join(tools, 'e2e-lines.txt')
    await writeFile(file, 'a\nb\nc\n')
    git('add', 'e2e-lines.txt')
    git('commit', '-q', '-m', 'e2e lines')
    await writeFile(file, 'a\nB\nc\n')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.getByTestId('git-tree').locator('[data-commit="uncommitted"]').click()
      await page.getByTestId('git-tree-changes').getByText('e2e-lines.txt').click()
      const edited = page.getByTestId('git-tree-changes').locator('.monaco-diff-editor .editor.modified .view-lines:not(.line-delete)')
      await expect(edited).toContainText('B')
      await edited.locator('.view-line').nth(1).click()
      await page.keyboard.press('End')
      await page.keyboard.type('Z')
      await page.getByRole('button', { name: 'Stage selection' }).click()
      await expect.poll(() => git('show', ':e2e-lines.txt')).toBe('a\nBZ\nc')
      expect(await readFile(file, 'utf8')).toBe('a\nB\nc\n')
      await expect(page.getByTestId('git-tree-changes').getByLabel('Edits not saved')).toHaveCount(1)
      await page.getByRole('button', { name: 'Revert', exact: true }).click()
      await expect(page.getByTestId('git-tree-changes').getByLabel('Edits not saved')).toHaveCount(0)
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('hides a branch from the history from its eye in Branches, shows it again from the references menu, then shows it alone from the menu of its commit', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    git('switch', '-q', '-c', 'e2e-hide')
    git('commit', '-q', '--allow-empty', '-m', 'e2e hidden tip')
    git('switch', '-q', 'main')
    git('commit', '-q', '--allow-empty', '-m', 'e2e main only')
    try {
      await page.goto('/git/tools/branches')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.locator('[data-branch="e2e-hide"]').getByRole('button', { name: 'Hide e2e-hide in the history' }).click()
      await expect(page.locator('[data-branch="e2e-hide"]').getByRole('button', { name: 'Show e2e-hide in the history' })).toHaveAttribute('aria-pressed', 'true')

      await page.getByRole('link', { name: 'Tree', exact: true }).click()
      const tree = page.getByTestId('git-tree')
      const branches = page.getByRole('button', { name: 'Branches', exact: true })
      await expect(tree.getByText('Merge branch side')).toBeVisible()
      await expect(tree.getByText('e2e hidden tip')).toHaveCount(0)
      await expect(branches).toHaveText('Every branch · 1 hidden')
      await branches.click()
      await page.getByRole('tab', { name: /^Hidden/ }).click()
      await page.getByRole('button', { name: 'Show all' }).click()
      await expect(tree.getByText('e2e hidden tip')).toBeVisible()
      await page.keyboard.press('Escape')

      const onlyCheckout = page.getByRole('checkbox', { name: 'Show only the history of the checkout chosen' })
      await onlyCheckout.click()
      await expect(branches).toHaveText('History of the checkout')
      await tree.getByText('e2e main only').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Show alone' }).click()
      await page.getByRole('menuitem', { name: 'main', exact: true }).click()
      await expect(branches).toHaveText('main')
      await expect(onlyCheckout).not.toBeChecked()
      await branches.click()
      await page.getByRole('button', { name: 'Show every branch', exact: true }).click()
      await page.keyboard.press('Escape')

      await tree.getByText('e2e hidden tip').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Show alone' }).click()
      await page.getByRole('menuitem', { name: 'e2e-hide', exact: true }).click()
      await expect(tree.getByText('e2e main only')).toHaveCount(0)
      await expect(tree.getByText('e2e hidden tip')).toBeVisible()
      await expect(tree.getByText('Merge branch side')).toBeVisible()
      await expect(branches).toHaveText('e2e-hide')

      await branches.click()
      const own = page.getByRole('checkbox', { name: /^Only commits not on / })
      await own.click()
      await expect(tree.getByText('Merge branch side')).toHaveCount(0)
      await expect(tree.getByText('e2e hidden tip')).toBeVisible()
      await own.click()
      await expect(tree.getByText('Merge branch side')).toBeVisible()

      await page.keyboard.press('Escape')
      await onlyCheckout.click()
      await expect(branches).toHaveText('History of the checkout')
      await expect(tree.getByText('e2e main only')).toBeVisible()
      await expect(tree.getByText('e2e hidden tip')).toHaveCount(0)
      await onlyCheckout.click()
      await expect(branches).toHaveText('e2e-hide')
      await expect(tree.getByText('e2e main only')).toHaveCount(0)

      await branches.click()
      await page.getByRole('checkbox', { name: 'Choose main', exact: true }).click()
      await expect(branches).toHaveText('2 branches')
      await expect(tree.getByText('e2e main only')).toBeVisible()
      await expect(tree.getByText('e2e hidden tip')).toBeVisible()
      await page.getByRole('button', { name: 'Show every branch', exact: true }).click()
      await expect(branches).toHaveText('Every branch')
    } finally {
      git('reset', '-q', '--hard', start)
      git('branch', '-q', '-D', 'e2e-hide')
    }
  })

  test('resizes a column of the history from its edge, kept on reload, and scrolls the labels of a commit by dragging them, the commit left unpicked', async ({ page }) => {
    const tags = Array.from({ length: 30 }, (_, index) => `e2e-label-${index}`)
    for (const tag of tags) {
      git('tag', tag)
    }
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      const author = page.getByRole('separator', { name: 'Width of the author column' })
      const authorHeader = page.locator('[aria-label="Columns of the history"] > *').nth(2)
      await expect(authorHeader).toHaveText('Author')
      const edge = await author.boundingBox()
      if (!edge) {
        throw new Error('The edge of the author column is not shown')
      }
      await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
      await page.mouse.down()
      await page.mouse.move(edge.x + edge.width / 2 - 40, edge.y + edge.height / 2, { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => (await authorHeader.boundingBox())?.width).toBe(168)
      await page.reload()
      await expect.poll(async () => (await authorHeader.boundingBox())?.width).toBe(168)
      await author.dblclick()
      await expect.poll(async () => (await authorHeader.boundingBox())?.width).toBe(128)

      const labels = tree.locator('[data-commit-refs]').filter({ hasText: 'e2e-label-0' })
      const row = tree.locator('[data-commit]').filter({ has: page.locator('[data-commit-refs]').filter({ hasText: 'e2e-label-0' }) })
      await expect(labels).toBeVisible()
      await expect(row).not.toHaveClass(/(^|\s)bg-accent(\s|$)/)
      const box = await labels.boundingBox()
      if (!box) {
        throw new Error('The labels of the commit are not shown')
      }
      await page.mouse.move(box.x + box.width - 10, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width - 90, box.y + box.height / 2, { steps: 8 })
      await page.mouse.up()
      expect(await labels.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
      await expect(row).not.toHaveClass(/(^|\s)bg-accent(\s|$)/)
      await labels.click()
      await expect(row).toHaveClass(/(^|\s)bg-accent(\s|$)/)
    } finally {
      for (const tag of tags) {
        git('tag', '-d', tag)
      }
    }
  })

  test('lists in the push dialog the commit the remote branch has not', async ({ page }) => {
    const main = await openTools(page)
    await main.getByRole('button', { name: 'Push', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Push 1 commit')).toBeVisible()
    await expect(dialog.getByText('feat: outgoing change')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /outgoing\.txt/ })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('shows the diff of a changed file, stages it and commits it, the outcome shown on the checkout without a terminal', async ({ page }) => {
    await writeFile(path.join(tools, 'notes.txt'), 'changed by e2e\n')
    const main = await openTools(page)
    await unfoldFiles(main, 1)
    await main.getByRole('button', { name: 'M notes.txt', exact: true }).click()
    await expect(main.locator('.monaco-diff-editor')).toContainText('changed by e2e')

    await main.getByRole('button', { name: 'Stage notes.txt', exact: true }).click()
    await expect(main.getByRole('button', { name: 'Unstage notes.txt', exact: true })).toBeAttached()
    const message = main.getByRole('textbox', { name: 'Message of the commit' })
    await message.fill('docs: e2e notes')
    const hook = path.join(tools, '.git', 'hooks', 'pre-commit')
    await writeFile(hook, '#!/bin/sh\necho "refused by the hook"\nexit 1\n', { mode: 0o755 })
    const action = main.locator('[data-git-action]')
    const amend = main.getByRole('checkbox', { name: 'Amend' })
    try {
      await amend.click()
      await main.getByRole('button', { name: 'Amend the last commit' }).click()
      await expect(action).toHaveAttribute('data-status', 'failed')
      await expect(amend).toBeChecked()
      await expect(message).toHaveValue('docs: e2e notes')
    } finally {
      await rm(hook, { force: true })
    }
    await amend.click()
    await main.getByRole('button', { name: 'Commit · 1 file' }).click()
    await expect(action).toHaveAttribute('data-status', 'succeeded')
    await expect(action).toContainText('git commit -m docs: e2e notes done')
    expect(git('log', '-1', '--format=%s')).toBe('docs: e2e notes')
    await expect(page).toHaveURL(/\/git\/tools\/checkouts$/)
    await expect(page.getByRole('complementary').first().getByText('git commit')).toHaveCount(0)
    await expect(main.getByText('No change to commit.')).toBeVisible()

    await action.getByRole('button', { name: 'Output' }).click()
    await expect(page.getByRole('dialog')).toContainText('docs: e2e notes')
    await page.keyboard.press('Escape')
    await action.getByRole('button', { name: 'Dismiss' }).click()
    await expect(action).toHaveCount(0)
  })

  test('folds the unchanged lines of a diff around its changes, then shows the whole file again', async ({ page }) => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`)
    await writeFile(path.join(tools, 'long.txt'), `${lines.join('\n')}\n`)
    git('add', 'long.txt')
    git('commit', '-q', '-m', 'e2e long file')
    try {
      await writeFile(path.join(tools, 'long.txt'), `${lines.map(line => (line === 'line 5' ? 'line five' : line)).join('\n')}\n`)
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('long.txt', { exact: true }).click()
      const diff = main.locator('.monaco-diff-editor')
      await expect(diff).toContainText('line five')
      const hidden = diff.locator('.diff-hidden-lines .center', { hasText: 'hidden lines' })
      await expect(hidden).toHaveCount(0)
      await main.getByRole('button', { name: 'Collapse the unchanged lines' }).click()
      await expect(hidden.first()).toBeVisible()
      const folded = await hidden.count()
      await expect(diff).toContainText('line five')
      await hidden.first().locator('a.default-control').click()
      await expect(hidden).toHaveCount(folded - 1)
      await diff.locator('.diff-refold').first().click()
      await expect(hidden).toHaveCount(folded)
      await main.getByRole('button', { name: 'Show the whole file' }).click()
      await expect(hidden).toHaveCount(0)
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('highlights the words of a change removing as many lines as it adds, and shows the other changes as lines alone', async ({ page }) => {
    await writeFile(path.join(tools, 'words.txt'), 'alpha\nshared start\nmiddle\nbeta\nomega\n')
    git('add', 'words.txt')
    git('commit', '-q', '-m', 'e2e words file')
    try {
      await writeFile(path.join(tools, 'words.txt'), 'alpha\nshared start plus\nmiddle\nbeta changed\ncompletely different text here\nomega\n')
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('words.txt', { exact: true }).click()
      const modified = main.locator('.monaco-diff-editor .editor.modified')
      await expect(modified).toContainText('completely different text here')
      const backgrounds = async (text: string): Promise<string[]> => modified.evaluate((editor, wanted) => {
        const line = [...editor.querySelectorAll<HTMLElement>('.view-lines .view-line')].find(candidate => candidate.textContent?.replaceAll(' ', ' ').includes(wanted))
        const overlay = [...editor.querySelectorAll<HTMLElement>('.view-overlays > div')].find(candidate => candidate.style.top === line?.style.top)
        return [...overlay?.querySelectorAll('.char-insert') ?? []].map(word => getComputedStyle(word).backgroundColor)
      }, text)
      const removed = async (text: string): Promise<{ plain: boolean, words: string[] }> => modified.evaluate((editor, wanted) => {
        const line = [...editor.querySelectorAll('.line-delete > .view-line')].find(candidate => candidate.textContent?.replaceAll(' ', ' ').trim() === wanted)
        return { plain: line?.classList.contains('diff-plain-line') ?? false, words: [...line?.querySelectorAll('.char-delete') ?? []].map(word => getComputedStyle(word).backgroundColor) }
      }, text)
      const transparent = 'rgba(0, 0, 0, 0)'
      await expect.poll(async () => (await backgrounds('shared start plus')).some(color => color !== transparent)).toBe(true)
      expect((await removed('shared start')).plain).toBe(false)
      expect((await backgrounds('beta changed')).every(color => color === transparent)).toBe(true)
      expect((await backgrounds('completely different text here')).every(color => color === transparent)).toBe(true)
      expect(await removed('beta')).toMatchObject({ plain: true })
      expect((await removed('beta')).words.every(color => color === transparent)).toBe(true)
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('stages a changed block, or the lines selected in it, from its icon in the margin, the diff read again each time, then throws the rest away once confirmed', async ({ page }) => {
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`)
    const words: Record<string, string> = { 'line 2': 'line two', 'line 9': 'line nine', 'line 10': 'line ten' }
    await writeFile(path.join(tools, 'blocks.txt'), `${lines.join('\n')}\n`)
    git('add', 'blocks.txt')
    git('commit', '-q', '-m', 'e2e blocks file')
    try {
      await writeFile(path.join(tools, 'blocks.txt'), `${lines.filter(line => line !== 'line 6').map(line => words[line] ?? line).join('\n')}\n`)
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('blocks.txt', { exact: true }).click()
      const diff = main.locator('.monaco-diff-editor')
      const bar = diff.locator('.diff-block-bar')
      const lineOf = (text: string): Locator => diff.locator('.editor.modified .view-line', { hasText: text })
      const removed = diff.locator('.editor.modified .view-zones')
      await expect(removed).toContainText('line 2')
      await expect(bar).toBeHidden()

      await lineOf('line two').hover()
      await bar.getByRole('button', { name: /^Stage this change/ }).click()
      await expect.poll(() => git('diff', '--cached', '--', 'blocks.txt')).toContain('+line two')
      expect(git('diff', '--cached', '--', 'blocks.txt')).not.toContain('line nine')
      await expect(removed).not.toContainText('line 2')

      await lineOf('line 5').hover()
      await expect(bar).toBeHidden()
      await removed.getByText('line 6', { exact: true }).hover()
      await bar.getByRole('button', { name: /^Stage this change/ }).click()
      await expect.poll(() => git('diff', '--cached', '--', 'blocks.txt')).toContain('-line 6')
      await expect(removed).not.toContainText('line 6')

      await lineOf('line ten').dblclick()
      await bar.getByRole('button', { name: /^Stage this change/ }).click()
      await expect.poll(() => git('diff', '--cached', '--', 'blocks.txt')).toContain('+line ten')
      expect(git('diff', '--cached', '--', 'blocks.txt')).not.toContain('+line nine')
      await expect(removed).not.toContainText('line 10')

      await lineOf('line nine').hover()
      await bar.getByRole('button', { name: /^Discard this change/ }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Throw away' }).click()
      await expect.poll(() => readFile(path.join(tools, 'blocks.txt'), 'utf8')).not.toContain('line nine')
      expect(await readFile(path.join(tools, 'blocks.txt'), 'utf8')).toContain('line two\n')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('stages the line of the cursor from the bar of the diff as VS Code stages a selection, nothing of another change with it', async ({ page }) => {
    const lines = Array.from({ length: 7 }, (_, index) => `line ${index + 1}`)
    const words: Record<string, string> = { 'line 1': 'line one', 'line 4': 'line four', 'line 5': 'line five', 'line 6': 'line six' }
    await writeFile(path.join(tools, 'cursor.txt'), `${lines.join('\n')}\n`)
    git('add', 'cursor.txt')
    git('commit', '-q', '-m', 'e2e cursor file')
    try {
      await writeFile(path.join(tools, 'cursor.txt'), `${lines.map(line => words[line] ?? line).join('\n')}\n`)
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('cursor.txt', { exact: true }).click()
      const diff = main.locator('.monaco-diff-editor')
      await diff.locator('.editor.modified .view-line', { hasText: 'line five' }).click()
      await main.getByRole('button', { name: 'Stage selection' }).click()
      await expect.poll(() => git('diff', '--cached', '--', 'cursor.txt')).toContain('+line five')
      const staged = git('diff', '--cached', '--', 'cursor.txt')
      expect(staged).toContain('-line 5\n')
      expect(staged).not.toContain('line four')
      expect(staged).not.toContain('line six')
      expect(staged).not.toContain('line one')
      expect(staged).not.toContain('-line 1\n')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('keeps the lines enclosing the top of a diff at its top while scrolling, until turned off', async ({ page }) => {
    const body = Array.from({ length: 60 }, (_, index) => `    step${index + 1}()`)
    const source = (last: string): string => `export function outer () {\n  function inner () {\n${[...body, `    ${last}`].join('\n')}\n  }\n}\n`
    await writeFile(path.join(tools, 'nested.ts'), source('done()'))
    git('add', 'nested.ts')
    git('commit', '-q', '-m', 'e2e nested file')
    try {
      await writeFile(path.join(tools, 'nested.ts'), source('finished()'))
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('nested.ts', { exact: true }).click()
      const diff = main.locator('.monaco-diff-editor')
      await expect(diff).toContainText('export function outer')
      await diff.locator('.editor.modified .view-line', { hasText: 'step1()' }).hover()
      await page.mouse.wheel(0, 600)
      const sticky = diff.locator('.editor.modified .sticky-widget')
      await expect(sticky).toContainText('function inner')
      await main.getByRole('button', { name: 'Stop keeping the enclosing lines at the top' }).click()
      await expect(sticky).toHaveCount(0)
      await main.getByRole('button', { name: 'Keep the enclosing lines at the top while scrolling' }).click()
      await expect(sticky).toContainText('function inner')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
    }
  })

  test('highlights the script of a Vue component in its diff', async ({ page }) => {
    await writeFile(path.join(tools, 'Widget.vue'), '<template>\n  <p>{{ total }}</p>\n</template>\n\n<script setup lang="ts">\nconst total: number = 1\n</script>\n')
    try {
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('Widget.vue', { exact: true }).click()
      const line = main.locator('.monaco-diff-editor .view-line', { hasText: 'const total' })
      await expect.poll(async () => new Set(await line.locator('span span').evaluateAll((spans: Element[]): string[] => spans.map(span => span.className))).size).toBeGreaterThan(2)
    } finally {
      await rm(path.join(tools, 'Widget.vue'), { force: true })
    }
  })

  test('throws away a file not tracked only once confirmed', async ({ page }) => {
    await writeFile(path.join(tools, 'scratch.txt'), 'scratch\n')
    const main = await openTools(page)
    await unfoldFiles(main, 1)
    await main.getByRole('button', { name: 'Remove scratch.txt' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(access(path.join(tools, 'scratch.txt'))).resolves.toBeUndefined()

    await main.getByRole('button', { name: 'Remove scratch.txt' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Throw away' }).click()
    await expect(main.getByText('No change to commit.')).toBeVisible()
    await expect(access(path.join(tools, 'scratch.txt'))).rejects.toThrow()
  })

  test('leaves the checkout as it was when git refuses to switch over a change it would lose', async ({ page }) => {
    await writeFile(path.join(tools, 'notes.txt'), 'kept\n')
    const main = await openTools(page)
    await main.getByRole('button', { name: 'Switch branch' }).click()
    const local = page.getByRole('tree', { name: 'Local branches' })
    await expect(local.getByRole('treeitem', { name: 'main', exact: true })).toHaveAttribute('aria-level', '1')
    await page.getByRole('tab', { name: /^Remote/ }).click()
    await expect(page.getByRole('tree', { name: 'Remote branches' }).getByRole('treeitem', { name: 'main', exact: true })).toHaveAttribute('aria-level', '2')
    await page.getByRole('tab', { name: /^Local/ }).click()
    await page.getByRole('treeitem', { name: 'other', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Switch' }).click()
    const action = main.locator('[data-git-action]')
    await expect(action).toHaveAttribute('data-status', 'failed')
    await expect(action).toContainText('git switch other failed')
    await action.getByRole('button', { name: 'Output' }).click()
    await expect(page.getByRole('dialog')).toContainText('notes.txt')
    await page.keyboard.press('Escape')
    expect(git('status', '--porcelain')).toBe('M notes.txt')
    expect(git('branch', '--show-current')).toBe('main')
    expect(await readFile(path.join(tools, 'notes.txt'), 'utf8')).toBe('kept\n')

    const after = await openTools(page)
    await expect(after.getByRole('button', { name: 'Switch branch' })).toContainText('main')
    git('checkout', '-q', '--', 'notes.txt')
  })

  test('merges a branch into the branch of the main folder from the Branches tab, then rebases it onto that branch', async ({ page }) => {
    const start = git('rev-parse', 'HEAD')
    git('switch', '-q', '-c', 'e2e-join')
    git('commit', '-q', '--allow-empty', '-m', 'e2e joined commit')
    const joined = git('rev-parse', 'HEAD')
    git('switch', '-q', 'main')
    try {
      await page.goto('/git/tools/branches')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const row = page.getByRole('list', { name: 'Local branches' }).locator('[data-branch="e2e-join"]')
      for (const kind of ['Merge', 'Rebase'] as const) {
        await row.hover()
        await row.getByTitle(kind === 'Merge' ? 'Merge e2e-join into main' : 'Rebase main onto e2e-join').click()
        await page.getByRole('alertdialog').getByRole('button', { name: kind, exact: true }).click()
        await expect(page.locator('[data-git-action]', { hasText: kind.toLowerCase() })).toHaveAttribute('data-status', 'succeeded')
        expect(git('rev-parse', 'HEAD')).toBe(joined)
        git('reset', '-q', '--hard', start)
        await page.getByRole('button', { name: 'Read the repositories again' }).click()
      }
    } finally {
      git('reset', '-q', '--hard', start)
      git('branch', '-q', '-D', 'e2e-join')
    }
  })

  test('shows thousands of tags and branches of a remote a window of rows at a time, any of them found by search', async ({ page }) => {
    const head = git('rev-parse', 'HEAD')
    const refs = [...Array.from({ length: 3000 }, (_, index) => `refs/tags/e2e-many-${index}`), ...Array.from({ length: 2000 }, (_, index) => `refs/remotes/origin/e2e-many/${index}`)]
    execFileSync('git', ['update-ref', '--stdin'], { cwd: tools, env: gitEnv, input: refs.map(ref => `create ${ref} ${head}\n`).join('') })
    try {
      await page.goto('/git/tools/branches')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.getByRole('tab', { name: /^Tags/ }).click()
      const tags = page.getByRole('list', { name: 'Tags' })
      await expect(tags.locator('[data-tag]').first()).toBeVisible()
      expect(await tags.locator('[data-tag]').count()).toBeLessThan(100)
      await tags.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
      await page.getByRole('textbox', { name: 'Search tags' }).fill('e2e-many-2999')
      await expect(tags.locator('[data-tag="e2e-many-2999"]')).toBeVisible()

      await page.getByRole('tab', { name: /^Remote/ }).click()
      await page.getByRole('textbox', { name: 'Search branches' }).fill('')
      const remote = page.getByRole('list', { name: 'Remote branches' })
      await expect(remote.getByRole('button', { name: 'e2e-many 2000', exact: true })).toHaveAttribute('aria-expanded', 'true')
      await expect(remote.locator('[data-branch]').first()).toBeVisible()
      expect(await remote.locator('[data-branch]').count()).toBeLessThan(100)
    } finally {
      execFileSync('git', ['update-ref', '--stdin'], { cwd: tools, env: gitEnv, input: refs.map(ref => `delete ${ref}\n`).join('') })
    }
  })

  test('creates, renames and deletes a branch from the Branches tab, its folders shown as a tree', async ({ page }) => {
    await page.goto('/git/tools/branches')
    const list = page.getByRole('list', { name: 'Local branches' })
    await expect(list.locator('[data-branch="main"]')).toContainText('Main folder')

    await page.getByRole('button', { name: 'New branch' }).click()
    await page.getByLabel('Name').fill('feat/e2e-branch')
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(list.getByRole('button', { name: /^feat/ })).toBeVisible()
    const created = list.locator('[data-branch="feat/e2e-branch"]')
    await expect(created).toContainText('e2e-branch')
    expect(git('branch', '--list', 'feat/e2e-branch')).toContain('feat/e2e-branch')

    await created.hover()
    await created.getByTitle('Rename feat/e2e-branch').click()
    await page.getByRole('alertdialog').getByRole('textbox').fill('feat/e2e-renamed')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Rename' }).click()
    const renamed = list.locator('[data-branch="feat/e2e-renamed"]')
    await expect(renamed).toBeVisible()

    await renamed.hover()
    await renamed.getByTitle('Delete feat/e2e-renamed').click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('nothing is lost')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-branch="feat/e2e-renamed"]')).toHaveCount(0)
    expect(git('branch', '--list', 'feat/e2e-*')).toBe('')
  })

  test('stashes a change from the Stash tab, brings back one file of it, then pops it', async ({ page }) => {
    await writeFile(path.join(tools, 'notes.txt'), 'stashed by e2e\n')
    await page.goto('/git/tools/stash')
    await page.getByRole('button', { name: 'Read the repositories again' }).click()
    await page.getByRole('button', { name: 'New stash' }).click()
    await page.getByRole('textbox', { name: 'Message of the stash' }).fill('e2e stash')
    await page.getByRole('button', { name: /^Stash 1 change$/ }).click()
    const stash = page.getByRole('list', { name: 'Stashes' }).locator('[data-stash="0"]')
    await expect(stash).toContainText('On main: e2e stash')
    expect(git('status', '--porcelain')).toBe('')

    await stash.click()
    await page.getByRole('button', { name: 'M notes.txt', exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Restore in Main folder' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restore', exact: true }).click()
    await expect.poll(async () => readFile(path.join(tools, 'notes.txt'), 'utf8')).toBe('stashed by e2e\n')
    git('checkout', '-q', '--', 'notes.txt')

    await page.getByRole('button', { name: 'Pop', exact: true }).last().click()
    await expect(page.locator('[data-git-action]')).toContainText('git stash pop stash@{0} done')
    await expect(page.getByText('No stash.')).toBeVisible()
    expect(await readFile(path.join(tools, 'notes.txt'), 'utf8')).toBe('stashed by e2e\n')
    git('checkout', '-q', '--', 'notes.txt')
  })

  test('reads the stashes and the branches made outside the page again, once the repositories are read again or the tab shown again', async ({ page }) => {
    await page.goto('/git/tools/branches')
    const list = page.getByRole('list', { name: 'Local branches' })
    await expect(list.locator('[data-branch="main"]')).toBeVisible()
    await page.getByRole('link', { name: 'Stash', exact: true }).click()
    await expect(page.getByRole('button', { name: 'New stash' })).toBeVisible()
    git('branch', 'e2e-outside')
    await writeFile(path.join(tools, 'notes.txt'), 'stashed outside\n')
    git('stash', 'push', '-q', '-m', 'e2e outside')
    try {
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await expect(page.getByText('e2e outside')).toBeVisible()
      await page.getByRole('link', { name: 'Branches', exact: true }).click()
      await expect(list.locator('[data-branch="e2e-outside"]')).toBeVisible()
    } finally {
      git('stash', 'drop', '-q')
      git('branch', '-q', '-D', 'e2e-outside')
    }
  })

  test('resolves the conflicts of a stash popped over a commit in the conflict tool, the file written and staged, the stash kept', async ({ page }) => {
    await writeFile(path.join(tools, 'notes.txt'), 'from the stash\n')
    git('stash', 'push', '-q', '-m', 'e2e conflict')
    await writeFile(path.join(tools, 'notes.txt'), 'committed meanwhile\n')
    git('commit', '-q', '-am', 'e2e meanwhile')
    try {
      await page.goto('/git/tools/stash')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.getByRole('list', { name: 'Stashes' }).locator('[data-stash="0"]').click()
      await page.getByRole('button', { name: 'Pop', exact: true }).last().click()
      const action = page.locator('[data-git-action]')
      await expect(action).toHaveAttribute('data-status', 'conflicts')
      await action.getByRole('button', { name: 'Resolve' }).click()

      const tool = page.locator('[data-git-conflicts]')
      await expect(tool.getByText('Conflict 1 / 1')).toBeVisible()
      await expect(tool.getByRole('button', { name: 'Mark resolved' })).toBeDisabled()
      await tool.getByRole('button', { name: 'All theirs', exact: true }).click()
      await expect(tool.getByText('all resolved')).toBeVisible()
      await tool.getByRole('button', { name: 'Mark resolved' }).click()
      await expect(tool.getByText('Every conflict is resolved.')).toBeVisible()
      await tool.getByRole('button', { name: 'Close' }).click()
      await expect(action).toHaveAttribute('data-status', 'resolved')
      await expect(action.getByRole('button', { name: 'Resolve' })).toHaveCount(0)
      expect(await readFile(path.join(tools, 'notes.txt'), 'utf8')).toBe('from the stash\n')
      expect(git('status', '--porcelain')).toBe('M  notes.txt')
      expect(git('stash', 'list')).toContain('e2e conflict')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
      git('stash', 'drop', '-q')
    }
  })

  test('builds the result of a merge line by line, its CRLF and byte order mark kept, a block undone by hand left to the hand until Reset', async ({ page }) => {
    const mark = String.fromCharCode(0xfeff)
    const file = path.join(tools, 'lines.txt')
    const text = (lines: string[]): string => `${mark}${lines.map(line => `${line}\r\n`).join('')}`
    await writeFile(file, text(['a', 'b', 'c', 'd', 'e', 'f', 'g']))
    git('add', 'lines.txt')
    git('commit', '-q', '-m', 'e2e lines')
    git('switch', '-q', '-c', 'e2e-other')
    await writeFile(file, text(['a', 'T1', 'c', 'd', 'e', 'f', 'T2']))
    git('commit', '-q', '-am', 'e2e theirs')
    git('switch', '-q', 'main')
    await writeFile(file, text(['a', 'O1', 'O2', 'c', 'd', 'e', 'f', 'O3']))
    git('commit', '-q', '-am', 'e2e ours')
    expect(() => git('merge', 'e2e-other')).toThrow()
    try {
      const main = await openTools(page)
      await main.locator('[data-git-conflict-banner]').getByRole('button', { name: 'Resolve' }).click()
      const tool = page.locator('[data-git-conflicts]')
      const ours = tool.locator('[data-conflict-pane="ours"]')
      const theirs = tool.locator('[data-conflict-pane="theirs"]')
      const theirBlock = (block: number): Locator => theirs.locator('.git-conflict-zone-box', { hasText: `Conflict ${block} ·` })
      await expect(tool.getByText('Conflict 1 / 2')).toBeVisible()

      await ours.locator('.git-conflict-pick').nth(1).click()
      await theirBlock(1).click({ force: true })
      await theirBlock(2).click({ force: true })
      await expect(tool.getByText('all resolved')).toBeVisible()

      await tool.locator('[data-conflict-pane="result"] .view-line', { hasText: 'T2' }).click()
      await page.keyboard.type('x')
      await expect(theirBlock(2)).toBeDisabled()
      await expect(theirBlock(1)).toBeEnabled()
      await tool.getByRole('button', { name: 'Reset' }).click()
      await expect(tool.getByText('2 left')).toBeVisible()
      await expect(theirBlock(2)).toBeEnabled()

      await ours.locator('.git-conflict-pick').nth(1).click()
      await theirBlock(1).click({ force: true })
      await theirBlock(2).click({ force: true })
      await tool.getByRole('button', { name: 'Close' }).click()
      const leave = page.getByRole('alertdialog')
      await expect(leave).toContainText('lines.txt is lost')
      await leave.getByRole('button', { name: 'Cancel' }).click()
      await expect(tool.getByText('all resolved')).toBeVisible()
      await tool.getByRole('button', { name: 'Mark resolved' }).click()
      await expect(tool.getByText('Every conflict is resolved.')).toBeVisible()
      expect(await readFile(file, 'utf8')).toBe(text(['a', 'O2', 'T1', 'c', 'd', 'e', 'f', 'T2']))
      expect(git('status', '--porcelain')).toBe('M  lines.txt')
      await tool.getByRole('button', { name: 'Close' }).click()
      await expect(tool).toHaveCount(0)
    } finally {
      git('merge', '--abort')
      git('reset', '-q', '--hard', 'HEAD~2')
      git('branch', '-q', '-D', 'e2e-other')
    }
  })

  test('filters the history by message, author, a period or an interval to the minute, then shows it all again', async ({ page }) => {
    const old = '2000-01-01T09:00:00'
    git('commit', '-q', '--allow-empty', '-m', 'e2e filtered commit')
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'e2e filtered old'], { cwd: tools, env: { ...gitEnv, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old } })
    git('-c', 'user.name=Other', '-c', 'user.email=other@example.dev', 'commit', '-q', '--allow-empty', '-m', 'e2e filtered other')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      const tree = page.getByTestId('git-tree')
      const subjects = tree.locator('[data-commit]')
      await expect(subjects.nth(1)).toBeVisible()
      await page.getByRole('textbox', { name: 'Text the message of a commit holds' }).fill('E2E FILTERED')
      await expect(subjects).toHaveCount(3)
      const period = page.getByRole('button', { name: 'Period', exact: true })
      const author = page.getByRole('button', { name: 'Author', exact: true })
      await period.click()
      await page.getByRole('button', { name: 'Last 24 hours' }).click()
      await expect(period).toHaveText('Last 24 hours')
      await expect(subjects).toHaveCount(2)
      await expect(subjects).toContainText(['e2e filtered other', 'e2e filtered commit'])
      await author.click()
      await page.getByRole('group', { name: 'Authors' }).getByRole('checkbox', { name: 'Choose Other' }).click()
      await page.keyboard.press('Escape')
      await expect(author).toHaveText('Other')
      await expect(subjects).toHaveCount(1)
      await expect(subjects).toContainText('e2e filtered other')

      await period.click()
      await page.getByLabel('From', { exact: true }).fill('2000-01-01T08:00')
      await page.getByLabel('To', { exact: true }).fill('2000-01-01T09:30')
      await page.getByRole('form', { name: 'Interval' }).getByRole('button', { name: 'Apply' }).click()
      await expect(period).not.toHaveText('Last 24 hours')
      await expect(subjects).toHaveCount(0)
      await author.click()
      await page.getByRole('button', { name: 'Show every author' }).click()
      await page.keyboard.press('Escape')
      await expect(subjects).toHaveCount(1)
      await expect(subjects).toContainText('e2e filtered old')
      await page.getByRole('button', { name: 'Clear' }).click()
      await expect(subjects.nth(3)).toBeVisible()
      await expect(period).toHaveText('Any time')
      await expect(author).toHaveText('Every author')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~3')
    }
  })

  test('cherry-picks a commit of another branch from its menu in the history, into the checkout chosen', async ({ page }) => {
    git('switch', '-q', '-c', 'e2e-pick')
    await writeFile(path.join(tools, 'picked.txt'), 'picked\n')
    git('add', 'picked.txt')
    git('commit', '-q', '-m', 'e2e picked commit')
    const picked = git('rev-parse', 'HEAD')
    git('switch', '-q', 'main')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.locator(`[data-commit="${picked}"]`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Cherry-pick into Main folder' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cherry-pick', exact: true }).click()
      await expect(page.locator('[data-git-action]', { hasText: 'cherry-pick' }).first()).toHaveAttribute('data-status', 'succeeded')
      expect(await readFile(path.join(tools, 'picked.txt'), 'utf8')).toBe('picked\n')
      expect(git('log', '-1', '--format=%s')).toBe('e2e picked commit')
    } finally {
      git('reset', '-q', '--hard', 'HEAD~1')
      git('branch', '-q', '-D', 'e2e-pick')
    }
  })

  test('tags a commit from its menu in the history, lists the annotated tag in Tags, then deletes it', async ({ page }) => {
    const head = git('rev-parse', 'HEAD')
    try {
      await page.goto('/git/tools/tree')
      await page.getByRole('button', { name: 'Read the repositories again' }).click()
      await page.locator(`[data-commit="${head}"]`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Create a tag here…' }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByRole('textbox', { name: 'Name of the tag' }).fill('v9.9.9-e2e')
      await dialog.getByRole('textbox', { name: 'Message of the tag' }).fill('e2e release')
      await dialog.getByRole('button', { name: 'Create' }).click()
      await expect.poll(() => git('tag', '--list', 'v9.9.9-e2e')).toBe('v9.9.9-e2e')
      expect(git('cat-file', '-t', 'v9.9.9-e2e')).toBe('tag')

      await page.goto('/git/tools/branches')
      await page.getByRole('tab', { name: /^Tags/ }).click()
      const tag = page.getByRole('list', { name: 'Tags' }).locator('[data-tag="v9.9.9-e2e"]')
      await expect(tag).toContainText('e2e release')
      await tag.hover()
      await tag.getByTitle('Delete v9.9.9-e2e').click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.locator('[data-tag="v9.9.9-e2e"]')).toHaveCount(0)
      await expect.poll(() => git('tag', '--list', 'v9.9.9-e2e')).toBe('')
    } finally {
      if (git('tag', '--list', 'v9.9.9-e2e')) {
        git('tag', '-d', 'v9.9.9-e2e')
      }
    }
  })

  test('finds in the reflog a commit a reset left, and compares two commits of the history', async ({ page }) => {
    git('commit', '-q', '--allow-empty', '-m', 'e2e lost commit')
    git('reset', '-q', '--hard', 'HEAD~1')
    await page.goto('/git/tools/tree')
    await page.getByRole('button', { name: 'Read the repositories again' }).click()
    await page.getByRole('button', { name: 'Reflog' }).click()
    const reflog = page.getByRole('dialog')
    await expect(reflog.locator('[data-reflog="HEAD@{0}"]')).toContainText('reset: moving to HEAD~1')
    await expect(reflog.locator('[data-reflog="HEAD@{1}"]')).toContainText('commit: e2e lost commit')
    await page.keyboard.press('Escape')
    await expect(reflog).toHaveCount(0)

    const commits = page.getByTestId('git-tree').locator('[data-commit]')
    await commits.nth(0).click()
    await commits.nth(1).click({ modifiers: ['ControlOrMeta'] })
    await expect(page.getByTestId('git-compare')).toBeVisible()
    await expect(commits.nth(1)).toHaveAttribute('data-compared', 'true')
    await page.getByRole('button', { name: 'Stop comparing' }).click()
    await expect(page.getByTestId('git-compare')).toHaveCount(0)
  })

  test('leaves every file of an extension out through the .gitignore of the checkout, from the menu of an untracked file', async ({ page }) => {
    const ignore = path.join(tools, '.gitignore')
    const before = await readFile(ignore, 'utf8').catch(() => null)
    await writeFile(path.join(tools, 'e2e.log'), 'log\n')
    try {
      const main = await openTools(page)
      await unfoldFiles(main, 1)
      await main.getByTitle('e2e.log', { exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Ignore every .log file' }).click()
      await expect.poll(() => readFile(ignore, 'utf8').catch(() => '')).toContain('*.log\n')
      expect(git('status', '--porcelain', '--', 'e2e.log')).toBe('')
    } finally {
      await rm(path.join(tools, 'e2e.log'), { force: true })
      await (before === null ? rm(ignore, { force: true }) : writeFile(ignore, before))
    }
  })

  test('adds a worktree in .worktrees from its row, git ignoring the folder through the local exclusions', async ({ page }) => {
    await openTools(page)
    await page.getByRole('button', { name: 'New worktree' }).click()
    await page.getByLabel('Name').fill('e2e-tree')
    await page.getByLabel('New branch').fill('feat/e2e-tree')
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page.locator('section[data-checkout]').first().locator('[data-git-action]', { hasText: 'worktree add' })).toHaveAttribute('data-status', 'succeeded')
    expect(git('worktree', 'list')).toContain('.worktrees/e2e-tree')
    expect(await readFile(path.join(tools, '.git', 'info', 'exclude'), 'utf8')).toContain('.worktrees/\n')

    await openTools(page)
    const worktree = page.locator('section[data-checkout$=".worktrees/e2e-tree"]')
    await expect(worktree).toBeVisible()
    await expect(worktree.getByRole('button', { name: 'Switch branch' })).toContainText('feat/e2e-tree')
  })
})

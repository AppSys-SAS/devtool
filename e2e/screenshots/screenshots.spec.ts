import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'

/** An MCP client, as much of it as the screenshots use. */
interface McpClient {
  connect (transport: unknown): Promise<void>
  callTool (call: { name: string, arguments: Record<string, unknown> }): Promise<unknown>
  close (): Promise<void>
}

/** The MCP client package, as much of it as the screenshots use. */
interface McpClientPackage {
  Client: new (info: { name: string, version: string }) => McpClient
  StreamableHTTPClientTransport: new (url: URL) => unknown
}

/** Elements of a captured page whose content does not fit. */
interface Overflow {
  name: string
  truncated: string[]
  horizontal: boolean
}

const root = path.resolve(import.meta.dirname, '..', '..')
const folder = process.env.SCREENSHOTS_FOLDER ?? path.join(root, 'docs', 'public', 'screenshots')
const HOME_TEXTS = [os.homedir(), `${path.dirname(os.homedir())}/`].map(text => text.toLowerCase())
const DEMO_TEXT = execFileSync('git', ['ls-files', '-z', 'docs/examples/demo'], { cwd: root, encoding: 'utf-8' })
  .split('\0')
  .filter(file => file !== '')
  .map(file => readFileSync(path.join(root, file), 'utf-8'))
  .join('\n')
  .toLowerCase()
const NAME_PARTS = os.userInfo().username.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter(part => part.length >= 3 && !holdsWord(DEMO_TEXT, part))
const SCHEMES = ['light', 'dark'] as const
const staging = path.join(root, 'test-results', 'screenshots', 'images')
const report = path.join(root, 'test-results', 'screenshots', 'overflows.json')
const mcp = createRequire(path.join(root, 'packages', 'mcp', 'package.json'))('@modelcontextprotocol/client') as McpClientPackage
const overflows: Overflow[] = []

/**
 * Lists the truncated texts of the page that do not fit, and whether the page scrolls sideways.
 * @param page - The page.
 * @returns The truncated texts and the horizontal overflow.
 */
async function overflowsOf (page: Page): Promise<{ truncated: string[], horizontal: boolean }> {
  return page.evaluate(() => ({
    truncated: [...document.querySelectorAll<HTMLElement>('.truncate')]
      .filter(element => element.offsetParent !== null && element.scrollWidth > element.clientWidth + 1)
      .map(element => (element.textContent ?? '').trim().slice(0, 80)),
    horizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth
  }))
}

/**
 * Gives every text the page renders or carries: visible text, titles, link targets and field values.
 * @param page - The page.
 * @returns The texts, joined.
 */
async function textsOf (page: Page): Promise<string> {
  return page.evaluate(() => [
    document.body.innerText,
    ...[...document.querySelectorAll('[title]')].map(element => element.getAttribute('title') ?? ''),
    ...[...document.querySelectorAll('a[href]')].map(element => element.getAttribute('href') ?? ''),
    ...[...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].map(element => element.value)
  ].join('\n'))
}

/**
 * Tells whether a text holds a word, as a whole word.
 * @param text - The text, in lower case.
 * @param word - The word, letters and digits only, in lower case.
 * @returns Whether the text holds the word.
 */
function holdsWord (text: string, word: string): boolean {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${word}(?:$|[^\\p{L}\\p{N}])`, 'u').test(text)
}

/**
 * Fails when the page shows the home folder or a part of the name of the user running the capture
 * that the example itself never uses.
 * @param page - The page.
 * @param name - Name of the screenshot, for the message.
 */
async function assertNothingPersonal (page: Page, name: string): Promise<void> {
  const texts = (await textsOf(page)).toLowerCase()
  const found = [...HOME_TEXTS.filter(text => texts.includes(text)), ...NAME_PARTS.filter(part => holdsWord(texts, part))]
  expect(found, `${name} shows personal data of this machine`).toEqual([])
}

/**
 * Fails when the page shows an error: an error box or toast, a failed command, or a text in the color
 * of errors outside the buttons, the badges of denied actions and the badges of conflicts.
 * @param page - The page.
 * @param name - Name of the screenshot, for the message.
 */
async function assertNoError (page: Page, name: string): Promise<void> {
  const errors = await page.evaluate(() => [...document.querySelectorAll('[class*="destructive"]')]
    .filter((element): element is HTMLElement => element instanceof HTMLElement && element.checkVisibility())
    .filter(element => {
      const tokens = new Set(element.classList)
      if (element.innerText.trim() === 'Conflict') {
        return false
      }
      return ['bg-destructive/5', 'bg-destructive/10', 'border-destructive/40', 'border-destructive/50', 'border-destructive/60'].some(token => tokens.has(token))
        || (tokens.has('text-destructive') && !tokens.has('bg-destructive/15') && !element.closest('button'))
    })
    .map(element => element.innerText.trim().slice(0, 120)))
  expect(errors, `${name} shows an error`).toEqual([])
}

/**
 * Captures the page in each color scheme, as `<name>-light.png` and `<name>-dark.png` in the staging
 * folder, recording what overflows, once it shows no error and nothing personal. The page is left in
 * dark mode.
 * @param page - The page.
 * @param name - Name of the screenshot, without scheme nor extension.
 */
async function capture (page: Page, name: string): Promise<void> {
  await page.mouse.move(1430, 450)
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme })
    await (scheme === 'dark' ? expect(page.locator('html')) : expect(page.locator('html')).not).toHaveClass(/\bdark\b/)
    await page.waitForTimeout(600)
    await assertNoError(page, name)
    await assertNothingPersonal(page, name)
    await page.screenshot({ path: path.join(staging, `${name}-${scheme}.png`), animations: 'disabled', caret: 'hide' })
    overflows.push({ name: `${name}-${scheme}`, ...await overflowsOf(page) })
  }
}

/**
 * Replaces the screenshots of the docs with those of the staging folder, copying them over the previous
 * ones before removing the ones no longer taken, so that no screenshot is ever missing.
 */
async function publishScreenshots (): Promise<void> {
  await fs.mkdir(folder, { recursive: true })
  const taken = new Set(await fs.readdir(staging))
  for (const file of taken) {
    await fs.copyFile(path.join(staging, file), path.join(folder, file))
  }
  for (const file of (await fs.readdir(folder)).filter(file => file.endsWith('.png') && !taken.has(file))) {
    await fs.rm(path.join(folder, file))
  }
}

/**
 * Fails when the Environment page shows an error, or an item that neither the local copy nor its
 * backend holds, or whose backend copy is unknown.
 * @param page - The Environment page, its backends listed.
 */
async function assertEnvironmentHealthy (page: Page): Promise<void> {
  await assertNoError(page, 'the Environment page')
  const lines = (await page.locator('main').innerText()).split('\n').map(line => line.trim())
  expect(lines.filter(line => line === 'Missing' || line === 'Unknown'), 'items are missing or unknown').toEqual([])
}

/**
 * Waits for the Certificates card to list both certificates of the demo with their expiry, then fails
 * when it shows a renewal error or an expiry warning.
 * @param page - The Server page.
 */
async function assertCertificatesHealthy (page: Page): Promise<void> {
  const card = page.locator('[data-slot="card"]', { hasText: 'Certificates the load balancer serves.' })
  for (const name of ['localhost', 'demo.test']) {
    await expect(card.getByText(name, { exact: true })).toBeVisible({ timeout: 30_000 })
  }
  await expect(card.getByText(/^expires /)).toHaveCount(2)
  await expect(card.locator('.text-destructive, .text-amber-600')).toHaveCount(0)
  await expect(page.getByText(/has not succeeded yet|Renew it soon|Replace it soon|exited with code/)).toHaveCount(0)
}

/**
 * Types the demo password in every secret dialog that shows up, until none does for a while.
 * @param page - The page.
 * @param name - When given, captures under this name the first dialog asking the secret of a file.
 */
async function unlockSecrets (page: Page, name?: string): Promise<void> {
  const secret = page.getByRole('dialog', { name: 'Secret needed' })
  let captured = name === undefined
  while (await secret.waitFor({ timeout: 10_000 }).then(() => true, () => false)) {
    if (!captured && (await secret.innerText()).includes('the file')) {
      await capture(page, name!)
      captured = true
    }
    await secret.getByRole('textbox').fill('demo')
    await secret.getByRole('button', { name: 'Unlock' }).click()
    await expect(secret).toBeHidden()
  }
}

/**
 * Lists the copies of the backends again, giving the secrets they ask for.
 * @param page - The Environment page.
 */
async function refreshEnvironment (page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Refresh' }).click()
  await unlockSecrets(page)
  await page.waitForTimeout(3000)
}

/**
 * Selects items of the Environment page and pushes them, typing the demo password whenever one is
 * asked.
 * @param page - The Environment page.
 * @param items - Paths of the items.
 * @param secretCapture - When given, captures under this name the first dialog asking the secret of a file.
 */
async function pushItems (page: Page, items: string[], secretCapture?: string): Promise<void> {
  for (const item of items) {
    await selectItem(page, item)
  }
  await page.getByRole('button', { name: 'Push', exact: true }).click()
  const confirm = page.getByRole('alertdialog')
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /^Push/ }).last().click()
  }
  await unlockSecrets(page, secretCapture)
  await assertRunSucceeded(page, 'Push')
}

/**
 * Waits for the pull or push of the Environment page to finish, then fails when one of its items did
 * not succeed.
 * @param page - The Environment page.
 * @param action - Label of the action.
 */
async function assertRunSucceeded (page: Page, action: 'Pull' | 'Push'): Promise<void> {
  await expect(page.getByText(`${action} finished`)).toBeVisible({ timeout: 120_000 })
  const [done, total] = (await page.locator('span', { hasText: /^\s*\d+ \/ \d+ done\s*$/ }).innerText({ timeout: 10_000 })).match(/\d+/g)!.map(Number)
  expect(done, `the ${action.toLowerCase()} did not finish every item`).toBe(total)
}

/**
 * Signs in through the sign-in page of the demo issuer, which accepts any user name.
 * @param page - The page of the devtool.
 */
async function signIn (page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign in' }).click()
  const popup = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Open the sign-in page' }).click()
  const issuer = await popup
  await issuer.locator('input[name="username"]').fill('ada')
  await issuer.locator('form').evaluate(form => (form as HTMLFormElement).requestSubmit())
  await expect(page.getByText('Ada Lovelace')).toBeVisible({ timeout: 30_000 })
  await issuer.close()
}

/**
 * Asks the devtool, as an agent, to run a shell command, which waits for an answer in the interface.
 * @returns The client and its pending call.
 */
async function askAsAgent (): Promise<{ client: McpClient, call: Promise<unknown> }> {
  const client = new mcp.Client({ name: 'claude-code', version: '1.0.0' })
  await client.connect(new mcp.StreamableHTTPClientTransport(new URL('http://127.0.0.1:17730/mcp')))
  const call = client.callTool({ name: 'run_shell', arguments: { command: 'node --version', cwd: 'apps/api' } }).catch(() => null)
  return { client, call }
}

/**
 * Finds the start button of a command row of the project page.
 * @param page - The project page.
 * @param row - Accessible name of the row.
 * @returns The start button.
 */
function startButtonOf (page: Page, row: RegExp): Locator {
  return page.getByRole('button', { name: row }).locator('xpath=..').getByTitle('Start')
}

/**
 * Selects an item of the Environment page.
 * @param page - The Environment page.
 * @param item - Path of the item.
 */
async function selectItem (page: Page, item: string): Promise<void> {
  await page.getByRole('group').filter({ hasText: item }).first().getByRole('checkbox').first().click()
}

test.describe.configure({ mode: 'serial' })

test('captures every page of the demo', async ({ page }) => {
  await fs.rm(staging, { recursive: true, force: true })
  await fs.mkdir(staging, { recursive: true })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await page.getByRole('button', { name: /^Server settings/ }).click()
  await expect(page.getByText('Sidebar', { exact: true })).toBeVisible()
  await expect(page.getByText(/\d+ config warning/)).toHaveCount(0)
  await page.waitForTimeout(25_000)
  await signIn(page)

  await page.goto('/environment')
  await refreshEnvironment(page)
  await pushItems(page, ['shop/db.gz', 'shop/db.dump', 'orders/db.archive.gz', 'uploads/s3.gz'])
  await page.reload()
  await refreshEnvironment(page)
  await assertEnvironmentHealthy(page)
  await pushItems(page, ['secrets/payments.yml', 'secrets/webhooks.yml'], 'environment-password')

  await page.goto('/')
  await assertCertificatesHealthy(page)
  await page.getByRole('heading', { name: 'Certificates' }).scrollIntoViewIfNeeded()
  await capture(page, 'certificates')

  await page.getByRole('button', { name: 'Start the section' }).click()
  await page.getByRole('button', { name: /^Server settings/ }).click()
  await expect(page.getByRole('region', { name: 'Running' }).getByRole('button', { name: /^Stop / }).first()).toBeVisible()
  await capture(page, 'server')
  await page.goto('/p/apps/d/api')
  await page.getByRole('button', { name: /^Greet sh -c/ }).click()
  await capture(page, 'project')

  await startButtonOf(page, /^Tests sh -c/).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await capture(page, 'command-dialog')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: /^Release notes sh -c/ }).click()
  await page.waitForURL(url => !url.pathname.endsWith('/d/api'))
  await page.waitForTimeout(1500)
  await capture(page, 'command-page')

  await page.goto('/p/apps/d/api')
  await startButtonOf(page, /^Who am I sh -c/).click()
  await expect(page.getByText(/Signed in as/).first()).toBeVisible({ timeout: 30_000 })
  await capture(page, 'terminal')

  await page.goto('/p/apps/d/api')
  await page.getByRole('heading', { name: 'Scripts' }).scrollIntoViewIfNeeded()
  await capture(page, 'scripts')

  await page.goto('/p/tools/d/handbook/files/docs')
  await page.getByText('README.md').first().click()
  await page.getByRole('button', { name: 'Preview' }).click()
  await capture(page, 'markdown')

  await page.goto('/p/tools/d/skills/files/skills')
  await page.getByText('greet-api').first().click()
  await capture(page, 'skills')

  await page.goto('/configs?path=api/config.local.yml')
  await page.waitForTimeout(1500)
  await capture(page, 'configs')

  await page.goto('/environment')
  await refreshEnvironment(page)
  await assertEnvironmentHealthy(page)
  await selectItem(page, 'samples/large.bin')
  await page.getByRole('button', { name: 'Pull', exact: true }).click()
  const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'))
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: /^Pull/ }).last().click()
  }
  await page.waitForTimeout(4000)
  await page.getByRole('heading', { name: 'Environment', level: 1 }).scrollIntoViewIfNeeded()
  await capture(page, 'environment')
  await assertRunSucceeded(page, 'Pull')
  await page.waitForTimeout(20_000)

  await page.reload()
  await refreshEnvironment(page)
  await assertEnvironmentHealthy(page)
  await selectItem(page, 'shop/db.gz')
  await page.getByRole('button', { name: /^Some tables/ }).click()
  await page.waitForTimeout(2000)
  await capture(page, 'environment-tables')

  await page.goto('/p/apps/i/pulls')
  const pullRequest = page.locator('main a[href*="/p/apps/i/pulls/"]').first()
  await expect(pullRequest).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(4000)
  await capture(page, 'pull-requests')
  await pullRequest.click()
  await expect(page.getByRole('button', { name: /^Review/ }).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(5000)
  await capture(page, 'pull-request')

  await page.getByRole('button', { name: /^Review/ }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await capture(page, 'agent-chooser')
  await page.keyboard.press('Escape')

  await page.goto('/agents?tab=connection')
  await capture(page, 'agents-connection')
  const agent = await askAsAgent()
  await page.goto('/agents?tab=waiting')
  await expect(page.getByText('node --version').first()).toBeVisible({ timeout: 30_000 })
  await capture(page, 'agents-request')
  await page.getByRole('button', { name: /session/i }).first().click()
  await agent.call
  await agent.client.close()
  await page.goto('/agents?tab=history')
  await capture(page, 'agents-history')
  await page.goto('/agents?tab=grants')
  await capture(page, 'agents-grants')
  await page.goto('/agents?tab=permissions')
  await page.getByRole('button', { name: 'Edit' }).first().click()
  await capture(page, 'agents-permissions')

  await page.goto('/p/shop/d/storefront')
  const sidebar = page.getByRole('complementary').first()
  await sidebar.getByRole('button', { name: /worktree/i }).click()
  await expect(page.getByRole('menuitem', { name: 'feature-login' })).toBeVisible()
  await capture(page, 'worktrees')
  await page.getByRole('menuitem', { name: 'feature-login' }).click()
  await page.waitForURL(url => url.pathname === '/p/shop@feature-login/d/storefront')
  await sidebar.locator('a[href="/p/shop@feature-login/d/storefront"]').getByRole('button', { name: 'Storefront', exact: true }).click()
  const details = page.getByRole('complementary').last()
  await details.getByRole('button', { name: 'Serve cart.localhost here' }).click()
  await expect(details.getByText('Served here')).toBeVisible({ timeout: 30_000 })
  await capture(page, 'worktree-project')

  await sidebar.getByRole('button', { name: /worktree/i }).click()
  await page.getByRole('menuitem', { name: 'Copy the local files' }).click()
  await expect(page.getByRole('dialog').getByText('storefront/.env')).toBeVisible({ timeout: 30_000 })
  await capture(page, 'worktree-files')
  await page.keyboard.press('Escape')

  await publishScreenshots()
  await fs.mkdir(path.dirname(report), { recursive: true })
  await fs.writeFile(report, `${JSON.stringify(overflows, null, 2)}\n`)
})

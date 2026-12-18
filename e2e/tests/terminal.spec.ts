import { expect, type Locator, type Page, test } from '@playwright/test'

/** The terminals of a command the page has heard of, the terminals removed, and whether the server sent its whole state. */
interface StreamWatch {
  slugs: string[]
  removed: string[]
  ready: () => boolean
}

/**
 * Records the terminals of a command announced to the page, the terminals removed, and the end of the state
 * sent on connection.
 * @param page - The page.
 * @param command - The slug of the command.
 * @returns The terminals announced, in order, those removed, and whether the state is complete.
 */
function watchStreams (page: Page, command: string): StreamWatch {
  const slugs: string[] = []
  const removed: string[] = []
  let ready = false
  page.on('websocket', socket => socket.on('framereceived', frame => {
    const payload = JSON.parse(String(frame.payload)) as { type: string, data: { slug?: string, command?: string } | null }
    ready ||= payload.type === 'ready'
    if (payload.type === 'streamUpdate' && payload.data?.command === command && payload.data.slug && !slugs.includes(payload.data.slug)) {
      slugs.push(payload.data.slug)
    }
    if (payload.type === 'streamRemove' && payload.data?.slug) {
      removed.push(payload.data.slug)
    }
  }))
  return { slugs, removed, ready: () => ready }
}

/**
 * Stops and closes, from its sidebar row, every terminal a command shown as a row holds, waiting for each
 * to be removed before the next one.
 * @param row - The sidebar row of the command.
 * @param streams - What the page heard of the terminals.
 */
async function closeRowTerminals (row: Locator, streams: StreamWatch): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    await row.hover()
    const stop = row.getByRole('button', { name: 'Stop' })
    const close = row.getByRole('button', { name: 'Close' })
    if (await stop.isVisible()) {
      await stop.click()
      await expect(close).toBeVisible()
    }
    if (!(await close.isVisible())) {
      return
    }
    const removed = streams.removed.length
    await close.click()
    await expect.poll(() => streams.removed.length).toBeGreaterThan(removed)
  }
}

/**
 * Runs the Hello command from its page, whatever terminals it already holds, and waits for the end of that run.
 * @param page - The page.
 */
async function runHello (page: Page): Promise<void> {
  const states: (number | null)[] = []
  let listening = false
  page.on('websocket', socket => socket.on('framereceived', frame => {
    const payload = JSON.parse(String(frame.payload)) as { type: string, data: { command?: string, stoppedDate?: number | null } | null }
    if (listening && payload.type === 'streamUpdate' && payload.data?.command === 'hello') {
      states.push(payload.data.stoppedDate ?? null)
    }
  }))
  await page.goto('/p/demo/d/app/c/hello')
  const run = page.getByRole('main').getByRole('button', { name: /^(Run|Start)$/ }).first()
  await expect(run).toBeVisible()
  listening = true
  await run.click()
  await expect.poll(() => states.includes(null) && states.slice(states.indexOf(null)).some(stopped => stopped !== null)).toBe(true)
  await expect(page.locator('.xterm-rows')).toContainText('hello-e2e')
}

test.describe('terminal', () => {
  test('runs the main command of a project and shows its output', async ({ page }) => {
    await page.goto('/p/demo/d/app')
    await page.getByRole('button', { name: 'sh -c echo hello-e2e', exact: true }).click()

    await expect(page.locator('.xterm-rows')).toContainText('hello-e2e')
  })

  test('opens the page of a command from its row, runs it there once, and keeps its terminal on reload', async ({ page }) => {
    const streams = watchStreams(page, 'watch')
    const sidebar = page.getByRole('complementary').first()
    const row = sidebar.getByRole('button', { name: 'Watch', exact: true }).locator('..')
    await page.goto('/p/demo/d/app')
    await expect.poll(streams.ready).toBe(true)
    await closeRowTerminals(row, streams)
    const known = streams.slugs.length

    await row.getByRole('button', { name: 'Watch', exact: true }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/c\/watch$/)
    await page.getByRole('main').getByRole('button', { name: 'Run' }).click()
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
    await expect.poll(() => streams.slugs.length - known).toBe(1)

    await page.goto('/p/demo/d/app')
    await row.getByRole('button', { name: 'Watch', exact: true }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/c\/watch$/)
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
    await expect(sidebar.locator('a[href*="/s/"]', { hasText: 'Watch' })).toHaveCount(0)
    expect(streams.slugs.length - known).toBe(1)

    await page.reload()
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
  })

  test('hides a value read even when the command writes it in two parts', async ({ page }) => {
    await page.goto('/p/demo/d/app')
    const row = page.getByRole('button', { name: /^Split value/ }).locator('..')
    await row.getByRole('button', { name: 'Start' }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/s\/[^/]+$/)

    const terminal = page.locator('.xterm-rows')
    await expect(terminal).toContainText('user ••••, adam')
    await expect(terminal).toContainText('bye a')
    await expect(terminal).not.toContainText('user ada')
  })

  test('shows a progress redrawn in place the same once the window is narrowed and the page reloaded', async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 900 })
    await page.goto('/p/demo/d/app')
    const row = page.getByRole('button', { name: /^Progress/ }).locator('..')
    await row.getByRole('button', { name: 'Start' }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/s\/[^/]+$/)
    const terminal = page.locator('.xterm-rows')
    await expect(terminal).toContainText('frame-3')

    await page.setViewportSize({ width: 1100, height: 900 })
    await expect.poll(async () => (await terminal.innerText()).match(/progress-alpha/g)?.length).toBe(1)
    await page.reload()
    await expect(terminal).toContainText('frame-3')
    expect((await terminal.innerText()).match(/progress-alpha/g)).toHaveLength(1)
    expect(await terminal.innerText()).not.toContain('frame-1')

    await page.getByRole('main').getByRole('button', { name: 'Stop' }).click()
  })

  test('opens the search of the terminal on the search shortcut instead of the one of the browser', async ({ page }) => {
    await runHello(page)

    for (const shortcut of ['Control+f', 'Meta+f']) {
      await page.getByRole('main').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press(shortcut)
      await expect(page.getByPlaceholder('Search...')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByPlaceholder('Search...')).toBeHidden()
      await expect(page.locator('.xterm-helper-textarea')).toBeFocused()
    }
  })

  test('matches the text searched in the terminal with the options chosen', async ({ page }) => {
    await runHello(page)
    await page.getByRole('main').getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('search')
    const input = search.getByPlaceholder('Search...')
    const count = search.getByRole('status')

    await input.fill('he')
    await page.waitForTimeout(500)
    await expect(count).toBeHidden()
    await input.fill('HELLO-E2E')
    await expect(count).toHaveText(/\d/)
    await search.getByRole('button', { name: 'Match case' }).click()
    await expect(search.getByRole('button', { name: 'Match case' })).toHaveAttribute('aria-pressed', 'true')
    await expect(count).toHaveText('No results')
    await search.getByRole('button', { name: 'Match case' }).click()

    await input.fill('hello-e2')
    await expect(count).toHaveText(/\d/)
    await search.getByRole('button', { name: 'Match whole word' }).click()
    await expect(count).toHaveText('No results')
    await search.getByRole('button', { name: 'Match whole word' }).click()

    await search.getByRole('button', { name: 'Use regular expression' }).click()
    await input.fill('hel+o-e\\d')
    await expect(count).toHaveText(/\d/)
    await input.fill('hello(')
    await expect(count).toHaveText('Invalid regex')
    await expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  test('closes a stopped terminal on Ctrl+D and leaves a running one to its command', async ({ page }) => {
    const hello = watchStreams(page, 'hello')
    await runHello(page)
    await expect(page.getByRole('main').getByRole('button', { name: 'Close', exact: true })).toBeVisible()
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused()
    await page.keyboard.press('Control+d')
    await expect.poll(() => hello.removed.length).toBeGreaterThan(0)

    const watch = watchStreams(page, 'watch')
    await page.goto('/p/demo/d/app/c/watch')
    await page.getByRole('main').getByRole('button', { name: /^(Run|Restart)$/ }).first().click()
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused()
    await page.keyboard.press('Control+d')
    await page.waitForTimeout(1000)
    expect(watch.removed).toEqual([])
    await page.getByRole('main').getByRole('button', { name: 'Stop', exact: true }).click()
  })

  test('keeps the search of a terminal once its page is left, its highlights drawn again once each', async ({ page }) => {
    await runHello(page)
    await page.getByRole('main').getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('search').getByPlaceholder('Search...').fill('hello-e2e')
    await expect(page.locator('.xterm-find-result-decoration').first()).toBeAttached()
    const highlights = await page.locator('.xterm-find-result-decoration').count()

    await page.getByRole('complementary').first().getByRole('button', { name: 'Watch', exact: true }).click()
    await expect(page).toHaveURL(/\/c\/watch$/)
    await expect(page.locator('.xterm-find-result-decoration')).toHaveCount(0)
    await page.goBack()
    await expect(page.locator('.xterm-rows')).toContainText('hello-e2e')
    await expect(page.getByRole('search').getByPlaceholder('Search...')).toHaveValue('hello-e2e')
    await expect(page.locator('.xterm-find-result-decoration')).toHaveCount(highlights)
  })

  test('keeps the page of a terminal on reload', async ({ page }) => {
    const streams = watchStreams(page, 'watch')
    const row = page.getByRole('complementary').first().getByRole('button', { name: 'Watch', exact: true }).locator('..')
    await page.goto('/p/demo/d/app')
    await expect.poll(streams.ready).toBe(true)
    if (streams.slugs.length === 0) {
      await row.hover()
      await row.getByRole('button', { name: 'Start' }).click()
      await expect.poll(() => streams.slugs.length).toBeGreaterThan(0)
    }
    const terminal = `/p/demo/d/app/s/${streams.slugs.at(-1)}`

    await page.goto(terminal)
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
    await page.reload()
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')
    await expect(page).toHaveURL(new RegExp(`${terminal}$`))
  })

  test('keeps a terminal cleared once the page is reloaded', async ({ page }) => {
    const streams = watchStreams(page, 'watch')
    const row = page.getByRole('complementary').first().getByRole('button', { name: 'Watch', exact: true }).locator('..')
    await page.goto('/p/demo/d/app')
    await expect.poll(streams.ready).toBe(true)
    if (streams.slugs.length === 0) {
      await row.hover()
      await row.getByRole('button', { name: 'Start' }).click()
      await expect.poll(() => streams.slugs.length).toBeGreaterThan(0)
    }
    const slug = streams.slugs.at(-1)
    await page.goto(`/p/demo/d/app/s/${slug}`)
    await expect(page.locator('.xterm-rows')).toContainText('watch-e2e')

    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page.locator('.xterm-rows')).not.toContainText('watch-e2e')
    const restored: string[] = []
    page.on('websocket', socket => socket.on('framereceived', frame => {
      const payload = JSON.parse(String(frame.payload)) as { type: string, data: { slug?: string, initial?: boolean, output?: { content: string }[] } | null }
      const data = payload.data
      if (payload.type === 'streamOutput' && data !== null && data.slug === slug && data.initial === true) {
        restored.push((data.output ?? []).map(line => line.content).join(''))
      }
    }))
    await page.reload()
    await expect.poll(() => restored.length).toBeGreaterThan(0)
    expect(restored[0]).not.toContain('watch-e2e')
    await expect(page.locator('.xterm-rows')).not.toContainText('watch-e2e')
  })
})

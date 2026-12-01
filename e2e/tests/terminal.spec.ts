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

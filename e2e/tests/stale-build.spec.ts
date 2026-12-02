import { expect, type Page, test } from '@playwright/test'

const DASHBOARD_CHUNK = /\/assets\/DashboardView-[^/]+\.js$/
const PROJECT_HOME_CHUNK = /\/assets\/ProjectHomeView-[^/]+\.js$/

/**
 * Counts the page loads of a tab from now on.
 * @param page The tab.
 * @returns A function giving the number of loads so far.
 */
function countLoads (page: Page): () => number {
  let loads = 0
  page.on('load', () => {
    loads += 1
  })
  return () => loads
}

/**
 * Waits for a while.
 * @param milliseconds The time to wait.
 * @returns A promise resolved once the time has passed.
 */
function delay (milliseconds: number): Promise<void> {
  return new Promise<void>(resolve => {
    setTimeout(resolve, milliseconds)
  })
}

test.describe('interface files of another version', () => {
  test('answers a missing file with a 404 and a page navigation with the index page', async ({ request }) => {
    const index = await (await request.get('/', { headers: { accept: 'text/html' } })).text()
    const script = /\/assets\/[^"]+\.js/.exec(index)?.[0]
    expect(script).toBeDefined()

    const existing = await request.get(script!)
    expect(existing.status()).toBe(200)
    expect(existing.headers().vary).toBeUndefined()
    const missing = await request.get('/assets/DashboardView-gone.js')
    expect(missing.status()).toBe(404)
    expect(missing.headers().vary).toBe('Accept')

    const page = await request.get('/p/demo/d/app.v2', { headers: { accept: 'text/html' } })
    expect(page.status()).toBe(200)
    expect(page.headers()['content-type']).toContain('text/html')
    expect(page.headers().vary).toBe('Accept')
    expect(await page.text()).toBe(index)
  })

  test('reloads at the destination of a navigation whose page fails to load', async ({ page }) => {
    await page.route(DASHBOARD_CHUNK, route => route.fulfill({ status: 404, body: 'Not found' }), { times: 1 })
    await page.goto('/environment')
    await expect(page.locator('a[href="/"]').first()).toBeVisible()
    const loads = countLoads(page)

    await page.locator('a[href="/"]').first().click()

    await expect.poll(loads).toBe(1)
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByText('Configuration status and validation warnings.')).toBeVisible()
  })

  test('reloads at the latest destination when an earlier navigation ends first', async ({ page }) => {
    await page.route(PROJECT_HOME_CHUNK, async route => {
      await delay(1000)
      await route.continue()
    })
    await page.route(DASHBOARD_CHUNK, async route => {
      await delay(2000)
      await route.fulfill({ status: 404, body: 'Not found' })
    }, { times: 1 })
    await page.goto('/environment')
    await expect(page.getByRole('link', { name: 'Demo' })).toBeVisible()
    const loads = countLoads(page)

    await page.getByRole('link', { name: 'Demo' }).click()
    await page.locator('a[href="/"]').first().click()

    await expect.poll(loads).toBe(1)
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByText('Configuration status and validation warnings.')).toBeVisible()
  })

  test('reloads the current page when a navigation back to it cancelled the one that fails', async ({ page }) => {
    await page.route(PROJECT_HOME_CHUNK, async route => {
      await delay(1000)
      await route.fulfill({ status: 404, body: 'Not found' })
    })
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Demo' })).toBeVisible()
    const loads = countLoads(page)

    await page.getByRole('link', { name: 'Demo' }).click()
    await page.locator('a[href="/"]').first().click()

    await expect.poll(loads).toBe(1)
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByText('Configuration status and validation warnings.')).toBeVisible()
  })

  test('reloads only once when the page keeps failing to load', async ({ page }) => {
    await page.route(DASHBOARD_CHUNK, route => route.fulfill({ status: 404, body: 'Not found' }))
    await page.goto('/environment')
    await expect(page.locator('a[href="/"]').first()).toBeVisible()
    const loads = countLoads(page)

    await page.locator('a[href="/"]').first().click()

    await expect.poll(loads).toBe(1)
    await delay(2000)
    expect(loads()).toBe(1)
    await expect(page).toHaveURL(/\/$/)
  })
})

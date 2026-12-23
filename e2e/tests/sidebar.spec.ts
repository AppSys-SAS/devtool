import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const configPath = path.join(process.env.E2E_FOLDER ?? '', 'devtool', 'config.yml')

test.describe('sidebar', () => {
  test('lists the sections and their projects, leaving out the invalid ones', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByRole('link', { name: 'Demo' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'App', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ghost' })).toHaveCount(0)
  })

  test('shows the integrations of the configuration it lists, all of them on the home page', async ({ page }) => {
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    const main = page.getByRole('main')

    await expect(sidebar.getByRole('button', { name: 'Status board', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('button', { name: 'Team wiki', exact: true })).toBeVisible()
    await expect(sidebar.getByText('Billing console')).toHaveCount(0)
    for (const name of ['Status board', 'Team wiki', 'Billing console']) {
      await expect(main.getByRole('link', { name, exact: true })).toBeVisible()
    }
  })

  for (const { label, width } of [{ label: 'a wide window', width: 1280 }, { label: 'a phone', width: 320 }]) {
    test(`puts the integration icons under the links, on rows wrapping inside the sidebar, in ${label}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/')
      if (width < 1024) {
        await page.getByRole('button', { name: 'Show the left sidebar' }).click()
      }
      const sidebar = page.getByRole('complementary').first()
      const names = ['Status board', 'Logs', 'Metrics', 'Traces', 'Alerts', 'Queues', 'Mail', 'Storage', 'Deploys', 'Builds', 'Backups', 'Tickets']
      await expect(sidebar.getByRole('button', { name: 'Tickets', exact: true })).toBeVisible()

      const bounds = (await sidebar.boundingBox())!
      const links = (await sidebar.getByRole('link', { name: 'Configs' }).boundingBox())!
      const icons = await Promise.all(names.map(async name => (await sidebar.getByRole('button', { name, exact: true }).boundingBox())!))
      for (const icon of icons) {
        expect(icon.x).toBeGreaterThanOrEqual(bounds.x)
        expect(icon.x + icon.width).toBeLessThanOrEqual(bounds.x + bounds.width)
        expect(icon.y).toBeGreaterThanOrEqual(links.y + links.height)
      }
      expect(new Set(icons.map(icon => Math.round(icon.y))).size).toBeGreaterThanOrEqual(2)

      const row = (await sidebar.getByRole('button', { name: 'Status board', exact: true }).locator('..').boundingBox())!
      const first = icons.filter(icon => Math.round(icon.y) === Math.round(icons[0].y))
      const centers = first.map(icon => icon.x + icon.width / 2)
      const steps = centers.slice(1).map((center, index) => center - centers[index])
      expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1)
      expect(Math.abs((centers[0] - row.x) - (row.x + row.width - centers[centers.length - 1]))).toBeLessThanOrEqual(1)

      const linksRow = sidebar.getByRole('link', { name: 'Environment' }).locator('..')
      await expect(linksRow.getByRole('link')).toHaveText(['Env', 'Configs', 'Git'])
      const inside = (await linksRow.boundingBox())!
      const shown = await Promise.all((await linksRow.getByRole('link').all()).map(async link => (await link.boundingBox())!))
      const before = shown[0].x - (inside.x + 4)
      const after = inside.x + inside.width - 4 - (shown[shown.length - 1].x + shown[shown.length - 1].width)
      expect(Math.abs(before - after)).toBeLessThanOrEqual(1)
      for (const [index, link] of shown.slice(1).entries()) {
        expect(Math.abs(link.x - (shown[index].x + shown[index].width) - 2 * before)).toBeLessThanOrEqual(1)
      }
    })
  }

  test('shows the integration icons alone when the links are hidden', async ({ page }) => {
    const original = await readFile(configPath, 'utf8')
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    try {
      await writeFile(configPath, original.replace('environment: true\n    configs: true\n    git: true\n', 'environment: false\n    configs: false\n    git: false\n'))
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()

      for (const name of ['Configs', 'Environment', 'Git']) {
        await expect(sidebar.getByRole('link', { name, exact: true })).toHaveCount(0)
      }
      await expect(sidebar.getByRole('button', { name: 'Status board', exact: true })).toBeVisible()
      await expect(sidebar.getByRole('button', { name: 'Tickets', exact: true })).toBeVisible()
    } finally {
      await writeFile(configPath, original)
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await expect(sidebar.getByRole('link', { name: 'Configs' })).toBeVisible()
    }
  })

  test('leaves the right sidebar out of the page of an integration set to go without it, and of this page only', async ({ page }) => {
    const original = await readFile(configPath, 'utf8')
    const right = page.locator('#right-sidebar')
    const toggle = page.getByRole('button', { name: /the right sidebar$/ })
    await page.goto('/')
    try {
      await writeFile(configPath, original.replace('    name: App\n', `    name: App
    integrations:
      board: { name: Board, url: "https://board.example.dev", rightSidebar: false }
      charts: { name: Charts, url: "https://charts.example.dev" }
`))
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await page.getByRole('link', { name: 'App', exact: true }).click()
      await right.getByRole('link', { name: /Board/ }).click()
      await expect(page).toHaveURL(/\/p\/demo\/d\/app\/i\/board$/)
      await expect(right).toHaveCount(0)
      await expect(toggle).toHaveCount(0)

      await page.goto('/p/demo/d/app/i/charts')
      await expect(right).toBeVisible()
      await expect(toggle).toBeVisible()
    } finally {
      await writeFile(configPath, original)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
      await expect(page.getByText(/projects\[demo\]\.directories\[ghost\]\.path: ENOENT/)).toBeVisible()
    }
  })

  test('keeps the row of a shortcut selected on the pages under it', async ({ page }) => {
    await page.goto('/p/demo/d/app/files/docs?path=README.md')
    const row = page.getByRole('complementary').first().getByRole('button', { name: 'Docs', exact: true }).locator('..')

    await expect(row).toHaveClass(/(^|\s)bg-accent(\s|$)/)
  })

  test('keeps the background of the selected shortcut row under the mouse', async ({ page }) => {
    await page.goto('/p/demo/d/app/files/docs?path=README.md')
    await page.addStyleTag({ content: '* { transition: none !important; }' })
    const row = page.getByRole('complementary').first().getByRole('button', { name: 'Docs', exact: true }).locator('..')
    await expect(row).toHaveClass(/(^|\s)bg-accent(\s|$)/)
    const selected = await row.evaluate(element => getComputedStyle(element).backgroundColor)

    await row.hover()

    expect(await row.evaluate(element => element.matches(':hover'))).toBe(true)
    await expect(row).toHaveCSS('background-color', selected)
  })

  test('opens a project with its main command', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'App', exact: true }).click()

    await expect(page).toHaveURL(/\/p\/demo\/d\/app$/)
    await expect(page.getByRole('button', { name: 'sh -c echo hello-e2e', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Hello sh -c echo hello-e2e' })).toBeVisible()
  })

  test('opens a project of another section from the page of a project, and leaves the page of one the configuration does not hold', async ({ page }) => {
    await page.goto('/p/demo/d/app')
    const sidebar = page.getByRole('complementary').first()
    const details = page.locator('#right-sidebar')
    await expect(details).toContainText('App')
    await sidebar.locator('a[href="/p/repo/d/client"]').click()
    await expect(details).toContainText('Client')
    await expect(page).toHaveURL(/\/p\/repo\/d\/client$/)
    await sidebar.locator('a[href="/p/demo/d/app"]').click()
    await expect(details).toContainText('App')
    await expect(page).toHaveURL(/\/p\/demo\/d\/app$/)

    await page.goto('/p/demo/d/gone')
    await expect(page).toHaveURL(/\/p\/demo$/)
    await page.goto('/p/gone/d/app')
    await expect(page).toHaveURL(/:\d+\/$/)
  })

  test('leaves the page of a terminal that is gone in a project the configuration does not hold', async ({ page }) => {
    await page.goto('/p/demo/d/app')
    await expect(page.locator('#right-sidebar')).toContainText('App')
    await page.evaluate(() => {
      history.pushState({}, '', '/p/demo/d/gone/s/gone')
      history.pushState({}, '', '/p/demo/d/app')
      history.back()
    })
    await expect(page).toHaveURL(/\/p\/demo$/)
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(/\/p\/demo$/)
  })
})

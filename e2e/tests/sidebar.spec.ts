import { expect, test } from '@playwright/test'

test.describe('sidebar', () => {
  test('lists the sections and their projects, leaving out the invalid ones', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByRole('link', { name: 'Demo' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'App', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ghost' })).toHaveCount(0)
  })

  test('shows the integrations of the configuration it lists, all of them on the server page', async ({ page }) => {
    await page.goto('/')
    const sidebar = page.getByRole('complementary').first()
    const main = page.getByRole('main')

    await expect(sidebar.getByRole('button', { name: 'Status board', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('button', { name: 'Team wiki', exact: true })).toBeVisible()
    await expect(sidebar.getByText('Billing console')).toHaveCount(0)
    for (const name of ['Status board', 'Team wiki', 'Billing console']) {
      await expect(main.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()
    }
  })

  for (const { label, width } of [{ label: 'a wide window', width: 1280 }, { label: 'a phone', width: 320 }]) {
    test(`puts the integration icons under the links, on rows wrapping inside the sidebar, in ${label}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/')
      const sidebar = page.getByRole('complementary').first()
      const toggle = page.getByRole('button', { name: 'Show the left sidebar' })
      if (await toggle.isVisible()) {
        await toggle.click()
      }
      const names = ['Status board', 'Logs', 'Metrics', 'Traces', 'Alerts', 'Queues', 'Mail', 'Storage', 'Deploys']
      await expect(sidebar.getByRole('button', { name: 'Deploys', exact: true })).toBeVisible()

      const bounds = (await sidebar.boundingBox())!
      const links = (await sidebar.getByRole('link', { name: 'Configs' }).boundingBox())!
      const icons = await Promise.all(names.map(async name => (await sidebar.getByRole('button', { name, exact: true }).boundingBox())!))
      for (const icon of icons) {
        expect(icon.x).toBeGreaterThanOrEqual(bounds.x)
        expect(icon.x + icon.width).toBeLessThanOrEqual(bounds.x + bounds.width)
        expect(icon.y).toBeGreaterThanOrEqual(links.y + links.height)
      }
    })
  }

  test('keeps the row of a shortcut selected on the pages under it', async ({ page }) => {
    await page.goto('/p/demo/d/app/files/docs?path=README.md')
    const row = page.getByRole('complementary').first().getByRole('button', { name: 'Docs', exact: true }).locator('..')

    await expect(row).toHaveClass(/(^|\s)bg-accent(\s|$)/)
  })

  test('opens a project with its main command', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'App', exact: true }).click()

    await expect(page).toHaveURL(/\/p\/demo\/d\/app$/)
    await expect(page.getByRole('button', { name: 'sh -c echo hello-e2e', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Hello sh -c echo hello-e2e' })).toBeVisible()
  })
})

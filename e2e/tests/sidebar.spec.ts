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

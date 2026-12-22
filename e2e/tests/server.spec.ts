import { expect, test } from '@playwright/test'

test.describe('server settings', () => {
  test('keeps the settings of the server folded under the warnings of the configuration, as left by a reload', async ({ page }) => {
    await page.goto('/')

    const settings = page.getByRole('button', { name: /^Server settings/ })
    const sidebar = page.getByRole('main').getByText('Sidebar', { exact: true })
    await expect(sidebar).toBeHidden()
    await settings.click()
    await expect(sidebar).toBeVisible()
    await page.reload()
    await expect(sidebar).toBeVisible()
    await expect(page.getByText(/projects\[demo\]\.directories\[ghost\]\.path: ENOENT/)).toBeVisible()
    await expect(page.getByRole('link', { name: '1 config warning' })).toBeVisible()
  })
})

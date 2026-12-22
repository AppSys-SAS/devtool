import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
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

  test('writes the order of the sidebar chosen in its window, kept through a reload, one cancelled left as it was', async ({ page }) => {
    const configPath = path.join(process.env.E2E_FOLDER ?? '', 'devtool', 'config.yml')
    const original = await readFile(configPath, 'utf8')
    await page.goto('/')
    const settings = page.getByRole('button', { name: /^Server settings/ })
    const order = page.getByRole('dialog', { name: 'Order of the sidebar' })
    const sections = order.getByRole('combobox', { name: 'Order of the sections' })
    const edit = page.getByRole('main').getByRole('button', { name: 'Edit', exact: true })
    const choose = async (): Promise<void> => {
      await edit.click()
      await expect(sections).toHaveText('As configured')
      await order.getByRole('button', { name: 'Shared' }).click()
      await sections.click()
      await page.getByRole('option', { name: 'By name' }).click()
      await expect(order.getByRole('button', { name: 'Save (1)' })).toBeVisible()
      await page.mouse.click(5, 5)
      await expect(sections).toHaveText('By name')
    }
    try {
      await settings.click()
      await choose()
      await order.getByRole('button', { name: 'Cancel' }).click()
      await expect(order).toBeHidden()
      expect(await readFile(configPath, 'utf8')).toBe(original)

      await choose()
      await page.reload()
      await order.getByRole('button', { name: 'Save (1)' }).click()
      await expect(order).toBeHidden()
      await edit.click()
      await expect(sections).toHaveText('By name')
      expect(await readFile(configPath, 'utf8')).toContain('sort: name')
    } finally {
      await page.keyboard.press('Escape')
      await writeFile(configPath, original)
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    }
  })
})

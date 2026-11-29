import { expect, test } from '@playwright/test'

const TRUNCATED = 'A text far too long to fit on the one line of this narrow box'
const CLAMPED = 'Another text far too long to fit on the two lines this narrow box gives it, by far'

test.describe('clipped titles', () => {
  test('shows the whole text of a clipped element as its tooltip on hover, and none for a text that fits', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(([truncated, clamped]) => {
      const box = document.createElement('div')
      box.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 1000; width: 120px; background: white'
      for (const [name, className, text] of [['truncated', 'block truncate', truncated], ['clamped', 'line-clamp-2', clamped], ['fitting', 'block truncate', 'Short']]) {
        const element = document.createElement('span')
        element.className = className
        element.dataset.test = name
        element.textContent = text
        box.append(element)
      }
      document.body.append(box)
    }, [TRUNCATED, CLAMPED])

    for (const name of ['truncated', 'clamped', 'fitting']) {
      await page.locator(`[data-test="${name}"]`).hover()
    }

    await expect(page.locator('[data-test="truncated"]')).toHaveAttribute('title', TRUNCATED)
    await expect(page.locator('[data-test="clamped"]')).toHaveAttribute('title', CLAMPED)
    expect(await page.locator('[data-test="fitting"]').evaluate(element => element.hasAttribute('title'))).toBe(false)
  })
})

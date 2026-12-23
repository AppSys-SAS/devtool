import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, type Page, test } from '@playwright/test'

const TRUNCATED = 'A text far too long to fit on the one line of this narrow box'
const CLAMPED = 'Another text far too long to fit on the two lines this narrow box gives it, by far'

/**
 * Adds elements to the page, in a narrow box over everything else.
 * @param page - The page.
 * @param html - The elements, as HTML.
 */
async function addBox (page: Page, html: string): Promise<void> {
  await page.evaluate(content => {
    const box = document.createElement('div')
    box.style.cssText = 'position: fixed; top: 80px; left: 80px; z-index: 1000; width: 120px; background: white'
    box.innerHTML = content
    document.body.append(box)
  }, html)
}

test.describe('hints', () => {
  test('shows the whole text of a cut element as its hint on hover, and none for a text that fits', async ({ page }) => {
    await page.goto('/')
    await addBox(page, `<span class="block truncate" data-test="truncated">${TRUNCATED}</span><span class="line-clamp-2" data-test="clamped">${CLAMPED}</span><span class="block truncate" data-test="fitting">Short</span><span data-test="away">away</span>`)
    const hint = page.getByRole('tooltip')

    await page.locator('[data-test="truncated"]').hover()
    await expect(hint).toHaveText(TRUNCATED)
    await page.locator('[data-test="clamped"]').hover()
    await expect(hint).toHaveText(CLAMPED)
    await page.locator('[data-test="fitting"]').hover()
    await expect(hint).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(hint).toHaveCount(0)
    await expect(page.locator('[data-test="truncated"]')).not.toHaveAttribute('title')
  })

  test('shows the title of an element as its hint, its name kept while it shows and its title given back once left', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<button type="button" title="Read the list again" data-test="titled"><svg width="12" height="12" aria-hidden="true"></svg></button><button type="button" title="Save the file" data-test="named">Save</button><span data-test="away">away</span>')
    const titled = page.locator('[data-test="titled"]')
    const hint = page.getByRole('tooltip')

    await titled.hover()
    await expect(hint).toHaveText('Read the list again')
    await expect(titled).toHaveAttribute('title', '')
    await expect(page.getByRole('button', { name: 'Read the list again' })).toHaveCount(1)
    await page.locator('[data-test="named"]').hover()
    await expect(hint).toHaveText('Save the file')
    await expect(titled).toHaveAttribute('title', 'Read the list again')
    await expect(titled).not.toHaveAttribute('aria-label')
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(1)

    await page.locator('[data-test="away"]').hover()
    await expect(hint).toHaveCount(0)
    await expect(page.locator('[data-test="named"]')).toHaveAttribute('title', 'Save the file')
    await expect(page.locator('[data-test="named"]')).not.toHaveAttribute('aria-label')
  })

  test('shows a hint on what its element shows, never on the empty space of its line, and centered on it', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<div style="width: 600px"><h2 title="The whole name" data-test="line"><span data-test="text">Name</span></h2><button type="button" title="Read again" style="padding: 10px" data-test="icon"><svg width="12" height="12" aria-hidden="true"></svg></button><div title="Half done" style="height: 20px" data-test="bar"></div></div>')
    const hint = page.getByRole('tooltip')
    const line = page.locator('[data-test="line"]')

    await line.hover({ position: { x: 400, y: 8 } })
    await page.waitForTimeout(500)
    await expect(hint).toHaveCount(0)
    await line.hover({ position: { x: 4, y: 8 } })
    await expect(hint).toHaveText('The whole name')
    const text = await page.locator('[data-test="text"]').boundingBox()
    const bubble = await hint.boundingBox()
    expect(bubble!.x + bubble!.width / 2).toBeCloseTo(text!.x + text!.width / 2, 0)
    await line.hover({ position: { x: 400, y: 8 } })
    await expect(hint).toHaveCount(0)
    await expect(line).toHaveAttribute('title', '')

    await page.locator('[data-test="icon"]').hover({ position: { x: 2, y: 2 } })
    await expect(hint).toHaveText('Read again')
    await expect(line).toHaveAttribute('title', 'The whole name')
    await page.locator('[data-test="bar"]').hover({ position: { x: 500, y: 10 } })
    await expect(hint).toHaveText('Half done')
  })

  test('leaves the browser no title to show on the empty space of an element inside another one whose hint shows', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<div title="The row" style="width: 600px" data-test="row"><h2 title="The name" data-test="name">Name</h2><p>The text of the row, long enough to reach the empty space</p></div><span data-test="away">away</span>')
    const row = page.locator('[data-test="row"]')
    const name = page.locator('[data-test="name"]')

    await name.hover({ position: { x: 300, y: 4 } })
    await expect(name).toHaveAttribute('title', '')
    await expect(row).toHaveAttribute('title', '')
    await name.hover({ position: { x: 4, y: 4 } })
    await expect(page.getByRole('tooltip')).toHaveText('The name')
    await page.locator('[data-test="away"]').hover()
    await expect(name).toHaveAttribute('title', 'The name')
    await expect(row).toHaveAttribute('title', 'The row')
  })

  test('keeps a hint hidden by a click until the pointer leaves its element', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<button type="button" title="Save the file" data-test="button">Save</button><p style="margin-top: 40px" data-test="away">away</p>')
    const button = page.locator('[data-test="button"]')
    const hint = page.getByRole('tooltip')

    await button.hover()
    await expect(hint).toHaveText('Save the file')
    await button.click()
    await button.hover({ position: { x: 6, y: 6 } })
    await page.waitForTimeout(500)
    await expect(hint).toHaveCount(0)
    await page.locator('[data-test="away"]').hover()
    await button.hover()
    await expect(hint).toHaveText('Save the file')
  })

  test('follows a title the page changes while its hint shows, and gives back none the page removed', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<button type="button" title="Stage the file" data-test="changing">+</button><span data-test="away">away</span>')
    const changing = page.locator('[data-test="changing"]')
    const hint = page.getByRole('tooltip')

    await changing.hover()
    await expect(hint).toHaveText('Stage the file')
    await changing.evaluate(element => element.setAttribute('title', 'Unstage the file'))
    await expect(hint).toHaveText('Unstage the file')
    await expect(changing).toHaveAttribute('title', '')
    await changing.evaluate(element => element.removeAttribute('title'))
    await expect(hint).toHaveCount(0)

    await page.locator('[data-test="away"]').hover()
    await expect(changing).not.toHaveAttribute('title')
    await expect(changing).not.toHaveAttribute('aria-label')
  })

  test('shows the bold words and the lines of a hint written in HTML, and nothing else of it', async ({ page }) => {
    await page.goto('/')
    await addBox(page, '<span title="Scoped label" data-hint-html="<strong>Scoped label</strong><br>It&amp;#39;s <a href=\'https://example.dev\'>open</a><img src=x onerror=\'document.title=1\'>" data-test="label">label</span>')

    await page.locator('[data-test="label"]').hover()
    expect(await page.getByRole('tooltip').locator('span').innerHTML()).toBe('<strong>Scoped label</strong><br>It\'s open')
  })

  test('shows the card of a person in place of the hint, over the window naming them, and closes it alone', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await page.getByRole('button', { name: 'Order and group the repositories' }).click()
    const dialog = page.getByRole('dialog', { name: 'Order' })
    await expect(dialog).toBeVisible()
    await dialog.evaluate(element => {
      const named = document.createElement('span')
      named.title = 'Ada Lovelace'
      named.dataset.test = 'person'
      named.dataset.forgeKey = 'main/gone'
      named.dataset.forgeUser = 'ada'
      named.dataset.forgeNote = 'Reviewer'
      named.textContent = 'Ada'
      element.prepend(named)
    })
    const person = page.locator('[data-test="person"]')
    const card = page.locator('[data-forge-card]')

    await person.hover()
    await expect(card).toHaveText(/Ada Lovelace\s*@ada\s*Reviewer/)
    await expect(card).toContainText('Reviewer')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await card.click()
    await expect(card).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(person).toHaveAttribute('title', 'Ada Lovelace')

    await person.hover()
    await expect(card).toBeVisible()
    await person.evaluate(element => element.remove())
    await expect(card).toHaveCount(0)
  })

  test('shows the card of what a link leads to in any repository of the forge, without an error when it cannot be read, until the pointer leaves both, and the hint of any other link', async ({ page }) => {
    await page.goto('/')
    await addBox(page, `<div data-forge-key="main/gone" data-forge-provider="gitlab" data-forge-url="https://gitlab.example.dev/acme/shop">
      <button type="button" title="The issue" data-forge-link="https://gitlab.example.dev/acme/shop/-/issues/7" data-test="item">Issue</button>
      <button type="button" title="Another repository" data-forge-link="https://gitlab.example.dev/acme/blog/-/merge_requests/8" data-test="near">Near</button>
      <button type="button" title="Another group" data-forge-link="https://gitlab.example.dev/tools/lib/core/-/commit/1a2b3c4d5e" data-test="far">Far</button>
      <button type="button" title="Another forge" data-forge-link="https://forge.example.dev/acme/blog/issues/7" data-test="other">Other</button>
    </div>`)
    const card = page.locator('[data-forge-card]')

    await page.locator('[data-test="near"]').hover()
    await expect(card).toHaveText(/^\s*blog!8\s*Another repository\s*$/)
    await page.locator('[data-test="far"]').hover()
    await expect(card).toHaveText(/^\s*tools\/lib\/core@1a2b3c4\s*Another group\s*$/)
    await page.locator('[data-test="item"]').hover()
    await expect(card).toHaveText(/^\s*#7\s*The issue\s*$/)
    await card.hover()
    await page.waitForTimeout(400)
    await expect(card).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(card).toHaveCount(0)
    await page.locator('[data-test="other"]').hover()
    await expect(page.getByRole('tooltip')).toHaveText('Another forge')
    await expect(card).toHaveCount(0)
  })

  test('shows no card a text asks for itself, the rest of the text left as written', async ({ page }) => {
    const file = path.join(process.env.E2E_FOLDER ?? '', 'workspace', 'demo', 'app', 'docs', 'marked.md')
    await writeFile(file, 'A <span title="A word" data-kept="yes" data-forge-key="main/gone" data-forge-user="ada" data-forge-note="Approved">marked</span> word and [a link](https://example.dev/page)\n\n<form><input name="getAttributeNames"></form>\n')
    try {
      await page.goto('/p/demo/d/app/files/docs?path=marked.md')
      await page.getByRole('button', { name: 'Preview', exact: true }).click()
      const word = page.locator('.markdown-preview [data-kept="yes"]')
      expect(await word.evaluate(element => element.getAttributeNames())).toEqual(['title', 'data-kept'])
      await word.hover()
      await expect(page.getByRole('tooltip')).toHaveText('A word')
      await page.waitForTimeout(300)
      await expect(page.locator('[data-forge-card]')).toHaveCount(0)
      await expect(page.locator('.markdown-preview a')).toHaveAttribute('href', 'https://example.dev/page')
    } finally {
      await rm(file, { force: true })
    }
  })

  test('lets a first Escape close the window a hint shows in', async ({ page }) => {
    await page.goto('/git/tools/checkouts')
    await page.getByRole('button', { name: 'Order and group the repositories' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.evaluate(element => {
      const titled = document.createElement('span')
      titled.title = 'A hint inside the window'
      titled.dataset.test = 'inside'
      titled.textContent = 'inside'
      element.prepend(titled)
    })

    await page.locator('[data-test="inside"]').hover({ position: { x: 4, y: 8 } })
    await expect(page.getByRole('tooltip')).toHaveText('A hint inside the window')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('tooltip')).toHaveCount(0)
  })
})

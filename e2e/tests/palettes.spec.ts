import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { BUILTIN_PALETTES } from '../../packages/shared/src/builtin-palettes.js'

const folder = process.env.E2E_FOLDER ?? ''
const configPath = path.join(folder, 'devtool', 'config.yml')

/**
 * Runs the Hello command from its page and waits for its output.
 * @param page - The page.
 * @returns The element painting the background of the terminal.
 */
async function openTerminal (page: Page): Promise<Locator> {
  await page.goto('/p/demo/d/app/c/hello')
  await page.getByRole('main').getByRole('button', { name: /^(Run|Start)$/ }).first().click()
  await expect(page.locator('.xterm-rows')).toContainText('hello-e2e')
  return page.locator('.xterm .xterm-scrollable-element')
}

/**
 * Finds a palette in the open menu of the sidebar, followed by the mode it imposes, if any.
 * @param page - The page.
 * @param name - The name of the palette.
 * @returns The item of the palette.
 */
function paletteItem (page: Page, name: string): Locator {
  return page.getByRole('menuitemradio', { name: new RegExp(`^${name}( Light| Dark)?$`) })
}

/**
 * Shows a palette from the menu of the sidebar.
 * @param page - The page.
 * @param name - The name of the palette.
 */
async function choosePalette (page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /^Palette:/ }).click()
  await paletteItem(page, name).click()
}

/**
 * Reads a CSS variable of the page.
 * @param page - The page.
 * @param name - The variable.
 * @returns Its value, empty when unset.
 */
async function variable (page: Page, name: string): Promise<string> {
  return page.evaluate(property => document.documentElement.style.getPropertyValue(property), name)
}

/**
 * Lists every color of the built-in palettes.
 * @returns The colors.
 */
function builtinColors (): string[] {
  const colors = new Set<string>()
  /**
   * Adds the colors found in a value of the palettes, its names, families and font styles left out.
   * @param value - The value.
   */
  const collect = (value: unknown): void => {
    if (typeof value === 'string' && !['fill', 'border', 'italic', 'bold', 'underline'].includes(value)) {
      colors.add(value)
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, item]) => {
        if (key !== 'name' && key !== 'family' && key !== 'styles') {
          collect(item)
        }
      })
    }
  }
  collect(BUILTIN_PALETTES)
  return [...colors]
}

test.describe('palettes', () => {
  test.use({ colorScheme: 'dark' })

  test.afterEach(async ({ page }) => {
    await page.goto('/p/demo/d/app/c/hello')
    const main = page.getByRole('main')
    const close = main.getByRole('button', { name: 'Close', exact: true }).and(main.getByTitle('Close', { exact: true }))
    await expect(close.or(main.getByRole('button', { name: /^(Run|Start)$/ })).first()).toBeVisible()
    if (await close.isVisible()) {
      await close.click()
      await expect(close).toBeHidden()
    }
  })

  test('applies the palette chosen in the menu to the page and to an open terminal at once, and keeps it on reload', async ({ page }) => {
    const terminal = await openTerminal(page)
    await expect(terminal).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    expect(await variable(page, '--background')).toBe('')
    expect(await variable(page, '--terminal-background')).toBe('')

    await choosePalette(page, 'Nord')
    await expect(terminal).toHaveCSS('background-color', 'rgb(46, 52, 64)')
    await expect(page.getByRole('main').locator('section').first()).toHaveCSS('background-color', 'rgb(46, 52, 64)')
    expect(await variable(page, '--background')).toBe('#2e3440')

    await page.reload()
    await expect(page.locator('.xterm-rows')).toContainText('hello-e2e')
    await expect(page.locator('.xterm .xterm-scrollable-element')).toHaveCSS('background-color', 'rgb(46, 52, 64)')
    await page.getByRole('button', { name: 'Palette: Nord' }).click()
    await expect(paletteItem(page, 'Nord')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')

    await choosePalette(page, 'Default')
    await expect(page.locator('.xterm .xterm-scrollable-element')).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    expect(await variable(page, '--background')).toBe('')
    expect(await variable(page, '--terminal-background')).toBe('')
  })

  test('gives the page the color its sidebar shows as theme color, following the palette', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('aside').first()).toBeVisible()
    const colors = async (): Promise<{ meta: string | null, sidebar: string }> => page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      for (const element of [document.body, document.querySelector('aside')!]) {
        context.fillStyle = getComputedStyle(element).backgroundColor
        context.fillRect(0, 0, 1, 1)
      }
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
      return {
        meta: document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content ?? null,
        sidebar: `#${[red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('')}`
      }
    })

    const shown = await colors()
    expect(shown.meta).toBe(shown.sidebar)
    await choosePalette(page, 'Nord')
    await expect.poll(async () => (await colors()).meta).not.toBe(shown.meta)
    const nord = await colors()
    expect(nord.meta).toBe(nord.sidebar)
    await choosePalette(page, 'Default')
    await expect.poll(async () => (await colors()).meta).toBe(shown.meta)
  })

  test('highlights the matches of a search again when the terminal turns light', async ({ page }) => {
    await openTerminal(page)
    await page.getByRole('main').getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('search')
    const count = search.getByRole('status')
    await search.getByPlaceholder('Search...').fill('hello-e2e')
    await expect(count).toHaveText(/^\d+\/\d+$/)
    const found = await count.textContent()
    /**
     * Lists the backgrounds of the text of the terminal, its highlights among them.
     * @returns The background colors.
     */
    const highlights = async (): Promise<string[]> => page.locator('.xterm .xterm-rows span').evaluateAll(elements => elements.map(element => getComputedStyle(element).backgroundColor))
    await expect.poll(highlights).toContain('rgb(92, 74, 0)')

    await choosePalette(page, 'Material Sky Blue')
    await expect.poll(highlights).toContain('rgb(255, 229, 143)')
    expect(await highlights()).not.toContain('rgb(92, 74, 0)')
    await expect(count).toHaveText(found ?? '')
  })

  test('imposes the mode of a palette with a single mode and disables the mode button meanwhile', async ({ page }) => {
    await page.goto('/')
    const html = page.locator('html')
    const mode = page.getByRole('button', { name: /^Mode: / })
    await expect(html).toHaveClass(/dark/)
    await expect(mode).toBeEnabled()

    await choosePalette(page, 'Material Sky Blue')
    await expect(html).not.toHaveClass(/dark/)
    const imposed = page.getByRole('button', { name: 'Material Sky Blue sets the light mode' })
    await expect(imposed).toBeDisabled()

    await choosePalette(page, 'Dracula')
    await expect(html).toHaveClass(/dark/)
    await expect(page.getByRole('button', { name: 'Dracula sets the dark mode' })).toBeDisabled()

    await choosePalette(page, 'Nord')
    await expect(mode).toBeEnabled()
    await mode.click()
    await expect(page.getByRole('button', { name: 'Mode: Light' })).toBeVisible()
    await expect(html).not.toHaveClass(/dark/)
  })

  test('takes on every built-in color in Chromium', async ({ page }) => {
    await page.goto('/')
    const rejected = await page.evaluate(colors => {
      const context = document.createElement('canvas').getContext('2d')
      return colors.filter(color => {
        if (!context || !CSS.supports('color', color)) {
          return true
        }
        context.fillStyle = context.createLinearGradient(0, 0, 1, 1)
        context.fillStyle = color
        return typeof context.fillStyle !== 'string'
      })
    }, builtinColors())
    expect(rejected).toEqual([])
  })

  test('gives the open editor the background and syntax colors of the palette chosen', async ({ page }) => {
    await page.goto('/p/demo/d/app/files/docs?path=README.md')
    const background = page.locator('.monaco-editor .monaco-editor-background')
    const heading = page.locator('.monaco-editor .view-line span span').filter({ hasText: '#' }).first()
    await expect(background).toHaveCSS('background-color', 'rgb(30, 30, 30)')
    const before = await heading.evaluate(element => getComputedStyle(element).color)

    await choosePalette(page, 'Dracula')
    await expect(background).toHaveCSS('background-color', 'rgb(40, 42, 54)')
    await expect(heading).toHaveCSS('color', 'rgb(149, 128, 255)')
    expect(before).not.toBe('rgb(149, 128, 255)')
  })

  test('gives the editor back the dark theme of Monaco when the default palette follows a dark palette', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('devtool-palette', 'dracula'))
    await page.goto('/p/demo/d/app/files/docs?path=README.md')
    const text = page.locator('.monaco-editor .view-line span span').filter({ hasText: 'Documentation' }).first()
    await expect(text).toHaveCSS('color', 'rgb(248, 248, 242)')

    await choosePalette(page, 'Default')
    await expect(page.locator('.monaco-editor .monaco-editor-background')).toHaveCSS('background-color', 'rgb(30, 30, 30)')
    await expect(text).toHaveCSS('color', 'rgb(212, 212, 212)')
  })

  test.describe('from the configuration', () => {
    let original: string

    test.beforeEach(async () => {
      original = await readFile(configPath, 'utf8')
    })

    test.afterEach(async ({ page }) => {
      await writeFile(configPath, original)
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    })

    /**
     * Adds settings to `adt` and reads the configuration again.
     * @param page - The page.
     * @param settings - The YAML lines, indented under `adt`.
     */
    async function configure (page: Page, settings: string): Promise<void> {
      await writeFile(configPath, original.replace('adt:\n', `adt:\n${settings}`))
      await page.goto('/')
      await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    }

    test('shows the palette of the configuration and offers only the built-in palettes it lists', async ({ page }) => {
      await configure(page, '  palette: dracula\n  builtinPalettes: [ nord, dracula ]\n')
      await expect(page.getByRole('button', { name: 'Palette: Dracula' })).toBeVisible()
      expect(await variable(page, '--background')).toBe('#393c4b')
      await page.getByRole('button', { name: 'Palette: Dracula' }).click()
      await expect(page.getByRole('menuitemradio')).toHaveText(['Default', 'Nord', 'Dracula Dark'])
    })

    test('keeps the terminals black when the configuration asks for it, whatever the palette', async ({ page }) => {
      await configure(page, '  terminals:\n    colors: black\n')
      const terminal = await openTerminal(page)
      await choosePalette(page, 'Nord')
      expect(await variable(page, '--background')).toBe('#2e3440')
      await expect(terminal).toHaveCSS('background-color', 'rgb(0, 0, 0)')
      expect(await variable(page, '--terminal-background')).toBe('#000000')
    })
  })
})

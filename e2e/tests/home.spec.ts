import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { closeTerminals } from '../terminals.js'

const configPath = path.join(process.env.E2E_FOLDER ?? '', 'devtool', 'config.yml')

test.describe('home page', () => {
  let original: string
  let started: number

  test.beforeEach(async () => {
    started = Date.now()
    original = await readFile(configPath, 'utf8')
  })

  test.afterEach(async ({ page }) => {
    await writeFile(configPath, original)
    await page.goto('/')
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    await expect(page.getByRole('region', { name: 'Links' })).toBeVisible()
    await closeTerminals(page, started)
  })

  test('shows the blocks of the configuration in their order, runs a command from one and stops it from another', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await writeFile(configPath, original.replace('adt:\n', `adt:
  home:
    tools: { type: links, name: Tools, size: half, links: [ integration:mail, command:app/watch ] }
    running: { type: running, size: half, only: [ project:app ] }
    attention: { type: attention }
`))
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    const tools = page.getByRole('region', { name: 'Tools' })
    const running = page.getByRole('region', { name: 'Running' })
    const attention = page.getByRole('region', { name: 'Needs attention' })
    await expect(tools.getByRole('link', { name: 'Mail' })).toHaveAttribute('href', '/i/mail')
    await expect(attention).toContainText('directories[ghost]')
    await expect(running).toBeHidden()

    await tools.getByRole('button', { name: 'Watch' }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/c\/watch$/)
    await expect(page.getByText('watch-e2e').first()).toBeVisible()
    await page.goto('/')
    await expect(running).toContainText('Demo')
    const [left, right, below] = await Promise.all([tools, running, attention].map(async block => (await block.boundingBox())!))
    expect([right.y, right.width, right.height]).toEqual([left.y, left.width, left.height])
    expect(right.x).toBeGreaterThan(left.x + left.width)
    expect(below.y).toBeGreaterThan(left.y + left.height)
    expect(below.width).toBeGreaterThan(left.width * 2)

    await running.getByRole('button', { name: 'Stop Watch' }).click()
    await expect(running).toBeHidden({ timeout: 15_000 })
  })
})

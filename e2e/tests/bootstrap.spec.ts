import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

const folder = process.env.E2E_FOLDER ?? ''
const configPath = path.join(folder, 'devtool', 'config.yml')
const demo = path.join(folder, 'workspace', 'demo')

/**
 * Makes the server read its configuration again.
 * @param page - A page of the devtool.
 */
async function reread (page: Page): Promise<void> {
  await page.evaluate(async () => new Promise<void>(resolve => {
    const socket = new WebSocket(`ws://${window.location.host}/ws/`)
    let ready = false
    socket.onmessage = event => {
      const { type } = JSON.parse(event.data as string) as { type: string }
      if (type === 'ready') {
        ready = true
        socket.send(JSON.stringify({ type: 'reconfigure', data: {} }))
      } else if (ready && type === 'config') {
        socket.close()
        resolve()
      }
    }
  }))
}

test.describe('bootstrap', () => {
  let original: string

  test.beforeEach(async ({ page }) => {
    original = await readFile(configPath, 'utf8')
    await page.goto('/')
  })

  test.afterEach(async ({ page }) => {
    await writeFile(configPath, original)
    await reread(page)
    await rm(path.join(demo, 'tools.ready'), { force: true })
  })

  /**
   * Adds entries checked at once to the configuration.
   * @param page - A page of the devtool.
   * @param entries - The entries, as YAML.
   */
  async function declare (page: Page, entries: string): Promise<void> {
    await writeFile(configPath, `${original}\nbootstrap:\n${entries}`)
    await reread(page)
  }

  const TOOLS = `
  tools:
    name: Install the tools
    path: demo
    action: [ sh, -c, 'printf "Channel? "; read channel; echo "$channel" > tools.ready; echo "installed-$channel"' ]
    check: [ sh, -c, 'test -f tools.ready || { echo "The tools are not installed"; exit 1; }' ]
    startup: true
    prompt: true
`
  const TOKEN = `
  token:
    action: command:app/hello
    check: [ sh, -c, 'echo "The token expired"; exit 1' ]
    startup: true
`

  test('proposes what the machine needs in every window, through a reload, until it is done or put off', async ({ page, context }) => {
    await declare(page, TOOLS + TOKEN)
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    await expect(setup.getByRole('listitem')).toHaveCount(2)
    await expect(setup.getByRole('listitem').nth(0)).toContainText('The tools are not installed')
    await expect(setup.getByRole('listitem').nth(1)).toContainText('Demo / App')
    await expect(page).toHaveTitle(/^\(2\)/)
    await page.reload()
    await expect(setup.getByRole('listitem')).toHaveCount(2)

    await setup.getByRole('button', { name: 'Run Install the tools' }).click()
    const command = page.getByRole('dialog', { name: 'Install the tools' })
    await expect(command).toContainText('Channel?')
    await expect(setup).toBeHidden()
    await page.reload()
    await command.getByRole('textbox').fill('stable')
    await command.getByRole('button', { name: 'Send' }).click()
    await expect(command).toContainText('installed-stable')
    await command.getByRole('button', { name: 'Close' }).click()
    await expect(command).toBeHidden()
    await expect(setup.getByRole('listitem')).toHaveCount(1)

    const other = await context.newPage()
    await other.goto('/')
    const otherSetup = other.getByRole('dialog', { name: 'Setup to finish' })
    await otherSetup.getByRole('button', { name: 'Later' }).click()
    await expect(otherSetup).toBeHidden()
    await expect(setup).toBeHidden()
    await page.reload()
    await expect(page.getByRole('link', { name: 'App', exact: true })).toBeVisible()
    await expect(setup).toBeHidden()
  })

  test('keeps what was put off at hand: the wrench of the sidebar opens the window again, the Server page tells where each entry stands', async ({ page }) => {
    await declare(page, `${TOOLS}  ready:
    name: Ready
    action: [ 'true' ]
    check: [ 'true' ]
    startup: true
`)
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    const wrench = page.getByRole('button', { name: 'Setup: 1 to finish' })
    await setup.getByRole('button', { name: 'Later' }).click()
    await expect(setup).toBeHidden()
    await expect(page).toHaveTitle(/^[^(]/)
    await page.reload()
    await wrench.click()
    await expect(setup.getByRole('listitem')).toHaveCount(1)
    await page.reload()
    await expect(setup).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(setup).toBeHidden()

    const main = page.getByRole('main')
    await expect(main).toContainText('The tools are not installed · checked')
    await expect(main).toContainText('Nothing to do · checked')
    await writeFile(path.join(demo, 'tools.ready'), 'stable\n')
    await main.getByRole('button', { name: 'Check again' }).click()
    await expect(main).not.toContainText('The tools are not installed')
    await expect(wrench).toBeHidden()

    await rm(path.join(demo, 'tools.ready'))
    await main.getByRole('button', { name: 'Check again' }).click()
    await expect(wrench).toBeVisible()
    await expect(setup).toBeHidden()
    await main.getByRole('button', { name: 'Run Install the tools' }).click()
    await expect(page.getByRole('dialog', { name: 'Install the tools' })).toContainText('Channel?')
    await page.getByRole('dialog', { name: 'Install the tools' }).getByRole('textbox').fill('beta')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByRole('dialog', { name: 'Install the tools' }).getByRole('button', { name: 'Close' }).click()
    await expect(wrench).toBeHidden()
  })

  test('opens the window again while an action it started still runs', async ({ page }) => {
    await declare(page, `${TOKEN}  slow:
    name: Slow setup
    action: [ sh, -c, 'echo working; sleep 5' ]
    check: [ sh, -c, 'echo "Not ready"; exit 1' ]
    startup: true
`)
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    await setup.getByRole('button', { name: 'Run Slow setup' }).click()
    await expect(page).toHaveURL(/\/s\//)
    await expect(setup).toBeHidden()
    await page.getByRole('button', { name: 'Setup: 1 to finish' }).click()
    await expect(setup.getByRole('listitem')).toHaveCount(1)
    await expect(setup).toContainText('The token expired')
    await expect(setup).toContainText('Not ready', { timeout: 10_000 })
    await setup.getByRole('button', { name: 'Later' }).click()
    await expect(setup).toBeHidden()
  })

  test('runs an action in its terminal and proposes it again when it did not fix its check', async ({ page }) => {
    await declare(page, TOKEN)
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    await setup.getByRole('button', { name: 'Run Hello' }).click()
    await expect(page).toHaveURL(/\/p\/demo\/d\/app\/[sc]\//)
    await expect(setup).toContainText('The token expired')
    await page.mouse.click(5, 5)
    await expect(setup).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(setup).toBeHidden()
  })

  test('puts two actions asking at once in the background one after the other, none coming back', async ({ page }) => {
    await declare(page, `
  first:
    name: First setup
    action: [ sh, -c, 'echo one; sleep 6' ]
    check: [ sh, -c, 'sleep 1; exit 1' ]
    startup: true
    confirm: false
    prompt: true
  second:
    name: Second setup
    action: [ sh, -c, 'echo two; sleep 6' ]
    check: [ sh, -c, 'exit 1' ]
    startup: true
    confirm: false
    prompt: true
`)
    const first = page.getByRole('dialog', { name: 'First setup' })
    const second = page.getByRole('dialog', { name: 'Second setup' })
    await expect(second).toContainText('two')
    await expect(page.locator('main')).toContainText(/First setup\s*Running/)
    await second.getByRole('button', { name: 'Run in background' }).click()
    await expect(first).toContainText('one')
    await first.getByRole('button', { name: 'Run in background' }).click()
    await expect(first).toBeHidden()
    await expect(second).toBeHidden()
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    await expect(setup.getByRole('listitem')).toHaveCount(2, { timeout: 15_000 })
    await setup.getByRole('button', { name: 'Later' }).click()
    await expect(setup).toBeHidden()
  })

  test('closes the dialog of an action whose terminal is gone once connected again', async ({ page }) => {
    const sockets: WebSocketRoute[] = []
    await page.routeWebSocket('**/ws/', socket => {
      const server = socket.connectToServer()
      sockets.push(socket)
      if (sockets.length > 1) {
        server.onMessage(message => {
          const payload = JSON.parse(String(message)) as { type: string }
          if (payload.type !== 'streamUpdate') {
            socket.send(JSON.stringify(payload.type === 'bootstrap' ? { ...payload, data: [] } : payload))
          }
        })
      }
    })
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'App', exact: true })).toBeVisible()
    await writeFile(configPath, `${original}\nbootstrap:\n${TOOLS}    confirm: false\n`)
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    const command = page.getByRole('dialog', { name: 'Install the tools' })
    await expect(command).toContainText('Channel?')
    await sockets[0].close()
    await expect.poll(() => sockets.length).toBe(2)
    await expect(page.getByRole('main')).toBeVisible()
    await expect(command).toBeHidden()
  })

  test('keeps an action put in the background there through a reload, the window back once it ends', async ({ page }) => {
    await declare(page, `
  slow:
    name: Slow setup
    action: [ sh, -c, 'echo working; sleep 5' ]
    check: [ sh, -c, 'echo "Not ready"; exit 1' ]
    startup: true
    confirm: false
    prompt: true
`)
    const command = page.getByRole('dialog', { name: 'Slow setup' })
    await expect(command).toContainText('working')
    await command.getByRole('button', { name: 'Run in background' }).click()
    await expect(command).toBeHidden()
    await page.reload()
    await expect(page.getByRole('link', { name: 'App', exact: true })).toBeVisible()
    await expect(command).toBeHidden()
    const setup = page.getByRole('dialog', { name: 'Setup to finish' })
    await expect(setup).toContainText('Not ready', { timeout: 10_000 })
    await setup.getByRole('button', { name: 'Later' }).click()
    await expect(setup).toBeHidden()
  })
})

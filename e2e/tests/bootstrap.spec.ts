import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { callAsNewAgent, denyRequests } from '../mcp.js'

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

/**
 * Stops and closes the terminals opened since a date, asking again until none is left.
 * @param page - A page of the devtool.
 * @param since - The date.
 */
async function closeTerminals (page: Page, since: number): Promise<void> {
  await page.evaluate(async since => new Promise<void>(resolve => {
    const socket = new WebSocket(`ws://${window.location.host}/ws/`)
    const actions = new Map<string, string>()
    const close = (): void => {
      if (!actions.size) {
        socket.close()
        resolve()
        return
      }
      for (const [streamSlug, action] of actions) {
        socket.send(JSON.stringify({ type: 'updateCommandStream', data: { streamSlug, action } }))
      }
      setTimeout(close, 100)
    }
    socket.onmessage = event => {
      const { type, data } = JSON.parse(event.data as string) as { type: string, data: { slug: string, creationDate: number, stoppedDate: number | null } }
      if (type === 'streamUpdate' && data.creationDate >= since) {
        actions.set(data.slug, data.stoppedDate === null ? 'stop' : 'close')
      } else if (type === 'streamRemove') {
        actions.delete(data.slug)
      } else if (type === 'ready') {
        close()
      }
    }
  }), since)
}

test.describe('bootstrap', () => {
  let original: string
  let started: number

  test.beforeEach(async ({ page }) => {
    started = Date.now()
    original = await readFile(configPath, 'utf8')
    await page.goto('/')
  })

  test.afterEach(async ({ page, context }) => {
    await writeFile(configPath, original)
    await reread(page)
    for (const file of ['tools.ready', 'tools.broken']) {
      await rm(path.join(demo, file), { force: true })
    }
    const cleaning = await context.newPage()
    await cleaning.goto('/')
    await denyRequests(cleaning)
    await closeTerminals(cleaning, started)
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
    check: [ sh, -c, 'test -f tools.broken && { echo "The network is down"; exit 127; }; test -f tools.ready || { echo "The tools are not installed"; exit 1; }' ]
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
    await expect(setup).toBeFocused()
    await page.keyboard.press('Enter')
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
    await writeFile(path.join(demo, 'tools.broken'), '')
    await main.getByRole('button', { name: 'Check again' }).click()
    await expect(main).toContainText('The tools are not installed (could not be checked: The network is down) · checked')
    await rm(path.join(demo, 'tools.broken'))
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

  test('shows the questions of an action started on its own once the form being filled in is closed', async ({ page }) => {
    const withForm = original.replace('      ask:', '      pick: { name: Pick, args: [ echo, { name: flavor, choices: [ sweet, salty ] } ] }\n      ask:')
    await writeFile(configPath, withForm)
    await reread(page)
    await page.goto('/p/demo/d/app')
    await page.getByRole('button', { name: /^Pick/ }).locator('..').getByRole('button', { name: 'Start' }).click()
    const form = page.getByRole('dialog', { name: 'Pick' })
    await expect(form).toBeVisible()

    await writeFile(configPath, `${withForm}\nbootstrap:\n${TOOLS.replace('printf', 'seq 60; printf')}    confirm: false\n`)
    await reread(page)
    await expect(page.getByText('Install the tools').first()).toBeAttached()
    const command = page.getByRole('dialog', { name: 'Install the tools' })
    await expect(command).toBeHidden()
    await expect(form).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(command).toContainText('Channel?')
    await expect(command).toBeFocused()
    await expect.poll(async () => command.locator('pre').evaluate(output => output.scrollTop > 0 && output.scrollHeight - output.scrollTop - output.clientHeight < 2)).toBe(true)
  })

  test('shows the request of an agent over everything, even on the page listing it, then the secret, then the rest', async ({ page }) => {
    const sockets: WebSocketRoute[] = []
    await page.routeWebSocket('**/ws/', socket => {
      socket.connectToServer()
      sockets.push(socket)
    })
    const withInput = original.replace('      ask:', '      pick: { name: Pick, args: [ echo, picked, { name: flavor, display: dropdown, choices: [ sweet, salty, sour ] } ] }\n      ask:')
    await writeFile(configPath, withInput)
    await reread(page)
    await page.goto('/agents?tab=waiting')
    const main = page.getByRole('main')
    await expect(main).toContainText('Nothing waiting.')
    const answer = callAsNewAgent('bootstrap-agent', 'run_command', { command: 'demo/app/pick', inputs: { flavor: 'sweet' }, wait: { exit: true } })
    await main.getByRole('button', { name: 'This session' }).click()
    await expect(main).toContainText('Run Pick')
    await main.getByRole('combobox').click()
    await page.getByRole('option', { name: 'salty' }).click()
    const request = page.getByRole('dialog', { name: 'Run Pick' })
    await expect(request).toBeHidden()

    sockets.at(-1)?.send(JSON.stringify({ type: 'secretRequest', data: { id: 'bootstrap-secret', label: 'bootstrap-files' } }))
    await expect(request.getByRole('combobox')).toContainText('salty')
    await writeFile(configPath, `${withInput}\nbootstrap:\n${TOOLS}`)
    await reread(page)
    await expect(page).toHaveTitle(/^\(3\)/)
    await expect(page.getByText('Setup to finish')).toHaveCount(0)
    await request.getByRole('combobox').click()
    await page.getByRole('option', { name: 'sour' }).click()
    await request.getByRole('button', { name: 'Allow once' }).click()
    expect(await answer).toContain('picked sour')

    const secret = page.getByRole('dialog', { name: 'Secret needed' })
    await expect(secret).toBeVisible()
    await expect(page.getByText('Setup to finish')).toHaveCount(0)
    await secret.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('dialog', { name: 'Setup to finish' })).toBeVisible()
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

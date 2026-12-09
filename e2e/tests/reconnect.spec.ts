import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

/** The connections the page opened, and whether new ones are refused. */
interface Connections {
  sockets: WebSocketRoute[]
  refused: boolean
}

/**
 * Routes the connections of the page to the server, closing at once those opened while refused.
 * @param page - The page.
 * @returns The connections, driven by the test.
 */
async function routeConnections (page: Page): Promise<Connections> {
  const connections: Connections = { sockets: [], refused: false }
  await page.routeWebSocket('**/ws/', socket => {
    connections.sockets.push(socket)
    if (connections.refused) {
      void socket.close()
      return
    }
    socket.connectToServer()
  })
  return connections
}

/**
 * Stops the timers of the page until the test runs them.
 * @param page - The page.
 */
async function pauseTimers (page: Page): Promise<void> {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
}

test.describe('connection to the server', () => {
  test('connects again by itself once lost, at once when asked or when the network comes back', async ({ page }) => {
    const connections = await routeConnections(page)
    await page.clock.install()
    await page.goto('/')
    const dashboard = page.getByText('Configuration status and validation warnings.')
    await expect(dashboard).toBeVisible()
    await pauseTimers(page)

    connections.refused = true
    await connections.sockets.at(-1)?.close()
    await expect(page.getByText('The connection has been lost. Reconnecting automatically...')).toBeVisible()
    const reconnect = page.getByRole('button', { name: 'Try To Reconnect' })
    await expect(reconnect).toBeEnabled()

    await page.clock.runFor(1000)
    await expect.poll(() => connections.sockets.length).toBe(2)
    await expect(reconnect).toBeEnabled()

    await reconnect.click()
    await expect.poll(() => connections.sockets.length).toBe(3)
    await expect(reconnect).toBeEnabled()

    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => connections.sockets.length).toBe(4)
    await expect(reconnect).toBeEnabled()

    connections.refused = false
    await page.clock.runFor(8000)
    await expect(dashboard).toBeVisible()
    expect(connections.sockets).toHaveLength(5)
  })

  test('reloads the page when the server answering runs another version', async ({ page }) => {
    let otherVersion = false
    const sockets: WebSocketRoute[] = []
    await page.routeWebSocket('**/ws/', socket => {
      sockets.push(socket)
      const server = socket.connectToServer()
      if (!otherVersion) {
        return
      }
      otherVersion = false
      server.onMessage(message => {
        const payload = JSON.parse(String(message)) as { type: string, data: { version?: string } }
        if (payload.type === 'config') {
          payload.data.version = `${payload.data.version}-other`
        }
        socket.send(JSON.stringify(payload))
      })
    })
    await page.goto('/')
    const dashboard = page.getByText('Configuration status and validation warnings.')
    await expect(dashboard).toBeVisible()
    await page.evaluate(() => Object.assign(window, { beforeReload: true }))

    otherVersion = true
    const reloaded = page.waitForEvent('load')
    await sockets.at(-1)?.close()
    await reloaded
    await expect(dashboard).toBeVisible()
    expect(await page.evaluate(() => 'beforeReload' in window)).toBe(false)
    expect(sockets).toHaveLength(3)
  })
})

import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { callAsNewAgent, denyRequests } from '../mcp.js'

/** The badges a page published, oldest first. */
interface BadgeRecord {
  appBadges: (number | undefined)[]
}

/**
 * Replaces the Badging API of every page the browser opens by a record of the badges published, 0 for a cleared
 * badge.
 * @param page - The page.
 */
async function recordBadges (page: Page): Promise<void> {
  await page.addInitScript(() => {
    const appBadges: BadgeRecord['appBadges'] = []
    Object.assign(window, { appBadges })
    Navigator.prototype.setAppBadge = async contents => {
      appBadges.push(contents)
    }
    Navigator.prototype.clearAppBadge = async () => {
      appBadges.push(0)
    }
  })
}

/**
 * Gives the badge the page published last.
 * @param page - The page.
 * @returns The badge, undefined when the page published none.
 */
function lastBadge (page: Page): Promise<number | undefined> {
  return page.evaluate(() => (window as unknown as BadgeRecord).appBadges.at(-1))
}

test.describe('application badge', () => {
  test.afterEach(async ({ context }) => {
    const cleaning = await context.newPage()
    await cleaning.goto('/')
    await denyRequests(cleaning)
  })

  test('counts the requests of agents and the secrets waiting while connected, and clears once they are answered', async ({ page }) => {
    const sockets: WebSocketRoute[] = []
    await page.routeWebSocket('**/ws/', socket => {
      socket.connectToServer()
      sockets.push(socket)
    })
    await recordBadges(page)
    await page.clock.install()
    await page.goto('/')
    await expect.poll(() => lastBadge(page)).toBe(0)

    const answer = callAsNewAgent('e2e-badge-agent')
    const request = page.getByRole('dialog', { name: /^New client: e2e-badge-agent/ })
    await expect(request).toBeVisible()
    await expect.poll(() => lastBadge(page)).toBe(1)
    await expect(page).toHaveTitle(/^\(1\) /)

    const secretRequest = JSON.stringify({ type: 'secretRequest', data: { id: 'e2e-badge-secret', label: 'e2e-badge-files' } })
    sockets.at(-1)?.send(secretRequest)
    await expect.poll(() => lastBadge(page)).toBe(2)
    await expect(page).toHaveTitle(/^\(2\) /)
    await expect(page.getByText('Secret needed')).toHaveCount(0)

    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
    await sockets.at(-1)?.close({ reason: 'Closed by the test' })
    const reconnect = page.getByRole('button', { name: 'Try To Reconnect' })
    await expect(reconnect).toBeVisible()
    await expect.poll(() => lastBadge(page)).toBe(0)
    await expect(page).not.toHaveTitle(/^\(\d+\) /)
    await reconnect.click()
    await page.clock.resume()
    await expect(request).toBeVisible()
    await expect.poll(() => lastBadge(page)).toBe(1)

    sockets.at(-1)?.send(secretRequest)
    await expect.poll(() => lastBadge(page)).toBe(2)
    await request.getByRole('button', { name: 'Deny' }).click()
    const secret = page.getByRole('dialog', { name: 'Secret needed' })
    await expect(secret).toContainText('e2e-badge-files')
    await expect.poll(() => lastBadge(page)).toBe(1)
    await secret.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => lastBadge(page)).toBe(0)
    await expect(page).not.toHaveTitle(/^\(\d+\) /)
    expect(await answer).toContain('did not accept the client e2e-badge-agent')
  })
})

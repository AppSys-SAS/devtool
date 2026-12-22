import type { Page } from '@playwright/test'

/**
 * Stops and closes the terminals opened since a date, asking again until none is left.
 * @param page - A page of the devtool.
 * @param since - The date.
 */
export async function closeTerminals (page: Page, since: number): Promise<void> {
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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { ClientConfigPayload } from '@appsys-sas/devtool-shared'

vi.mock('@/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router')
  return {
    default: createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'dashboard', component: { render: () => null } }]
    })
  }
})

/**
 * Builds the configuration a server sends.
 * @param version - The version of the devtool.
 * @returns The configuration, without projects.
 */
function config (version: string): Partial<ClientConfigPayload> {
  return {
    version,
    name: 'devtool',
    displayName: 'Devtool',
    warnings: [],
    loadBalancers: [],
    integrations: [],
    projects: {},
    agents: [],
    terminals: { history: 1024, scrollback: 100, colors: 'palette' },
    editor: { colors: 'palette' }
  }
}

/** A connection opened by the store, driven by the test. */
class FakeSocket {
  static readonly OPEN = 1

  static opened: FakeSocket[] = []

  readyState = FakeSocket.OPEN

  closed = false

  onmessage: ((event: { data: string }) => void) | null = null

  onclose: ((event: { reason: string }) => void) | null = null

  onerror: (() => void) | null = null

  /**
   * Records the connection among those opened.
   * @param url - The address it connects to.
   */
  constructor (readonly url: string) {
    FakeSocket.opened.push(this)
  }

  /**
   * Accepts a message, the server not being simulated.
   */
  send (): void {}

  /**
   * Marks the connection as closed by the store.
   */
  close (): void {
    this.closed = true
  }

  /**
   * Delivers a message of the server.
   * @param type - The type of the message.
   * @param data - Its payload.
   */
  receive (type: string, data: unknown = null): void {
    this.onmessage?.({ data: JSON.stringify({ type, data }) })
  }

  /**
   * Delivers the whole state of a server of a version.
   * @param version - The version of the devtool.
   */
  accept (version = '1.0.0'): void {
    this.receive('config', config(version))
    this.receive('ready')
  }

  /**
   * Closes the connection from the server side.
   * @param reason - The reason given by the server, empty for none.
   */
  drop (reason = ''): void {
    this.onclose?.({ reason })
  }

  /**
   * Fails the connection as a browser does: an error, then the close.
   */
  fail (): void {
    this.onerror?.()
    this.onclose?.({ reason: '' })
  }
}

interface PageDocument extends EventTarget {
  visibilityState: DocumentVisibilityState
}

interface Page {
  window: EventTarget & { document: PageDocument, location: { protocol: string, host: string, reload: ReturnType<typeof vi.fn> } }
  document: PageDocument
}

const visibility: { visibilityState: DocumentVisibilityState } = { visibilityState: 'visible' }
const pageDocument: PageDocument = Object.assign(new EventTarget(), visibility, { createElement: () => ({}), querySelector: () => null })
const page: Page = {
  window: Object.assign(new EventTarget(), { document: pageDocument, location: { protocol: 'http:', host: 'localhost:6730', reload: vi.fn() } }),
  document: pageDocument
}
let wsStore: typeof import('@/stores/ws').default

/**
 * Gives the connection the store opened last.
 * @returns The connection.
 */
function lastSocket (): FakeSocket {
  const socket = FakeSocket.opened.at(-1)
  if (!socket) {
    throw new Error('No connection opened')
  }
  return socket
}

beforeEach(async () => {
  vi.useFakeTimers()
  FakeSocket.opened = []
  page.document.visibilityState = 'visible'
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('document', page.document)
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.resetModules()
  wsStore = (await import('@/stores/ws')).default
  await nextTick()
})

afterEach(() => {
  wsStore.disconnect()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ws store', () => {
  it('connects again by itself once the connection is lost, waiting longer after each failed attempt up to a ceiling', () => {
    wsStore.connect()
    lastSocket().accept()
    expect(wsStore.connected.value).toBe(true)

    lastSocket().drop()
    expect(wsStore.connected.value).toBe(false)
    expect(wsStore.reconnecting.value).toBe(true)
    expect(wsStore.error.value).toBe('The connection has been lost.')

    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      const opened = FakeSocket.opened.length
      vi.advanceTimersByTime(delay - 1)
      expect(FakeSocket.opened).toHaveLength(opened)
      vi.advanceTimersByTime(1)
      expect(FakeSocket.opened).toHaveLength(opened + 1)
      expect(wsStore.loading.value).toBe(true)
      lastSocket().fail()
    }

    vi.advanceTimersByTime(30000)
    lastSocket().accept()
    expect(wsStore.connected.value).toBe(true)
    expect(wsStore.reconnecting.value).toBe(false)
    expect(wsStore.error.value).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    expect(page.window.location.reload).not.toHaveBeenCalled()
  })

  it('starts again from the first wait once the whole state of the server is received', () => {
    wsStore.connect()
    lastSocket().accept()
    lastSocket().drop()
    vi.advanceTimersByTime(1000)
    lastSocket().fail()
    vi.advanceTimersByTime(2000)
    lastSocket().receive('config', config('1.0.0'))
    lastSocket().drop()
    vi.advanceTimersByTime(4000)
    lastSocket().accept()

    const opened = FakeSocket.opened.length
    lastSocket().drop()
    vi.advanceTimersByTime(1000)
    expect(FakeSocket.opened).toHaveLength(opened + 1)
  })

  it('keeps showing why the connection was lost while connecting again, unless the server gives a reason', () => {
    wsStore.connect()
    lastSocket().accept()
    lastSocket().drop()
    vi.advanceTimersByTime(1000)
    expect(wsStore.error.value).toBe('The connection has been lost.')
    lastSocket().fail()
    expect(wsStore.error.value).toBe('The connection has been lost.')

    vi.advanceTimersByTime(2000)
    lastSocket().drop('The devtool could not send its state, see its logs.')
    expect(wsStore.error.value).toBe('The devtool could not send its state, see its logs.')
  })

  it('tries at once when the network comes back or the page is shown again, never opening two connections', () => {
    wsStore.connect()
    lastSocket().accept()
    lastSocket().drop()

    page.window.dispatchEvent(new Event('online'))
    expect(FakeSocket.opened).toHaveLength(2)
    page.window.dispatchEvent(new Event('online'))
    page.document.dispatchEvent(new Event('visibilitychange'))
    wsStore.connect()
    vi.advanceTimersByTime(60000)
    expect(FakeSocket.opened).toHaveLength(2)

    lastSocket().fail()
    page.document.visibilityState = 'hidden'
    page.document.dispatchEvent(new Event('visibilitychange'))
    expect(FakeSocket.opened).toHaveLength(2)
    page.document.visibilityState = 'visible'
    page.document.dispatchEvent(new Event('visibilitychange'))
    expect(FakeSocket.opened).toHaveLength(3)
    expect(vi.getTimerCount()).toBe(0)

    lastSocket().accept()
    page.window.dispatchEvent(new Event('online'))
    expect(FakeSocket.opened).toHaveLength(3)
  })

  it('tries at once when asked, the waits going on from where they were', () => {
    wsStore.connect()
    lastSocket().accept()
    lastSocket().drop()
    vi.advanceTimersByTime(1000)
    lastSocket().fail()

    wsStore.connect()
    expect(FakeSocket.opened).toHaveLength(3)
    expect(vi.getTimerCount()).toBe(0)
    lastSocket().fail()
    vi.advanceTimersByTime(3999)
    expect(FakeSocket.opened).toHaveLength(3)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.opened).toHaveLength(4)
  })

  it('shows the loss and connects again only once a page being left is still there', () => {
    wsStore.connect()
    lastSocket().accept()
    page.window.dispatchEvent(new Event('beforeunload'))
    lastSocket().drop()
    expect(wsStore.connected.value).toBe(true)

    vi.advanceTimersByTime(2999)
    expect(wsStore.connected.value).toBe(true)
    vi.advanceTimersByTime(1)
    expect(wsStore.connected.value).toBe(false)
    expect(FakeSocket.opened).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(FakeSocket.opened).toHaveLength(2)
  })

  it('reloads the page, connecting no more, when the server answering runs another version', () => {
    wsStore.connect()
    lastSocket().accept('1.0.0')
    lastSocket().receive('config', config('1.0.0'))
    expect(page.window.location.reload).not.toHaveBeenCalled()

    lastSocket().drop()
    vi.advanceTimersByTime(1000)
    const socket = lastSocket()
    socket.accept('1.1.0')
    expect(page.window.location.reload).toHaveBeenCalledOnce()
    expect(socket.closed).toBe(true)
    expect(wsStore.connected.value).toBe(false)

    socket.drop()
    vi.advanceTimersByTime(60000)
    expect(FakeSocket.opened).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})

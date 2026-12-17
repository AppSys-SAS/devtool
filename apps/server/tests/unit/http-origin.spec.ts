import type { RuntimeConfig } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { DevtoolHttp } from '../../src/http.js'
import type { ServerContextLike } from '../../src/types.js'

let http: DevtoolHttp
let context: ServerContextLike & { onNewConnection: ReturnType<typeof vi.fn> }
let served: RuntimeConfig

/**
 * Opens a WebSocket connection to the server as a client sending an origin, or none.
 * @param origin - The origin the client sends, none when null.
 * @param path - The path of the connection.
 * @returns `open` once connected, else the HTTP status the server answered with.
 */
async function connect (origin: string | null, path = '/ws/'): Promise<'open' | number> {
  const socket = new WebSocket(`ws://127.0.0.1:${http.port()}${path}`, origin === null ? {} : { origin })
  return new Promise(resolve => {
    socket.on('open', () => {
      socket.close()
      resolve('open')
    })
    socket.on('unexpected-response', (_request, response) => {
      resolve(response.statusCode ?? 0)
      socket.terminate()
    })
    socket.on('error', () => undefined)
  })
}

beforeEach(async () => {
  const config = {
    adt: { ports: { server: 0, loadBalancer: 6731, public: null }, host: 'devtool.example.dev', uiPath: 'http://127.0.0.1:6741' },
    loadBalancers: { '.example.dev': {} }
  } as unknown as RuntimeConfig
  served = config
  context = {
    config,
    servedConfig: () => served,
    identity: () => null,
    onNewConnection: vi.fn(async () => undefined),
    onConnectionMessage: async () => undefined,
    onConnectionClose: () => undefined,
    onMcpRequest: async () => undefined,
    onGitMediaRequest: async () => undefined
  }
  http = DevtoolHttp.create(context)
  await http.listen()
})

afterEach(async () => {
  for (const ws of http.openConnections()) {
    ws.terminate()
  }
  await new Promise(resolve => {
    http.server.close(resolve)
  })
})

describe('WebSocket connections of the interface', () => {
  it('opens for the pages of the devtool only: its server, its interface server and its host through the load balancer', async () => {
    const port = http.port() ?? 0
    for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`, 'http://127.0.0.1:6741', 'http://localhost:6741', 'https://devtool.example.dev:6731', 'https://devtool.example.dev']) {
      expect(await connect(origin), origin).toBe('open')
    }
    expect(context.onNewConnection).toHaveBeenCalledTimes(7)
  })

  it('refuses any other site, a client sending no origin and a page of another port of this machine, before the devtool sees it', async () => {
    for (const origin of ['https://attacker.example', 'null', 'http://127.0.0.1:3000', 'http://localhost:6731', 'http://devtool.example.dev:6731', 'https://devtool.example.dev.attacker.example', null]) {
      expect(await connect(origin), String(origin)).toBe(403)
    }
    expect(context.onNewConnection).not.toHaveBeenCalled()
  })

  it('follows the host of the configuration as it changes, and answers another path as before', async () => {
    expect(await connect('https://other.example.dev')).toBe(403)
    context.config.adt.host = 'other.example.dev'
    expect(await connect('https://other.example.dev')).toBe('open')
    expect(await connect('https://devtool.example.dev')).toBe(403)
    expect(await connect(`http://127.0.0.1:${http.port()}`, '/other/')).toBe(400)
  })

  it('keeps opening for the host the load balancer still serves when a new configuration could not be applied to it', async () => {
    served = structuredClone(context.config)
    context.config = { ...context.config, adt: { ...context.config.adt, host: 'next.example.dev' } }
    expect(await connect('https://devtool.example.dev')).toBe('open')
    expect(await connect('https://next.example.dev')).toBe('open')
    expect(await connect('https://other.example.dev')).toBe(403)
  })
})

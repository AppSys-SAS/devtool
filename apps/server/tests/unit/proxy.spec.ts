import fs from 'node:fs/promises'
import http from 'node:http'
import net, { type AddressInfo, type Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { logger } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolConfigure } from '../../src/configure.js'
import { DevtoolProxy } from '../../src/proxy.js'

const servers: http.Server[] = []
let folder: string

/** A load balancer in front of a target, and how to apply its configuration again. */
interface RunningProxy {
  port: number
  configure: DevtoolConfigure
  /** Reads the configuration again and gives it to the load balancer. */
  reload: () => Promise<void>
}

/**
 * Starts an HTTP server on a free port of this machine.
 * @param server - The server.
 * @returns Its port.
 */
async function listen (server: http.Server): Promise<number> {
  servers.push(server)
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  return (server.address() as AddressInfo).port
}

/**
 * Starts a target answering every request and WebSocket upgrade with the headers it received.
 * @returns Its port.
 */
async function startTarget (): Promise<number> {
  const target = http.createServer((request, response) => {
    response.end(JSON.stringify(request.headers))
  })
  target.on('upgrade', (request: http.IncomingMessage, socket) => {
    const body = JSON.stringify(request.headers)
    socket.end(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n${body}`)
  })
  return listen(target)
}

/**
 * Starts the load balancer in front of a target, its service `api` of the project `app` in the temporary
 * folder adding headers and cookies read from the configuration.
 * @param service - The raw service, its target set to the port of the target.
 * @returns The load balancer.
 */
async function startProxy (service: Record<string, unknown>): Promise<RunningProxy> {
  const proxy = new DevtoolProxy()
  let configure = new DevtoolConfigure({})
  const reload = async (): Promise<void> => {
    configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: service } } } } } })
    await configure.reconfigure()
    proxy.reload(configure.runtimeConfig, configure.serviceHeaderSources(async () => '', () => undefined))
  }
  await reload()
  expect(configure.warnings).toEqual([])
  const front = http.createServer((request, response) => {
    proxy.proxyRequest(request, response)
  })
  front.on('upgrade', (request: http.IncomingMessage, socket: Socket, head: Buffer) => {
    proxy.proxyUpgrade(request, socket, head)
  })
  return {
    port: await listen(front),
    get configure () {
      return configure
    },
    reload
  }
}

/**
 * Sends a request through the load balancer.
 * @param port - The port of the load balancer.
 * @param headers - The headers of the request.
 * @returns The headers the target received.
 */
async function received (port: number, headers: http.OutgoingHttpHeaders = {}): Promise<http.IncomingHttpHeaders> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'api.example.dev', ...headers } }, response => {
      let body = ''
      response.on('data', (chunk: Buffer) => (body += chunk.toString()))
      response.on('end', () => resolve(JSON.parse(body) as http.IncomingHttpHeaders))
    }).on('error', reject)
  })
}

/**
 * Asks the load balancer for a WebSocket upgrade.
 * @param port - The port of the load balancer.
 * @param headers - The headers of the request.
 * @returns The headers the target received.
 */
async function receivedOnUpgrade (port: number, headers: http.OutgoingHttpHeaders): Promise<http.IncomingHttpHeaders> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: '/socket', headers: { host: 'api.example.dev', connection: 'Upgrade', upgrade: 'websocket', ...headers } })
    request.on('upgrade', (_response, socket, head: Buffer) => {
      let body = head.toString()
      socket.on('data', (chunk: Buffer) => (body += chunk.toString()))
      socket.on('end', () => resolve(JSON.parse(body) as http.IncomingHttpHeaders))
    })
    request.on('error', reject)
    request.end()
  })
}

/**
 * Reads how many times the command of a header ran, each run writing a line to `runs.txt`.
 * @returns The number of runs.
 */
async function runs (): Promise<number> {
  return (await fs.readFile(path.join(folder, 'runs.txt'), 'utf-8').catch(() => '')).split('\n').filter(Boolean).length
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-proxy-'))
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(servers.splice(0).map(async server => new Promise(resolve => {
    server.close(resolve)
  })))
  await fs.rm(folder, { recursive: true, force: true })
})

describe('headers and cookies of a service', () => {
  it('adds its headers over those of the request and merges its cookies, keeping those of the browser', async () => {
    const target = await startTarget()
    const { port } = await startProxy({
      host: 'api.example.dev',
      target,
      headers: { 'X-API-Key': '{{ $(printf secret-key) }}', 'X-Forwarded-Proto': 'https' },
      cookies: { session: '{{ $(printf from-config) }}', theme: 'dark' }
    })

    const headers = await received(port, { 'x-api-key': 'from-browser', 'cookie': 'session=from-browser; lang=fr' })
    expect(headers).toMatchObject({ 'x-api-key': 'secret-key', 'x-forwarded-proto': 'https', 'cookie': 'session=from-config; lang=fr; theme=dark' })
  })

  it('sends its cookies alone when the request has none', async () => {
    const target = await startTarget()
    const { port } = await startProxy({ host: 'api.example.dev', target, cookies: { theme: 'dark' } })

    expect((await received(port)).cookie).toBe('theme=dark')
  })

  it('adds its headers and cookies to a WebSocket upgrade', async () => {
    const target = await startTarget()
    const { port } = await startProxy({ host: 'api.example.dev', target, headers: { 'X-API-Key': '{{ $(printf upgrade-key) }}' }, cookies: { session: 'abc' } })

    const headers = await receivedOnUpgrade(port, { cookie: 'lang=fr' })
    expect(headers).toMatchObject({ 'x-api-key': 'upgrade-key', 'cookie': 'lang=fr; session=abc', 'upgrade': 'websocket' })
  })

  it('leaves the requests of a service declaring none untouched', async () => {
    const target = await startTarget()
    const { port } = await startProxy({ host: 'api.example.dev', target })

    expect(await received(port, { 'cookie': 'lang=fr', 'x-api-key': 'from-browser' })).toMatchObject({ 'cookie': 'lang=fr', 'x-api-key': 'from-browser' })
  })

  it('reads nothing when the configuration is applied, the first request waiting for the values it reads', async () => {
    const target = await startTarget()
    const started = Date.now()
    const { port } = await startProxy({ host: 'api.example.dev', target, headers: { 'X-Slow': '{{ $(echo run >> runs.txt; sleep 1; printf slow) }}' } })
    expect(Date.now() - started).toBeLessThan(500)
    expect(await runs()).toBe(0)

    const sent = Date.now()
    expect((await received(port))['x-slow']).toBe('slow')
    expect(Date.now() - sent).toBeGreaterThanOrEqual(900)
    expect(await runs()).toBe(1)
  })

  it('reads the values once for concurrent and later requests, and again once the configuration is applied again', async () => {
    const target = await startTarget()
    const proxy = await startProxy({ host: 'api.example.dev', target, headers: { 'X-Key': '{{ $(echo run >> runs.txt; sleep 1; printf key) }}' } })

    const first = await Promise.all([received(proxy.port), received(proxy.port), receivedOnUpgrade(proxy.port, {})])
    expect(first.map(headers => headers['x-key'])).toEqual(['key', 'key', 'key'])
    expect((await received(proxy.port))['x-key']).toBe('key')
    expect(await runs()).toBe(1)

    await proxy.reload()
    expect(await runs()).toBe(1)
    expect((await received(proxy.port))['x-key']).toBe('key')
    expect(await runs()).toBe(2)
  })

  it('sends a request without a value it cannot read, warning once, and reads it again 30 s later', async () => {
    const target = await startTarget()
    const proxy = await startProxy({ host: 'api.example.dev', target, headers: { 'X-Token': '{{ $(echo run >> runs.txt; cat token.txt) }}', 'X-Team': 'web' } })
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)

    expect(await received(proxy.port)).toMatchObject({ 'x-team': 'web' })
    await fs.writeFile(path.join(folder, 'token.txt'), 'token-value')
    expect(await received(proxy.port)).not.toHaveProperty('x-token')
    expect(proxy.configure.warnings).toEqual(['projects[main].directories[app].services[api].headers.X-Token: cannot be read, the header is left out.'])
    expect(await runs()).toBe(1)

    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
    expect(await received(proxy.port)).toMatchObject({ 'x-token': 'token-value', 'x-team': 'web' })
    expect(await received(proxy.port)).toMatchObject({ 'x-token': 'token-value' })
    expect(await runs()).toBe(2)
  })

  it('answers 503 when what a service adds cannot be given', async () => {
    const target = await startTarget()
    const proxy = new DevtoolProxy()
    const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'api.example.dev', target } } } } } } })
    await configure.reconfigure()
    proxy.reload(configure.runtimeConfig, { 'main:app:api': { read: async () => Promise.reject(new Error('unreadable')), forget: () => undefined } })
    const front = http.createServer((request, response) => {
      proxy.proxyRequest(request, response)
    })
    const port = await listen(front)

    const status = await new Promise<number | undefined>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'api.example.dev' } }, response => {
        response.resume()
        resolve(response.statusCode)
      }).on('error', reject)
    })
    expect(status).toBe(503)
  })

  it('closes a WebSocket upgrade whose client sends more than 64 KiB while the values are read', async () => {
    let upgrades = 0
    const target = http.createServer()
    target.on('upgrade', (_request, socket: Socket) => {
      upgrades += 1
      socket.destroy()
    })
    const { port } = await startProxy({ host: 'api.example.dev', target: await listen(target), headers: { 'X-Slow': '{{ $(sleep 1; printf slow) }}' } })

    const client = net.connect({ host: '127.0.0.1', port })
    await new Promise<void>(resolve => {
      client.once('connect', () => resolve())
    })
    const started = Date.now()
    client.write('GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    client.write(Buffer.alloc(100 * 1024))
    client.on('error', () => undefined)
    await new Promise<void>(resolve => {
      client.on('close', () => resolve())
      client.resume()
    })
    expect(Date.now() - started).toBeLessThan(900)
    await new Promise(resolve => {
      setTimeout(resolve, 1200)
    })

    expect(upgrades).toBe(0)
  })

  it('drops a WebSocket upgrade whose client ended its connection while the values were read', async () => {
    let upgrades = 0
    const target = http.createServer()
    target.on('upgrade', (_request, socket: Socket) => {
      upgrades += 1
      socket.destroy()
    })
    const { port } = await startProxy({ host: 'api.example.dev', target: await listen(target), headers: { 'X-Slow': '{{ $(echo run >> runs.txt; sleep 1; printf slow) }}' } })

    const client = net.connect({ host: '127.0.0.1', port, allowHalfOpen: true })
    await new Promise<void>(resolve => {
      client.once('connect', () => resolve())
    })
    client.end('GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    await new Promise<void>(resolve => {
      client.on('close', () => resolve())
      client.resume()
    })
    await new Promise(resolve => {
      setTimeout(resolve, 200)
    })

    expect(await runs()).toBe(1)
    expect(upgrades).toBe(0)
  })
})

import dns from 'node:dns/promises'
import fs from 'node:fs/promises'
import http from 'node:http'
import net, { type AddressInfo, type Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { logger, type RuntimeConfig } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolConfigure } from '../../src/configure.js'
import { DevtoolProxy } from '../../src/proxy.js'
import { freePorts } from './network.js'

const servers: http.Server[] = []
const proxies = new Set<DevtoolProxy>()

/**
 * Start a configured native proxy on an ephemeral port.
 * @param proxy The router under test.
 * @returns The selected port.
 */
function listenProxy (proxy: DevtoolProxy): number {
  proxies.add(proxy)
  if (!proxy.listening) {
    proxy.listen(0)
  }
  return proxy.address()!.port
}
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
  return {
    port: listenProxy(proxy),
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
  vi.useRealTimers()
  vi.restoreAllMocks()
  await Promise.all(Array.from(proxies, proxy => proxy.close()))
  proxies.clear()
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

  it('never sends its headers and cookies unencrypted to another machine, on a request or an upgrade', async () => {
    const target = await startTarget()
    const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'api.example.dev', target, headers: { 'X-API-Key': 'secret-key' }, cookies: { session: 'secret' } } } } } } } })
    await configure.reconfigure()
    const config = configure.runtimeConfig
    config.projects.main.directories.app.loadBalancer.api.targets = [`http://192.0.2.10:${target}/`]
    const proxy = new DevtoolProxy()
    const routes = proxy as unknown as { nativeRoutes: (...args: unknown[]) => Record<string, { targets: { name: string, exposed: boolean }[] }[]> }
    const build = routes.nativeRoutes.bind(proxy)
    const redirect = vi.spyOn(routes, 'nativeRoutes').mockImplementation((...args) => {
      const table = build(...args)
      const upstream = table['api.example.dev'][0].targets[0]
      expect(upstream).toMatchObject({ name: '192.0.2.10', exposed: true })
      upstream.name = '127.0.0.1'
      return table
    })
    proxy.reload(config, configure.serviceHeaderSources(async () => '', () => undefined))
    const port = listenProxy(proxy)

    expect(await received(port, { cookie: 'lang=fr' })).toMatchObject({ cookie: 'lang=fr' })
    expect(await receivedOnUpgrade(port, { cookie: 'lang=fr' })).toMatchObject({ cookie: 'lang=fr', upgrade: 'websocket' })
    expect(redirect).toHaveBeenCalledOnce()
    const sent = JSON.stringify(await Promise.all([received(port), receivedOnUpgrade(port, {})]))
    expect(sent).not.toMatch(/secret|x-api-key/)
  })

  it('reaches a target on the IPv6 loopback address with its headers and cookies', async () => {
    const target = http.createServer((request, response) => {
      response.end(JSON.stringify(request.headers))
    })
    servers.push(target)
    await new Promise<void>(resolve => {
      target.listen(0, '::1', resolve)
    })
    const { port } = await startProxy({ host: 'api.example.dev', target: `http://[::1]:${(target.address() as AddressInfo).port}`, headers: { 'X-API-Key': 'local-key' }, cookies: { session: 'abc' } })

    expect(await received(port)).toMatchObject({ 'x-api-key': 'local-key', 'cookie': 'session=abc' })
  })

  it('leaves the requests of a service declaring none untouched', async () => {
    const target = await startTarget()
    const { port } = await startProxy({ host: 'api.example.dev', target })

    expect(await received(port, { 'cookie': 'lang=fr', 'x-api-key': 'from-browser' })).toMatchObject({ 'cookie': 'lang=fr', 'x-api-key': 'from-browser' })
  })

  it('keeps the browser from storing a response to a request carrying what the service adds, and only that one', async () => {
    const target = await listen(http.createServer((_request, response) => {
      response.setHeader('cache-control', 'private, max-age=600')
      response.end('ok')
    }))
    /**
     * Gives the caching policy of the answer of the load balancer.
     * @param port - The port of the load balancer.
     * @returns Its `cache-control` header.
     */
    const cacheControlOf = async (port: number): Promise<string | undefined> => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'api.example.dev' } }, response => {
        response.resume()
        resolve(response.headers['cache-control'])
      }).on('error', reject)
    })

    expect(await cacheControlOf((await startProxy({ host: 'api.example.dev', target, headers: { 'X-API-Key': 'secret-key' } })).port)).toBe('no-store')
    expect(await cacheControlOf((await startProxy({ host: 'api.example.dev', target, cookies: { session: 'abc' } })).port)).toBe('no-store')
    expect(await cacheControlOf((await startProxy({ host: 'api.example.dev', target })).port)).toBe('private, max-age=600')
  })

  it('starts resolving values on reload before any request arrives', async () => {
    const target = await startTarget()
    const { port } = await startProxy({ host: 'api.example.dev', target, headers: { 'X-Slow': '{{ $(echo run >> runs.txt; sleep 1; printf slow) }}' } })
    await vi.waitFor(async () => expect(await runs()).toBe(1))
    expect((await received(port))['x-slow']).toBe('slow')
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
    await vi.waitFor(async () => expect(await runs()).toBe(2))
    expect((await received(proxy.port))['x-key']).toBe('key')
    expect(await runs()).toBe(2)
  })

  it('sends a request without a value it cannot read, warning once, and reads it again 30 s later', async () => {
    const target = await startTarget()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const proxy = await startProxy({ host: 'api.example.dev', target, headers: { 'X-Token': '{{ $(echo run >> runs.txt; cat token.txt) }}', 'X-Team': 'web' } })
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)

    expect(await received(proxy.port)).toMatchObject({ 'x-team': 'web' })
    await fs.writeFile(path.join(folder, 'token.txt'), 'token-value')
    expect(await received(proxy.port)).not.toHaveProperty('x-token')
    expect(proxy.configure.warnings).toEqual(['projects[main].directories[app].services[api].headers.X-Token: cannot be read, the header is left out.'])
    expect(await runs()).toBe(1)

    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
    await vi.advanceTimersByTimeAsync(30_000)
    vi.useRealTimers()
    await vi.waitFor(async () => expect(await runs()).toBe(2))
    await vi.waitFor(async () => expect(await received(proxy.port)).toMatchObject({ 'x-token': 'token-value', 'x-team': 'web' }))
    expect(await received(proxy.port)).toMatchObject({ 'x-token': 'token-value' })
    expect(await runs()).toBe(2)
  })

  it('answers 503 when what a service adds cannot be given', async () => {
    const target = await startTarget()
    const proxy = new DevtoolProxy()
    const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'api.example.dev', target } } } } } } })
    await configure.reconfigure()
    proxy.reload(configure.runtimeConfig, { 'main:app:api': { read: async () => Promise.reject(new Error('unreadable')), forget: () => undefined } })
    const port = listenProxy(proxy)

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
    const { port } = await startProxy({ host: 'api.example.dev', target: await listen(target), headers: { 'X-Slow': '{{ $(for i in $(seq 100); do [ -f go ] && break; sleep 0.05; done; echo run >> runs.txt; printf slow) }}' } })

    const client = net.connect({ host: '127.0.0.1', port })
    await new Promise<void>(resolve => {
      client.once('connect', () => resolve())
    })
    client.write('GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    client.write(Buffer.alloc(100 * 1024))
    client.on('error', () => undefined)
    await new Promise<void>(resolve => {
      client.on('close', () => resolve())
      client.resume()
    })
    expect(await runs()).toBe(0)
    await fs.writeFile(path.join(folder, 'go'), '')
    await vi.waitFor(async () => {
      expect(await runs()).toBe(1)
    }, { timeout: 5000 })
    await new Promise(resolve => {
      setTimeout(resolve, 300)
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

  it('keeps every byte a client sends while its server takes time to accept the upgrade, past 64 KiB', async () => {
    let received = 0
    const accepts: (() => void)[] = []
    const target = http.createServer()
    target.on('upgrade', (_request, socket: Socket, head: Buffer) => {
      received += head.length
      socket.on('data', (chunk: Buffer) => (received += chunk.length))
      socket.on('end', () => socket.end())
      accepts.push(() => socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'))
    })
    const { port } = await startProxy({ host: 'api.example.dev', target: await listen(target) })

    const client = net.connect({ host: '127.0.0.1', port })
    client.on('error', () => undefined)
    await new Promise<void>(resolve => {
      client.once('connect', () => resolve())
    })
    client.write('GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    await vi.waitFor(() => {
      expect(accepts).toHaveLength(1)
    })
    client.write(Buffer.alloc(100 * 1024))
    await new Promise(resolve => {
      setTimeout(resolve, 200)
    })
    accepts[0]()

    await vi.waitFor(() => {
      expect(received).toBe(100 * 1024)
    }, { timeout: 5000 })
    expect(client.destroyed).toBe(false)
    client.destroy()
  })

  it('closes the connection of a client past 64 KiB once its server answers the upgrade with a plain response', async () => {
    const answers: (() => void)[] = []
    const target = http.createServer()
    target.on('upgrade', (_request, socket: Socket) => {
      socket.on('data', () => undefined)
      answers.push(() => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'))
    })
    const { port } = await startProxy({ host: 'api.example.dev', target: await listen(target) })
    const front = servers[servers.length - 1]

    const client = net.connect({ host: '127.0.0.1', port })
    client.on('error', () => undefined)
    let answer = ''
    client.on('data', (chunk: Buffer) => (answer += chunk.toString()))
    await new Promise<void>(resolve => {
      client.once('connect', () => resolve())
    })
    client.write('GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    await vi.waitFor(() => {
      expect(answers).toHaveLength(1)
    })
    client.write(Buffer.alloc(200 * 1024))
    await new Promise(resolve => {
      setTimeout(resolve, 200)
    })
    answers[0]()

    await vi.waitFor(() => {
      expect(answer.endsWith('ok')).toBe(true)
    }, { timeout: 5000 })
    await vi.waitFor(async () => {
      expect(await new Promise(resolve => {
        front.getConnections((_error, count) => resolve(count))
      })).toBe(0)
    }, { timeout: 5000 })
  })
})

describe('interface of the devtool', () => {
  it('has the devtool answer its identity at the address of an interface served elsewhere', async () => {
    const answering = (body: string): http.Server => http.createServer((_request, response) => {
      response.end(body)
    })
    const devtoolPort = await listen(answering('identity'))
    const interfacePort = await listen(answering('interface'))
    const configure = new DevtoolConfigure({})
    await configure.reconfigure()
    const served = configure.runtimeConfig
    const proxy = new DevtoolProxy()
    proxy.reload({ ...served, adt: { ...served.adt, host: 'devtool.example.test', uiPath: `http://127.0.0.1:${interfacePort}`, ports: { ...served.adt.ports, server: devtoolPort } } })
    const port = listenProxy(proxy)
    const read = async (requestPath: string): Promise<string> => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: requestPath, headers: { host: 'devtool.example.test' } }, response => {
        let body = ''
        response.on('data', (chunk: Buffer) => (body += chunk.toString()))
        response.on('end', () => resolve(body))
      }).on('error', reject)
    })

    expect(await read('/devtool.json')).toBe('identity')
    expect(await read('/')).toBe('interface')
  })

  it('has the devtool answer its identity at the address of its interface even when a service claims that path', async () => {
    const answering = (body: string): http.Server => http.createServer((_request, response) => {
      response.end(body)
    })
    const devtoolPort = await listen(answering('identity'))
    const servicePort = await listen(answering('service'))
    const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'devtool.example.test', path: '/devtool.json', target: servicePort } } } } } } })
    await configure.reconfigure()
    const served = configure.runtimeConfig
    const proxy = new DevtoolProxy()
    proxy.reload({ ...served, adt: { ...served.adt, host: 'devtool.example.test', ports: { ...served.adt.ports, server: devtoolPort } } })
    const port = listenProxy(proxy)

    const body = await new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/devtool.json', headers: { host: 'devtool.example.test' } }, response => {
        let text = ''
        response.on('data', (chunk: Buffer) => (text += chunk.toString()))
        response.on('end', () => resolve(text))
      }).on('error', reject)
    })

    expect(body).toBe('identity')
  })
})

describe('forwarding a request', () => {
  /** What a client received. */
  interface Answer {
    status: number
    body: string
    /** Whether the request went over a connection an earlier request used. */
    reused: boolean
  }

  /**
   * Sends a request through the load balancer.
   * @param port - The port of the load balancer.
   * @param agent - The agent holding the connections of the client.
   * @param method - The method.
   * @param body - The body, none when absent.
   * @param headers - Headers added to the request.
   * @returns What the client received.
   */
  async function send (port: number, agent: http.Agent, method: string, body?: string, headers: http.OutgoingHttpHeaders = {}): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: '/', method, agent, headers: { host: 'api.example.dev', ...headers } }, response => {
        let text = ''
        response.on('data', (chunk: Buffer) => (text += chunk.toString()))
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text, reused: request.reusedSocket }))
      })
      request.on('error', reject)
      if (body !== undefined && headers.expect) {
        request.on('continue', () => request.end(body))
        request.flushHeaders()
        return
      }
      request.end(body)
    })
  }

  it('sends a request without body as one, and the body of a request expecting to continue without that expectation', async () => {
    const target = await listen(http.createServer((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => response.end(JSON.stringify({ headers: request.headers, body })))
    }))
    const { port } = await startProxy({ host: 'api.example.dev', target })
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })

    const read = JSON.parse((await send(port, agent, 'GET')).body) as { headers: http.IncomingHttpHeaders, body: string }
    const sent = JSON.parse((await send(port, agent, 'POST', 'payload', { 'expect': '100-continue', 'content-length': 7 })).body) as { headers: http.IncomingHttpHeaders, body: string }
    agent.destroy()

    expect(read.headers['transfer-encoding']).toBeUndefined()
    expect(read.headers['content-length']).toBeUndefined()
    expect(sent.body).toBe('payload')
    expect(sent.headers.expect).toBeUndefined()
  })

  it('reaches a target named by a host of several addresses on whichever of them it listens', async () => {
    for (const { address } of await dns.lookup('localhost', { all: true })) {
      const target = http.createServer((request, response) => {
        response.end(JSON.stringify(request.headers))
      })
      servers.push(target)
      await new Promise<void>(resolve => {
        target.listen(0, address, resolve)
      })
      const targetPort = (target.address() as AddressInfo).port
      const { port } = await startProxy({ host: 'api.example.dev', target: `localhost:${targetPort}` })

      expect(await received(port)).toMatchObject({ host: `localhost:${targetPort}` })
    }
  })

  it('answers 503 to a request whose target is down, its connection taking the next request', async () => {
    const [down] = await freePorts(1)
    const { port } = await startProxy({ host: 'api.example.dev', target: down })
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })

    const first = await send(port, agent, 'POST', 'lost body', { 'content-length': 9 })
    const second = await send(port, agent, 'GET')
    agent.destroy()

    expect(first).toEqual({ status: 503, body: '503 Service Unavailable', reused: false })
    expect(second).toEqual({ status: 503, body: '503 Service Unavailable', reused: true })
  })

  it('drops the request to the target once its client leaves', async () => {
    const asked: http.IncomingMessage[] = []
    const target = await listen(http.createServer(request => {
      asked.push(request)
    }))
    const { port } = await startProxy({ host: 'api.example.dev', target })
    const client = http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'api.example.dev' } })
    client.on('error', () => undefined)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    const dropped = new Promise<void>(resolve => {
      asked[0].socket.once('close', () => resolve())
    })

    client.destroy()

    await dropped
  })
})

describe('DevtoolProxy hosts shared with a worktree', () => {
  /**
   * Builds a section serving `ws.example.test` and `api.example.test`, and its copy in the worktree `wt`, serving the
   * same hosts and its own.
   * @param basePort - The port of the service of the section.
   * @param copyPort - The port of its copy.
   * @param servedBy - The worktree serving each shared host, by host.
   * @returns The configuration.
   */
  async function sharedConfig (basePort: number, copyPort: number, servedBy: Record<string, string>): Promise<RuntimeConfig> {
    const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { ws: { hosts: ['ws.example.test', 'API.example.test'], target: basePort } } } } } } })
    await configure.reconfigure()
    const config = configure.runtimeConfig
    const base = config.projects.main
    const baseRule = base.directories.app.loadBalancer.ws
    const copyRule = { ...baseRule, hosts: ['ws-wt.example.test', 'ws.example.test', 'API.example.test'], targets: [`http://127.0.0.1:${copyPort}/`], sharedHosts: ['ws.example.test', 'API.example.test'] }
    const copy = {
      ...base,
      slug: 'main@wt',
      worktree: { name: 'wt', branch: 'wt', path: '/wt', repository: '/repo/.git', base: 'main', source: folder, copy: [] },
      directories: { app: { ...base.directories.app, loadBalancer: { ws: copyRule } } }
    }
    return { ...config, projects: { 'main': { ...base, directories: { app: { ...base.directories.app, loadBalancer: { ws: { ...baseRule, servedBy } } } } }, 'main@wt': copy } }
  }

  /**
   * Asks the proxy for a host.
   * @param proxy - The proxy.
   * @param host - The host asked for.
   * @returns The body answered.
   */
  async function ask (proxy: DevtoolProxy, host: string): Promise<string> {
    const port = listenProxy(proxy)
    return new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { host } }, response => {
        let text = ''
        response.on('data', (chunk: Buffer) => (text += chunk.toString()))
        response.on('end', () => resolve(text))
      }).on('error', reject)
    })
  }

  it('routes each shared host to the section until the worktree serves it, and the own hosts of the worktree to it', async () => {
    const answering = (body: string): http.Server => http.createServer((_request, response) => {
      response.end(body)
    })
    const basePort = await listen(answering('section'))
    const copyPort = await listen(answering('worktree'))
    const proxy = new DevtoolProxy()
    const routes = async (): Promise<string[]> => [await ask(proxy, 'ws.example.test'), await ask(proxy, 'api.example.test'), await ask(proxy, 'ws-wt.example.test')]

    proxy.reload(await sharedConfig(basePort, copyPort, {}))
    expect(await routes()).toEqual(['section', 'section', 'worktree'])

    proxy.reload(await sharedConfig(basePort, copyPort, { 'api.example.test': 'wt' }))
    expect(await routes()).toEqual(['section', 'worktree', 'worktree'])

    proxy.reload(await sharedConfig(basePort, copyPort, { 'ws.example.test': 'wt', 'api.example.test': 'wt' }))
    expect(await routes()).toEqual(['worktree', 'worktree', 'worktree'])

    proxy.reload(await sharedConfig(basePort, copyPort, { 'ws.example.test': 'gone' }))
    expect(await routes()).toEqual(['section', 'section', 'worktree'])
  })
})

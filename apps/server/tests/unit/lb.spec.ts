import { execFile } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import http2 from 'node:http2'
import https from 'node:https'
import net, { type AddressInfo, type Server, type Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DevtoolConfigure } from '../../src/configure.js'
import { DevtoolLB } from '../../src/lb.js'
import type { LoadBalancerContext } from '../../src/types.js'
import type { DevtoolProxy } from '../../src/proxy.js'
import { DevtoolDns } from '../../src/dns.js'
import { connects, freePorts } from './network.js'

const execFileAsync = promisify(execFile)
const UPGRADE_REQUEST = 'GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'
const UPGRADE_RESPONSE = 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'

let folder: string
let lb: DevtoolLB | null = null
let context: LoadBalancerContext
const servers: Server[] = []

/** What the tests read of a load balancer. */
interface LoadBalancerInternals {
  server: DevtoolProxy
  /** Whether the servers being created serve TLS. */
  isSecure: boolean
}

/** A WebSocket target, and the connections it upgraded. */
interface WebSocketTarget {
  port: number
  /** The connections upgraded, in the order they came. */
  upgraded: Socket[]
}

/**
 * Creates a certificate and its key in the temporary folder.
 * @param commonName The name the certificate serves.
 * @returns The paths of the certificate and of its key.
 */
async function createCertificate (commonName: string): Promise<{ crt: string, key: string }> {
  const crt = path.join(folder, `${commonName}.crt`)
  const key = path.join(folder, `${commonName}.key`)
  await execFileAsync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-subj', `/CN=${commonName}`])
  return { crt, key }
}

/**
 * Starts a target taking every WebSocket upgrade and keeping its connections open until their client ends them.
 * @param answers Whether it answers an upgrade at once, else never.
 * @returns The target.
 */
async function startWebSocketTarget (answers: boolean): Promise<WebSocketTarget> {
  const upgraded: Socket[] = []
  const target = http.createServer()
  target.on('upgrade', (_request: http.IncomingMessage, socket: Socket) => {
    upgraded.push(socket)
    socket.on('error', () => undefined)
    socket.on('end', () => socket.end())
    if (answers) {
      socket.write(UPGRADE_RESPONSE)
    }
  })
  servers.push(target)
  await new Promise<void>(resolve => {
    target.listen(0, '127.0.0.1', resolve)
  })
  return { port: (target.address() as AddressInfo).port, upgraded }
}

/**
 * Starts a target answering every request.
 * @param answer Answers a request.
 * @returns Its port.
 */
async function startTarget (answer: http.RequestListener): Promise<number> {
  const target = http.createServer(answer)
  servers.push(target)
  await new Promise<void>(resolve => {
    target.listen(0, '127.0.0.1', resolve)
  })
  return (target.address() as AddressInfo).port
}

/** What a client received from the load balancer. */
interface Received {
  status: number
  body: string
  /** The cookies set, empty when none. */
  cookies: string[]
}

/**
 * Sends a request to the load balancer over HTTP/2 and TLS.
 * @param port The port of the load balancer.
 * @param host The host asked for.
 * @param path The path asked for.
 * @param method The method.
 * @returns What the client received.
 */
async function overHttp2 (port: number, host: string, path: string, method = 'GET'): Promise<Received> {
  const session = http2.connect(`https://127.0.0.1:${port}`, { servername: host, rejectUnauthorized: false })
  session.on('error', () => undefined)
  try {
    return await new Promise<Received>((resolve, reject) => {
      const stream = session.request({ ':method': method, ':path': path, ':authority': host })
      let body = ''
      stream.setEncoding('utf8')
      stream.on('response', headers => {
        stream.on('data', (chunk: string) => (body += chunk))
        stream.on('end', () => resolve({ status: Number(headers[':status']), body, cookies: [headers['set-cookie'] ?? []].flat() }))
      })
      stream.on('error', reject)
    })
  } finally {
    session.close()
  }
}

/**
 * Sends a request to the load balancer over HTTP/1.1 and TLS, the client asking for HTTP/1.1 alone.
 * @param port The port of the load balancer.
 * @param host The host asked for.
 * @param path The path asked for.
 * @returns What the client received.
 */
async function overHttp1 (port: number, host: string, path: string): Promise<Received> {
  return new Promise<Received>((resolve, reject) => {
    const options: https.RequestOptions & tls.ConnectionOptions = { host: '127.0.0.1', port, path, servername: host, headers: { host }, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'], agent: false }
    https.get(options, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => (body += chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body, cookies: response.headers['set-cookie'] ?? [] }))
    }).on('error', reject)
  })
}

/**
 * Starts a load balancer on a free port, routing `api.example.dev` to a target.
 * @param targetPort The port of the target.
 * @param secure Whether it serves TLS.
 * @returns Its port.
 */
async function startLoadBalancer (targetPort: number, secure: boolean): Promise<number> {
  const loadBalancers = secure ? { 'example.dev': await createCertificate('api.example.dev') } : {}
  const configure = new DevtoolConfigure({ loadBalancers, projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'api.example.dev', target: targetPort } } } } } } })
  await configure.reconfigure()
  expect(configure.warnings).toEqual([])
  const served = configure.runtimeConfig
  context = { config: served, serviceHeaders: {} }
  setLoadBalancerPort(0)
  lb = await DevtoolLB.create(context)
  await lb.listen()
  return listeningPort()
}

/**
 * Sets the port of the load balancer in its current configuration and applies that configuration to it, once it runs.
 * @param port The port.
 */
function setLoadBalancerPort (port: number): void {
  const config = context.config
  context.config = { ...config, adt: { ...config.adt, ports: { ...config.adt.ports, loadBalancer: port } } }
  void lb?.reload(context.config, {})
}

/**
 * Gives the port the load balancer listens on.
 * @returns The port.
 */
function listeningPort (): number {
  return (lb as unknown as LoadBalancerInternals).server.address()!.port
}

/**
 * Opens a connection to the load balancer and asks it for a WebSocket upgrade.
 * @param port The port of the load balancer.
 * @param secure Whether it serves TLS.
 * @returns The connection.
 */
async function askUpgrade (port: number, secure: boolean): Promise<Socket> {
  const client = secure
    ? tls.connect({ host: '127.0.0.1', port, servername: 'api.example.dev', rejectUnauthorized: false })
    : net.connect({ host: '127.0.0.1', port })
  client.on('error', () => undefined)
  await new Promise<void>(resolve => {
    client.once(secure ? 'secureConnect' : 'connect', () => resolve())
  })
  client.write(UPGRADE_REQUEST)
  return client
}

/**
 * Tells whether a promise settles within a delay.
 * @param promise The promise.
 * @param ms The delay, in milliseconds.
 * @returns True when it settled in time.
 */
async function settlesWithin (promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<false>(resolve => {
    timer = setTimeout(() => resolve(false), ms)
  })
  try {
    return await Promise.race([promise.then(() => true), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Waits for a connection to close.
 * @param socket The connection.
 * @returns Resolves once it is closed.
 */
async function closed (socket: Socket): Promise<void> {
  if (socket.closed) {
    return
  }
  await new Promise<void>(resolve => {
    socket.once('close', () => resolve())
  })
}

/**
 * Gives the name of the certificate the load balancer shows a client naming no server.
 * @param port The port of the load balancer.
 * @returns The common name of the certificate.
 */
async function defaultCertificateName (port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      const name = String(socket.getPeerCertificate().subject.CN)
      socket.destroy()
      resolve(name)
    })
    socket.once('error', reject)
  })
}

/**
 * Waits for a condition to hold, checking it every 10 ms.
 * @param condition The condition.
 * @returns Resolves once it holds.
 */
async function until (condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise(resolve => {
      setTimeout(resolve, 10)
    })
  }
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-lb-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  const internals = lb as unknown as LoadBalancerInternals | null
  await internals?.server.close()
  lb = null
  for (const server of servers.splice(0)) {
    server.close()
    ;(server as http.Server).closeAllConnections?.()
  }
  await fs.rm(folder, { recursive: true, force: true })
})

describe('DevtoolLB', () => {
  it('negotiates the configured HTTP version on new connections', async () => {
    const port = await startLoadBalancer(await startTarget((_request, response) => response.end()), true)
    for (const version of [1, 2] as const) {
      await lb!.reload({ ...context.config, adt: { ...context.config.adt, httpVersion: version } }, {})
      const client = tls.connect({ host: '127.0.0.1', port, servername: 'api.example.dev', rejectUnauthorized: false, ALPNProtocols: ['h2', 'http/1.1'] })
      try {
        await once(client, 'secureConnect')
        expect(client.alpnProtocol).toBe(version === 1 ? 'http/1.1' : 'h2')
      } finally {
        client.destroy()
      }
    }
  })

  it('forwards opaque TLS to the matching passthrough destination', async () => {
    const target = await startTarget((_request, response) => response.end())
    const port = await startLoadBalancer(target, true)
    const { crt, key } = await createCertificate('opaque.example.dev')
    const upstream = tls.createServer({ cert: await fs.readFile(crt), key: await fs.readFile(key) }, socket => socket.end('upstream'))
    servers.push(upstream)
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    await lb!.reload({ ...context.config, passthrough: [{ hosts: ['*.example.dev'], host: '127.0.0.1', port: (upstream.address() as AddressInfo).port, access: 'local' }] }, {})
    const client = tls.connect({ host: '127.0.0.1', port, servername: 'opaque.example.dev', rejectUnauthorized: false })
    try {
      await once(client, 'secureConnect')
      expect(client.getPeerCertificate().subject.CN).toBe('opaque.example.dev')
      expect(String((await once(client, 'data'))[0])).toBe('upstream')
    } finally {
      client.destroy()
    }
  })

  it('advertises bounded HTTP/2 concurrency and expanded receive windows', async () => {
    const target = await startTarget((_request, response) => response.end())
    const port = await startLoadBalancer(target, true)
    const session = http2.connect(`https://127.0.0.1:${port}`, { servername: 'api.example.dev', rejectUnauthorized: false })
    try {
      await once(session, 'remoteSettings')
      expect(session.remoteSettings.maxConcurrentStreams).toBe(128)
      expect(session.remoteSettings.initialWindowSize).toBe(1024 * 1024)
      await new Promise<void>((resolve, reject) => {
        session.ping(error => error ? reject(error) : resolve())
      })
      expect(session.state.remoteWindowSize).toBe(1024 * 1024)
    } finally {
      session.destroy()
    }
  })

  it('serves HTTP/2 and HTTP/1.1 over TLS on its own port alone, the client address kept', async () => {
    const target = await startTarget((request, response) => response.end(`${request.method} ${request.url} for ${String(request.headers['x-forwarded-for'])}`))
    const port = await startLoadBalancer(target, true)

    expect(await overHttp2(port, 'api.example.dev', '/two')).toEqual({ status: 200, body: 'GET /two for 127.0.0.1', cookies: [] })
    expect(await overHttp1(port, 'api.example.dev', '/one')).toEqual({ status: 200, body: 'GET /one for 127.0.0.1', cookies: [] })
    expect(listeningPort()).toBe(port)
  })

  it('answers over HTTP/2 a response without body, a HEAD request, several cookies and a host it does not serve', async () => {
    const target = await startTarget((request, response) => {
      if (request.url === '/empty') {
        response.writeHead(204).end()
        return
      }
      response.setHeader('set-cookie', ['a=1', 'b=2'])
      response.end('content')
    })
    const port = await startLoadBalancer(target, true)

    expect(await overHttp2(port, 'api.example.dev', '/empty')).toEqual({ status: 204, body: '', cookies: [] })
    expect(await overHttp2(port, 'api.example.dev', '/head', 'HEAD')).toEqual({ status: 200, body: '', cookies: ['a=1', 'b=2'] })
    expect(await overHttp2(port, 'api.example.dev', '/cookies')).toEqual({ status: 200, body: 'content', cookies: ['a=1', 'b=2'] })
    expect(await overHttp2(port, 'other.example.dev', '/')).toEqual({ status: 404, body: '404 Not Found', cookies: [] })
  })

  it('sends the body of a request received over HTTP/2 to the target', async () => {
    const target = await startTarget((request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => response.end(`${request.method} ${body}`))
    })
    const port = await startLoadBalancer(target, true)
    const session = http2.connect(`https://127.0.0.1:${port}`, { servername: 'api.example.dev', rejectUnauthorized: false })
    session.on('error', () => undefined)

    const answer = await new Promise<string>((resolve, reject) => {
      const stream = session.request({ ':method': 'POST', ':path': '/', ':authority': 'api.example.dev' })
      let body = ''
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => (body += chunk))
      stream.on('end', () => resolve(body))
      stream.on('error', reject)
      stream.write('first part, ')
      stream.end('last part')
    })
    session.close()

    expect(answer).toBe('POST first part, last part')
  })

  it('drops the request to the target of an HTTP/2 request its client cancels before the answer', async () => {
    const asked: http.IncomingMessage[] = []
    const target = await startTarget(request => {
      asked.push(request)
    })
    const port = await startLoadBalancer(target, true)
    const session = http2.connect(`https://127.0.0.1:${port}`, { servername: 'api.example.dev', rejectUnauthorized: false })
    session.on('error', () => undefined)
    const stream = session.request({ ':path': '/', ':authority': 'api.example.dev' })
    stream.on('error', () => undefined)
    await until(() => asked.length === 1)
    const dropped = closed(asked[0].socket)

    stream.close(http2.constants.NGHTTP2_CANCEL)

    expect(await settlesWithin(dropped, 2000)).toBe(true)
    session.close()
  })

  it('keeps the routes and certificates it serves when a certificate of a new configuration cannot be read', async () => {
    const { crt, key } = await createCertificate('old.example.dev')
    const configure = new DevtoolConfigure({ adt: { host: 'old.example.dev' }, loadBalancers: { 'example.dev': { crt, key } } })
    await configure.reconfigure()
    const served = configure.runtimeConfig
    served.adt.ports.loadBalancer = 0
    served.adt.ports.server = await startTarget((_request, response) => response.end('original'))
    lb = await DevtoolLB.create({ config: served, serviceHeaders: {} })
    await lb.listen()
    const port = listeningPort()
    expect(await defaultCertificateName(port)).toBe('old.example.dev')
    const next = { ...served, adt: { ...served.adt, host: 'new.example.dev' }, loadBalancers: { '.example.dev': { crt: 'not a certificate', key: 'not a key' } } } as unknown as RuntimeConfig
    await expect(lb.reload(next, {})).rejects.toThrow()

    expect(await defaultCertificateName(port)).toBe('old.example.dev')
    expect((await overHttp2(port, 'old.example.dev', '/devtool.json')).body).toBe('original')
    expect((await overHttp2(port, 'new.example.dev', '/')).status).toBe(404)
  })

  it.each([
    { scheme: 'HTTP', secure: false },
    { scheme: 'HTTPS', secure: true }
  ])('ends the WebSockets still open over $scheme when it listens again, and their connections to the target', async ({ secure }) => {
    const target = await startWebSocketTarget(true)
    const client = await askUpgrade(await startLoadBalancer(target.port, secure), secure)
    let answer = ''
    client.on('data', (chunk: Buffer) => (answer += chunk.toString()))
    await until(() => answer.startsWith('HTTP/1.1 101'))

    expect(await settlesWithin(lb!.recreate(), 2000)).toBe(true)

    expect(await settlesWithin(closed(client), 2000)).toBe(true)
    expect(await settlesWithin(closed(target.upgraded[0]), 2000)).toBe(true)
  })

  it('drops the connection to the target of a WebSocket whose client is ended during its upgrade', async () => {
    const target = await startWebSocketTarget(false)
    const client = await askUpgrade(await startLoadBalancer(target.port, false), false)
    await until(() => target.upgraded.length === 1)

    expect(await settlesWithin(lb!.recreate(), 2000)).toBe(true)
    target.upgraded[0].write(UPGRADE_RESPONSE)

    expect(await settlesWithin(closed(client), 2000)).toBe(true)
    expect(await settlesWithin(closed(target.upgraded[0]), 2000)).toBe(true)
  })

  it('listens on the port of the latest configuration when it is asked twice at once to listen again', async () => {
    const target = await startWebSocketTarget(true)
    await startLoadBalancer(target.port, false)
    const [first, second] = await freePorts(2)

    setLoadBalancerPort(first)
    const recreations = [lb!.recreate()]
    setLoadBalancerPort(second)
    recreations.push(lb!.recreate())
    await Promise.all(recreations)

    expect(listeningPort()).toBe(second)
    expect(await connects(second)).toBe(true)
    expect(await connects(first)).toBe(false)
  })

  it('listens again on the port of the configuration it applied, not on that of a later one it refused', async () => {
    const target = await startWebSocketTarget(true)
    await startLoadBalancer(target.port, false)
    const [applied, refused] = await freePorts(2)

    setLoadBalancerPort(applied)
    const recreation = lb!.recreate()
    const config = context.config
    context.config = { ...config, adt: { ...config.adt, ports: { ...config.adt.ports, loadBalancer: refused } }, loadBalancers: { '.example.dev': { crt: 'not a certificate', key: 'not a key' } } } as unknown as RuntimeConfig
    await expect(lb!.reload(context.config, {})).rejects.toThrow()
    await recreation

    expect(listeningPort()).toBe(applied)
    expect(await connects(refused)).toBe(false)
  })

  it('shows a client naming no server the certificate of a configuration applied while its secure server starts', async () => {
    const target = await startWebSocketTarget(true)
    await startLoadBalancer(target.port, false)
    const first = await createCertificate('first.example.dev')
    const second = await createCertificate('second.example.dev')
    const internals = lb as unknown as LoadBalancerInternals
    const withCertificate = (certificate: { crt: string, key: string }): RuntimeConfig => ({ ...context.config, loadBalancers: { '.example.dev': certificate } }) as unknown as RuntimeConfig
    let open = (): void => undefined
    const gate = new Promise<void>(resolve => {
      open = resolve
    })

    expect(await lb!.reload(withCertificate(first), {})).toBe(true)
    vi.spyOn(DevtoolDns.prototype, 'apply').mockImplementationOnce(async () => gate)
    const recreation = lb!.recreate()
    await until(() => internals.isSecure)
    await lb!.reload(withCertificate(second), {})
    open()
    await recreation

    expect(await defaultCertificateName(listeningPort())).toBe('second.example.dev')
  })

  it('fails to listen again on a port in use, then listens on the port of a later configuration', async () => {
    const target = await startWebSocketTarget(true)
    await startLoadBalancer(target.port, false)
    const busy = net.createServer()
    servers.push(busy)
    await new Promise<void>(resolve => {
      busy.listen(0, '0.0.0.0', resolve)
    })
    const [free] = await freePorts(1)

    setLoadBalancerPort((busy.address() as AddressInfo).port)
    expect(await settlesWithin(expect(lb!.recreate()).rejects.toThrow(/EADDRINUSE/), 2000)).toBe(true)
    setLoadBalancerPort(free)
    expect(await settlesWithin(lb!.recreate(), 2000)).toBe(true)

    expect(listeningPort()).toBe(free)
    expect(await connects(free)).toBe(true)
  })

  it('drops the connection to the target of a WebSocket whose client ends its own connection during its upgrade', async () => {
    const target = await startWebSocketTarget(false)
    const client = await askUpgrade(await startLoadBalancer(target.port, false), false)
    await until(() => target.upgraded.length === 1)

    client.end()

    expect(await settlesWithin(closed(target.upgraded[0]), 2000)).toBe(true)
  })
})

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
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
import type * as Utils from '../../src/utils.js'
import { connects, freePorts } from './network.js'

/** Holds the servers back once they listen, while the test keeps the gate closed. */
const listening = vi.hoisted(() => ({ gate: null as Promise<void> | null }))

vi.mock('../../src/utils.js', async importOriginal => {
  const actual = await importOriginal<typeof Utils>()
  return {
    ...actual,
    startListening: async (...args: Parameters<typeof actual.startListening>) => {
      await actual.startListening(...args)
      await listening.gate
    }
  }
})

const execFileAsync = promisify(execFile)
const UPGRADE_REQUEST = 'GET /socket HTTP/1.1\r\nHost: api.example.dev\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'
const UPGRADE_RESPONSE = 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'

let folder: string
let lb: DevtoolLB | null = null
let context: LoadBalancerContext
const servers: Server[] = []

/** What the tests read of a load balancer. */
interface LoadBalancerInternals {
  /** The routes, by host. */
  proxy: { accessOf: (host: string) => unknown }
  /** The certificates served, by domain. */
  certificates: Record<string, unknown>
  /** The certificate of the secure server. */
  defaultCertificate: unknown
  /** The listening server, closed after each test. */
  server: Server | null
  /** The secure server, closed after each test. */
  secureServer: { close: () => void } | null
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
  return ((lb as unknown as LoadBalancerInternals).server!.address() as AddressInfo).port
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
  listening.gate = null
  const internals = lb as unknown as LoadBalancerInternals | null
  internals?.secureServer?.close()
  internals?.server?.close()
  lb = null
  for (const server of servers.splice(0)) {
    server.close()
    ;(server as http.Server).closeAllConnections?.()
  }
  await fs.rm(folder, { recursive: true, force: true })
})

describe('DevtoolLB', () => {
  it('keeps the routes and certificates it serves when a certificate of a new configuration cannot be read', async () => {
    const { crt, key } = await createCertificate('old.example.dev')
    const configure = new DevtoolConfigure({ adt: { host: 'old.example.dev' }, loadBalancers: { 'example.dev': { crt, key } } })
    await configure.reconfigure()
    const served = configure.runtimeConfig
    lb = await DevtoolLB.create({ config: served, serviceHeaders: {} })
    const internals = lb as unknown as LoadBalancerInternals
    const certificates = internals.certificates
    const defaultCertificate = internals.defaultCertificate
    expect(Object.keys(certificates)).toEqual(['.example.dev'])

    const next = { ...served, adt: { ...served.adt, host: 'new.example.dev' }, loadBalancers: { '.example.dev': { crt: 'not a certificate', key: 'not a key' } } } as unknown as RuntimeConfig
    await expect(lb.reload(next, {})).rejects.toThrow()

    expect(internals.proxy.accessOf('old.example.dev')).toBe('local')
    expect(internals.proxy.accessOf('new.example.dev')).toBeNull()
    expect(internals.certificates).toBe(certificates)
    expect(internals.defaultCertificate).toBe(defaultCertificate)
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
    listening.gate = new Promise<void>(resolve => {
      open = resolve
    })

    expect(await lb!.reload(withCertificate(first), {})).toBe(true)
    const recreation = lb!.recreate()
    await until(() => internals.isSecure)
    await lb!.reload(withCertificate(second), {})
    listening.gate = null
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

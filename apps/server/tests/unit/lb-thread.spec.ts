import fs from 'node:fs/promises'
import http from 'node:http'
import net, { type AddressInfo, type Server } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeConfig } from '@appsys-sas/devtool-shared'
import { DevtoolConfigure } from '../../src/configure.js'
import { LoadBalancerThread } from '../../src/lb-thread-client.js'
import type { ServiceHeadersReader } from '../../src/service-headers.js'
import { freePorts } from './network.js'

/** Runs the source of the thread as the server runs in development. */
const EXEC_ARGV = ['--conditions=development', '--import', fileURLToPath(new URL('../../node_modules/tsx/dist/loader.mjs', import.meta.url))]

let folder: string
let thread: LoadBalancerThread | null = null
const servers: Server[] = []

/**
 * Starts a target answering every request with a label and the header `x-read` it received.
 * @param label The label.
 * @returns Its port.
 */
async function startTarget (label: string): Promise<number> {
  const target = http.createServer((request, response) => response.end(`${label} ${String(request.headers['x-read'] ?? '-')}`))
  servers.push(target)
  await new Promise<void>(resolve => {
    target.listen(0, '127.0.0.1', resolve)
  })
  return (target.address() as AddressInfo).port
}

/**
 * Builds a configuration routing `api.example.dev` to a target, the load balancer on a port.
 * @param target The port of the target.
 * @param port The port of the load balancer.
 * @returns The configuration.
 */
async function configFor (target: number, port: number): Promise<RuntimeConfig> {
  const configure = new DevtoolConfigure({ projects: { main: { name: 'Main', path: folder, directories: { app: { name: 'App', path: '.', loadBalancer: { api: { host: 'api.example.dev', target } } } } } } })
  await configure.reconfigure()
  const config = configure.runtimeConfig
  return { ...config, adt: { ...config.adt, ports: { ...config.adt.ports, loadBalancer: port } } }
}

/**
 * Gives readers of the headers the service `api` adds, the value read by the server.
 * @param value The value of the header `x-read`.
 * @returns The readers, by service key.
 */
function readBy (value: string): Record<string, ServiceHeadersReader> {
  return { 'main:app:api': { read: async () => ({ headers: { 'x-read': value }, cookies: {} }), forget: () => undefined } }
}

/**
 * Sends a request through the load balancer.
 * @param port The port of the load balancer.
 * @returns The body of the response.
 */
async function ask (port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'api.example.dev' }, agent: false }, response => {
      let body = ''
      response.on('data', (chunk: Buffer) => (body += chunk.toString()))
      response.on('end', () => resolve(body))
    }).on('error', reject)
  })
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-lb-thread-'))
})

afterEach(async () => {
  await thread?.close()
  thread = null
  for (const server of servers.splice(0)) {
    server.close()
  }
  await fs.rm(folder, { recursive: true, force: true })
})

describe('LoadBalancerThread', () => {
  it('serves in a thread of its own each configuration it takes, with the headers the server reads for it', async () => {
    const [port] = await freePorts(1)
    thread = await LoadBalancerThread.create({ config: await configFor(await startTarget('first'), port), serviceHeaders: readBy('one') }, EXEC_ARGV)
    await thread.listen()
    expect(await ask(port)).toBe('first one')

    expect(await thread.reload(await configFor(await startTarget('second'), port), readBy('two'))).toBe(false)

    expect(await ask(port)).toBe('second two')
  })

  it('fails to listen on a port in use, as the load balancer does', async () => {
    const busy = net.createServer()
    servers.push(busy)
    await new Promise<void>(resolve => {
      busy.listen(0, '0.0.0.0', resolve)
    })
    thread = await LoadBalancerThread.create({ config: await configFor(await startTarget('first'), (busy.address() as AddressInfo).port), serviceHeaders: {} }, EXEC_ARGV)

    await expect(thread.listen()).rejects.toThrow(/EADDRINUSE/)
  })

  it('starts a thread that stopped once listening again, with the configuration it applied last', async () => {
    const [port] = await freePorts(1)
    thread = await LoadBalancerThread.create({ config: await configFor(await startTarget('first'), port), serviceHeaders: {} }, EXEC_ARGV)
    await thread.listen()
    await thread.reload(await configFor(await startTarget('second'), port), readBy('kept'))
    const stopped = (thread as unknown as { _worker: { terminate: () => Promise<number> } })._worker

    await stopped.terminate()

    await vi.waitFor(async () => expect(await ask(port)).toBe('second kept'), { timeout: 10_000 })
  })

  it('serves the configuration given last when it is given one while the thread starts again', async () => {
    const [port] = await freePorts(1)
    thread = await LoadBalancerThread.create({ config: await configFor(await startTarget('first'), port), serviceHeaders: {} }, EXEC_ARGV)
    await thread.listen()
    const later = await configFor(await startTarget('later'), port)
    const stopped = (thread as unknown as { _worker: { terminate: () => Promise<number> } })._worker

    await stopped.terminate()
    await thread.reload(later, readBy('given'))

    await vi.waitFor(async () => expect(await ask(port)).toBe('later given'), { timeout: 10_000 })
  })

  it('fails the requests left unanswered once closed', async () => {
    const [port] = await freePorts(1)
    thread = await LoadBalancerThread.create({ config: await configFor(await startTarget('first'), port), serviceHeaders: {} }, EXEC_ARGV)
    const listening = thread.listen()

    await thread.close()

    await expect(listening).rejects.toThrow(/stopped/)
  })
})

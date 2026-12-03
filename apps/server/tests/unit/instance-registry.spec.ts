import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DevtoolHttp } from '../../src/http.js'
import { type DevtoolInstance, InstanceRegistry, instancesFolder, uiUrlOf } from '../../src/instance-registry.js'
import { DevtoolServer } from '../../src/server.js'
import type { ServerContextLike } from '../../src/types.js'

let folder: string
let running: ChildProcess | null = null

beforeEach(async () => {
  folder = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-instances-')), 'instances')
})

afterEach(async () => {
  running?.kill()
  running = null
  await fs.rm(path.dirname(folder), { recursive: true, force: true })
})

/**
 * Gives an instance of a devtool.
 * @param pid The process of the devtool.
 * @param displayName The name it shows.
 * @returns The instance.
 */
function instanceOf (pid: number, displayName = 'Acme Devtool'): DevtoolInstance {
  return { format: 1, pid, name: 'acme-devtool', displayName, version: '1.2.0', serverPort: 6730, uiUrl: 'http://127.0.0.1:6730', startedAt: '2026-12-03T09:12:44.031Z' }
}

/**
 * Lists the files of the instances folder.
 * @returns Their names, sorted.
 */
async function files (): Promise<string[]> {
  return (await fs.readdir(folder).catch(() => [])).sort()
}

/**
 * Gives the pid of a process that has ended.
 * @returns The pid.
 */
async function endedPid (): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''])
  await new Promise(resolve => {
    child.once('exit', resolve)
  })
  return child.pid ?? 0
}

describe('instancesFolder', () => {
  it('lies under ~/.local/state, or under an absolute XDG_STATE_HOME only', () => {
    expect(instancesFolder({}, '/home/dev')).toBe(path.join('/home/dev', '.local', 'state', 'appsys', 'devtool', 'instances'))
    expect(instancesFolder({ XDG_STATE_HOME: '/var/state' }, '/home/dev')).toBe(path.join('/var/state', 'appsys', 'devtool', 'instances'))
    expect(instancesFolder({ XDG_STATE_HOME: 'state' }, '/home/dev')).toBe(path.join('/home/dev', '.local', 'state', 'appsys', 'devtool', 'instances'))
  })
})

describe('uiUrlOf', () => {
  it('opens the interface server when it has one, else the devtool server', () => {
    expect(uiUrlOf('http://127.0.0.1:6731', 6730)).toBe('http://127.0.0.1:6731')
    expect(uiUrlOf('  http://127.0.0.1:6731 ', 6730)).toBe('http://127.0.0.1:6731')
    expect(uiUrlOf('/opt/devtool/ui', 6740)).toBe('http://127.0.0.1:6740')
    expect(uiUrlOf(undefined, 6740)).toBe('http://127.0.0.1:6740')
  })
})

describe('InstanceRegistry', () => {
  it('writes the file of its process, replaced at each change and removed when it stops listing it', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    await registry.publish(instanceOf(4242))
    expect(await files()).toEqual(['4242.json'])
    expect(await fs.readFile(path.join(folder, '4242.json'), 'utf8')).toBe(`${JSON.stringify(instanceOf(4242))}\n`)

    await registry.publish(instanceOf(4242, 'Renamed'))
    expect(JSON.parse(await fs.readFile(path.join(folder, '4242.json'), 'utf8'))).toMatchObject({ displayName: 'Renamed' })

    await registry.publish(null)
    expect(await files()).toEqual([])
  })

  it('applies the changes in the order they are asked', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    void registry.publish(instanceOf(4242, 'First'))
    void registry.publish(null)
    await registry.publish(instanceOf(4242, 'Last'))
    expect(JSON.parse(await fs.readFile(path.join(folder, '4242.json'), 'utf8'))).toMatchObject({ displayName: 'Last' })

    void registry.publish(instanceOf(4242, 'Again'))
    await registry.publish(null)
    expect(await files()).toEqual([])
  })

  it('removes its file at once when closed and writes nothing afterwards', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    await registry.publish(instanceOf(4242))
    registry.close()
    expect(await files()).toEqual([])
    await registry.publish(instanceOf(4242))
    expect(await files()).toEqual([])
  })

  it('never fails on a folder it cannot write in, even when the process exits', async () => {
    await fs.mkdir(path.dirname(folder), { recursive: true })
    await fs.writeFile(folder, 'not a folder')
    const registry = new InstanceRegistry(folder, 4242)
    await expect(registry.publish(instanceOf(4242))).resolves.toBeUndefined()
    await expect(registry.publish(null)).resolves.toBeUndefined()
    expect(() => {
      registry.close()
    }).not.toThrow()
  })

  it('never fails when its file cannot be removed as the process exits', async () => {
    await fs.mkdir(path.join(folder, '4242.json'), { recursive: true })
    await fs.writeFile(path.join(folder, '4242.json', 'inside'), '')
    expect(() => {
      new InstanceRegistry(folder, 4242).close()
    }).not.toThrow()
  })

  it('removes the files of the processes that no longer run, and keeps the others', async () => {
    running = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    const dead = await endedPid()
    const alive = running.pid ?? 0
    await fs.mkdir(folder, { recursive: true })
    for (const name of [`${dead}.json`, `${dead}.json.tmp`, `${alive}.json`, '4242.json', 'notes.txt']) {
      await fs.writeFile(path.join(folder, name), '{}')
    }

    await new InstanceRegistry(folder, 4242).prune()

    expect(await files()).toEqual([`${alive}.json`, '4242.json', 'notes.txt'].sort())
  })

  it('prunes a missing folder without failing', async () => {
    await expect(new InstanceRegistry(folder, 4242).prune()).resolves.toBeUndefined()
  })
})

describe('listing of a running server', () => {
  it('follows exposeToDesktop and the port of the server, opening the interface server when it has one', async () => {
    const config = { adt: { name: 'acme-devtool', displayName: 'Acme Devtool', exposeToDesktop: true, uiPath: 'http://127.0.0.1:6731' } }
    let port: number | null = 6730
    const server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
      config,
      version: '1.2.0',
      http: { port: () => port },
      _instances: new InstanceRegistry(folder, 4242),
      _startedAt: '2026-12-03T09:12:44.031Z'
    })
    const publish = (server as unknown as { publishInstance: () => Promise<void> }).publishInstance.bind(server)
    const listed = async (): Promise<unknown> => JSON.parse(await fs.readFile(path.join(folder, '4242.json'), 'utf8'))

    await publish()
    expect(await listed()).toEqual({ format: 1, pid: process.pid, name: 'acme-devtool', displayName: 'Acme Devtool', version: '1.2.0', serverPort: 6730, uiUrl: 'http://127.0.0.1:6731', startedAt: '2026-12-03T09:12:44.031Z' })

    config.adt.exposeToDesktop = false
    await publish()
    expect(await files()).toEqual([])

    config.adt.exposeToDesktop = true
    await publish()
    expect(await files()).toEqual(['4242.json'])

    port = null
    await publish()
    expect(await files()).toEqual([])
  })
})

describe('identity of a running devtool', () => {
  it('answers who the devtool is on /devtool.json', async () => {
    const identity = { format: 1 as const, pid: 4242, name: 'acme-devtool', displayName: 'Acme Devtool', version: '1.2.0' }
    const context = { config: { adt: { ports: { server: 0 } } }, identity: () => identity } as unknown as ServerContextLike
    const http = DevtoolHttp.create(context)
    await http.listen()
    try {
      const response = await fetch(`http://127.0.0.1:${http.port()}/devtool.json?since=1`)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(await response.json()).toEqual(identity)
    } finally {
      await new Promise(resolve => {
        http.server.close(resolve)
      })
    }
  })
})

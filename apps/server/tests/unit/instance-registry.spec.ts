import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevtoolHttp } from '../../src/http.js'
import { type DevtoolIdentity, type DevtoolInstance, InstanceRegistry, instancesFolder, interfaceOrigins, localUiUrlOf, uiUrlOf } from '../../src/instance-registry.js'
import { DevtoolServer } from '../../src/server.js'
import type { ServerContextLike } from '../../src/types.js'
import type { RuntimeConfig } from '@appsys-sas/devtool-shared'

const { rmSync } = vi.hoisted(() => ({ rmSync: vi.fn() }))

vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>()
  rmSync.mockImplementation(actual.rmSync)
  return { ...actual, rmSync, default: { ...actual, rmSync } }
})

const SERVER_ROOT = fileURLToPath(new URL('../..', import.meta.url))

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
  return { format: 1, pid, name: 'acme-devtool', displayName, version: '1.2.0', startedAt: '2026-12-03T09:12:44.031Z', serverPort: 6730, uiUrl: 'https://devtool.example.dev', localUrl: 'http://127.0.0.1:6730' }
}

/**
 * Gives the configuration a devtool runs with, as far as its interface address goes.
 * @param adt The settings of the devtool given.
 * @param certificates The domains of the certificates of the load balancer.
 * @returns The configuration.
 */
function configOf (adt: Record<string, unknown>, certificates: string[] = []): Pick<RuntimeConfig, 'adt' | 'loadBalancers'> {
  return {
    adt: { host: null, ports: { server: 6730, loadBalancer: 6731, public: null }, ...adt },
    loadBalancers: Object.fromEntries(certificates.map(domain => [domain, {}]))
  } as unknown as Pick<RuntimeConfig, 'adt' | 'loadBalancers'>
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

/** How a process listing itself behaves once listed. */
type ListedMode = 'wait' | 'exit' | 'handled' | 'scripts'

/**
 * Runs a process listing itself and closing its listing as it exits. Once listed, it exits with code 3 in mode
 * `exit`, else waits: in mode `handled` with a SIGTERM listener of its own printing `handled` then exiting with
 * code 7, in mode `scripts` with a command of a scripts backend ignoring stop signals whose child pid is written
 * to `<folder>/../sleeper`.
 * @param mode How the process behaves.
 * @returns The process, once waiting, how it ends and what it printed.
 */
async function runListed (mode: ListedMode): Promise<{ child: ChildProcess, ended: Promise<{ code: number | null, signal: NodeJS.Signals | null }>, output: () => string }> {
  const script = path.join(path.dirname(folder), 'listed.mts')
  const ignoring = ['bash', '-c', 'trap "" TERM INT HUP; sleep 30 & echo $! > "$0.tmp"; mv "$0.tmp" "$0"; wait', path.join(path.dirname(folder), 'sleeper')]
  await fs.writeFile(script, [
    `import { existsSync } from 'node:fs'`,
    `import { InstanceRegistry } from ${JSON.stringify(pathToFileURL(path.join(SERVER_ROOT, 'src', 'instance-registry.ts')).href)}`,
    `import { scripts } from ${JSON.stringify(pathToFileURL(path.join(SERVER_ROOT, '..', '..', 'packages', 'environment', 'src', 'backends', 'scripts.ts')).href)}`,
    'const [folder, mode] = process.argv.slice(2)',
    `if (mode === 'handled') process.once('SIGTERM', () => { process.stdout.write('handled\\n'); setTimeout(() => process.exit(7), 200) })`,
    'const registry = new InstanceRegistry(folder)',
    'registry.closeOnExit()',
    `await registry.publish(${JSON.stringify(instanceOf(0))})`,
    `if (mode === 'exit') process.exit(3)`,
    `if (mode === 'scripts') {`,
    `  const { options } = scripts.readOptions({ list: ['true'], download: ${JSON.stringify(ignoring)}, upload: ['true'], remove: ['true'] }, { type: 'scripts', slug: 'shared', default: true, encryption: null, groups: { pull: null, push: null } }, 'shared')`,
    `  void scripts.create(options, { resolve: async text => text, askSecret: async () => '', cacheDir: ${JSON.stringify(path.dirname(folder))}, configFolder: ${JSON.stringify(path.dirname(folder))}, auth: null }).download('a.gz', { signal: new AbortController().signal }).catch(() => undefined)`,
    `  while (!existsSync(${JSON.stringify(ignoring[3])})) await new Promise(resolve => setTimeout(resolve, 50))`,
    '}',
    'setInterval(() => {}, 1000)',
    `process.stdout.write('ready\\n')`
  ].join('\n'))
  const child = spawn(process.execPath, ['--conditions=development', '--import', 'tsx', script, folder, mode], { cwd: SERVER_ROOT })
  running = child
  let printed = ''
  const ended = new Promise<{ code: number | null, signal: NodeJS.Signals | null }>(resolve => {
    child.once('exit', (code, signal) => {
      resolve({ code, signal })
    })
  })
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on('data', (data: Buffer) => {
      printed += data.toString()
      if (printed.includes('ready')) {
        resolve()
      }
    })
    child.once('exit', () => {
      if (mode === 'exit') {
        resolve()
      } else {
        reject(new Error('the listed process ended before it was ready'))
      }
    })
  })
  return { child, ended, output: () => printed }
}

describe('instancesFolder', () => {
  it('lies under ~/.local/state, or under an absolute XDG_STATE_HOME only', () => {
    expect(instancesFolder({}, '/home/dev')).toBe(path.join('/home/dev', '.local', 'state', 'appsys', 'devtool', 'instances'))
    expect(instancesFolder({ XDG_STATE_HOME: '/var/state' }, '/home/dev')).toBe(path.join('/var/state', 'appsys', 'devtool', 'instances'))
    expect(instancesFolder({ XDG_STATE_HOME: 'state' }, '/home/dev')).toBe(path.join('/home/dev', '.local', 'state', 'appsys', 'devtool', 'instances'))
  })
})

describe('localUiUrlOf', () => {
  it('opens the interface server when it has one, else the devtool server', () => {
    expect(localUiUrlOf('http://127.0.0.1:6731', 6730)).toBe('http://127.0.0.1:6731')
    expect(localUiUrlOf('  http://127.0.0.1:6731 ', 6730)).toBe('http://127.0.0.1:6731')
    expect(localUiUrlOf('/opt/devtool/ui', 6740)).toBe('http://127.0.0.1:6740')
    expect(localUiUrlOf(undefined, 6740)).toBe('http://127.0.0.1:6740')
  })

  it('keeps the origin and the path of the interface server only', () => {
    expect(localUiUrlOf('http://user:secret@127.0.0.1:6731/ui/?token=abc#top', 6730)).toBe('http://127.0.0.1:6731/ui/')
    expect(localUiUrlOf('http://[not-an-address', 6740)).toBe('http://127.0.0.1:6740')
  })
})

describe('uiUrlOf', () => {
  const host = { host: 'Devtool.Example.dev', uiPath: 'http://127.0.0.1:6731', ports: { server: 6730, loadBalancer: 6731, public: null } }

  it('opens the host of the devtool through the load balancer, as a browser does', () => {
    expect(uiUrlOf(configOf(host), 6730)).toBe('http://devtool.example.dev:6731')
    expect(uiUrlOf(configOf({ ...host, ports: { ...host.ports, loadBalancer: 80 } }), 6730)).toBe('http://devtool.example.dev')
    expect(uiUrlOf(configOf(host, ['.example.dev']), 6730)).toBe('https://devtool.example.dev:6731')
    expect(uiUrlOf(configOf({ ...host, ports: { ...host.ports, public: 443 } }, ['.other.dev', '.example.dev']), 6730)).toBe('https://devtool.example.dev')
  })

  it('opens the interface on this machine without a host, or with a host no certificate serves', () => {
    expect(uiUrlOf(configOf({ uiPath: 'http://127.0.0.1:6731' }), 6730)).toBe('http://127.0.0.1:6731')
    expect(uiUrlOf(configOf({}, ['.example.dev']), 6740)).toBe('http://127.0.0.1:6740')
    expect(uiUrlOf(configOf(host, ['.other.dev']), 6730)).toBe('http://127.0.0.1:6731')
  })
})

describe('interfaceOrigins', () => {
  const host = { host: 'Devtool.Example.dev', uiPath: 'http://127.0.0.1:6731', ports: { server: 6730, loadBalancer: 6731, public: 8443 } }

  it('holds the server and the interface server under each loopback name, and the host on each port of the load balancer', () => {
    expect([...interfaceOrigins(configOf(host, ['.example.dev']), 6730)].sort()).toEqual([
      'http://127.0.0.1:6730',
      'http://127.0.0.1:6731',
      'http://[::1]:6730',
      'http://[::1]:6731',
      'http://localhost:6730',
      'http://localhost:6731',
      'https://devtool.example.dev',
      'https://devtool.example.dev:6731',
      'https://devtool.example.dev:8443'
    ])
  })

  it('holds the server alone without an interface server nor a host, and the host over HTTP without certificates', () => {
    expect([...interfaceOrigins(configOf({ uiPath: '/opt/devtool/ui' }), 6740)].sort()).toEqual(['http://127.0.0.1:6740', 'http://[::1]:6740', 'http://localhost:6740'])
    expect([...interfaceOrigins(configOf({ ...host, uiPath: undefined, ports: { ...host.ports, public: null } }), 6740)].sort()).toEqual([
      'http://127.0.0.1:6740',
      'http://[::1]:6740',
      'http://devtool.example.dev',
      'http://devtool.example.dev:6731',
      'http://localhost:6740'
    ])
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
    const registry = new InstanceRegistry(folder, 4242)
    await registry.publish(instanceOf(4242))
    rmSync.mockClear()
    expect(() => {
      registry.close()
    }).not.toThrow()
    expect(rmSync).toHaveBeenCalled()
  })

  it('removes a file renamed into place after it closed', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    const rename = fs.rename.bind(fs)
    const renaming = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      registry.close()
      await fs.writeFile(from, 'written meanwhile')
      await rename(from, to)
    })
    try {
      await registry.publish(instanceOf(4242))
      expect(await files()).toEqual([])
    } finally {
      renaming.mockRestore()
    }
  })

  it('removes a temporary file left behind when it stops listing the process', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    await registry.publish(instanceOf(4242))
    await fs.writeFile(path.join(folder, '4242.json.tmp'), 'left behind')
    await registry.publish(null)
    expect(await files()).toEqual([])
  })

  it('leaves no temporary file when its file cannot be renamed into place', async () => {
    const registry = new InstanceRegistry(folder, 4242)
    const renaming = vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    try {
      await registry.publish(instanceOf(4242))
      expect(await files()).toEqual([])
    } finally {
      renaming.mockRestore()
    }
  })

  it('touches no file as it closes when no file of the process may exist', async () => {
    rmSync.mockClear()
    new InstanceRegistry(folder, 4242).close()
    expect(rmSync).not.toHaveBeenCalled()
    const unlisted = new InstanceRegistry(folder, 4242)
    await unlisted.publish(instanceOf(4242))
    await unlisted.publish(null)
    rmSync.mockClear()
    unlisted.close()
    expect(rmSync).not.toHaveBeenCalled()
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

  it.each([['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const)('stops listing a process ended by %s, which exits with code %i', async (signal, code) => {
    const { child, ended } = await runListed('wait')
    expect(await files()).toEqual([`${child.pid}.json`])
    child.kill(signal)
    expect(await ended).toEqual({ code, signal: null })
    expect(await files()).toEqual([])
  })

  it('leaves a stop signal to the listener the process already has, once', async () => {
    const { child, ended, output } = await runListed('handled')
    child.kill('SIGTERM')
    expect(await ended).toEqual({ code: 7, signal: null })
    expect(output().match(/handled/g)).toHaveLength(1)
    expect(await files()).toEqual([])
  })

  it('lets the commands of a scripts backend ignoring stop signals be killed as the process stops', async () => {
    const { child, ended } = await runListed('scripts')
    const sleeper = Number(await fs.readFile(path.join(path.dirname(folder), 'sleeper'), 'utf8'))
    child.kill('SIGTERM')
    expect(await ended).toEqual({ code: 143, signal: null })
    await vi.waitFor(() => {
      expect(() => process.kill(sleeper, 0)).toThrow()
    }, { timeout: 5000 })
    expect(await files()).toEqual([])
  }, 10_000)

  it('stops listing a process that exits, keeping its exit code', async () => {
    const { ended } = await runListed('exit')
    expect(await ended).toEqual({ code: 3, signal: null })
    expect(await files()).toEqual([])
  })

  it('prunes a missing folder without failing', async () => {
    await expect(new InstanceRegistry(folder, 4242).prune()).resolves.toBeUndefined()
  })
})

describe('listing of a running server', () => {
  /** A server applying configurations to a load balancer, as a test drives it. */
  interface OverlappingServer {
    /** The second configuration the server takes. */
    second: object
    /** The server. */
    server: DevtoolServer
    /** Applies the configuration the server holds. */
    apply: () => Promise<void>
    /** Reads the identity of the server. */
    identity: () => DevtoolIdentity | null
    /** Lets the recreation of the load balancer for the first configuration end. */
    releaseFirst: () => void
    /** The registry listing the server. */
    registry: InstanceRegistry
  }

  /**
   * Builds a server applying configurations to a load balancer that recreates its server slowly for the first one
   * and fails to reload the second one when asked.
   * @param failSecond Whether the load balancer fails to take the second configuration.
   * @returns The server and what drives it.
   */
  function overlappingServer (failSecond: boolean): OverlappingServer {
    const adt = { name: 'acme-devtool', displayName: 'Acme Devtool', exposeToDesktop: true, uiPath: undefined, host: 'initial.example.dev', ports: { server: 6730, loadBalancer: 6731, public: null } }
    const initial = { adt, loadBalancers: {} }
    const first = { adt: { ...adt, host: 'first.example.dev' }, loadBalancers: {} }
    const second = { adt: { ...adt, host: 'second.example.dev' }, loadBalancers: {} }
    let releaseFirst = (): void => undefined
    const firstRecreated = new Promise<void>(resolve => {
      releaseFirst = resolve
    })
    let firstToRecreate = false
    const registry = new InstanceRegistry(folder, 4242)
    const server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
      config: first,
      version: '1.2.0',
      commandStreams: [],
      http: { port: () => 6730, sendToWsConnections: async () => undefined },
      lb: {
        reload: async (config: object) => {
          if (config === second && failSecond) {
            throw new Error('certificate not readable')
          }
          firstToRecreate ||= config === first
          return config === first
        },
        recreate: async () => {
          if (firstToRecreate) {
            firstToRecreate = false
            await firstRecreated
          }
        }
      },
      serviceHeaders: {},
      configWrapper: { getForClient: () => ({}) },
      authSession: { publish: async () => undefined },
      gitPage: { refreshShown: () => undefined },
      _instances: registry,
      _startedAt: '2026-12-03T09:12:44.031Z',
      _servedConfig: initial,
      _applies: 0,
      _servedApply: 0
    })
    return {
      second,
      server,
      apply: (server as unknown as { applyConfig: () => Promise<void> }).applyConfig.bind(server),
      identity: () => (server as unknown as { identity: () => DevtoolIdentity | null }).identity(),
      releaseFirst,
      registry
    }
  }

  it('keeps the addresses of the latest configuration applied when an older application ends last', async () => {
    const { second, server, apply, identity, releaseFirst, registry } = overlappingServer(false)
    const older = apply()
    Object.assign(server, { config: second })
    await apply()
    expect(identity()).toMatchObject({ uiUrl: 'http://second.example.dev:6731' })
    releaseFirst()
    await older
    expect(identity()).toMatchObject({ uiUrl: 'http://second.example.dev:6731' })
    await registry.publish(null)
  })

  it('lists an older configuration applied after a newer one failed', async () => {
    const { second, server, apply, identity, releaseFirst, registry } = overlappingServer(true)
    const older = apply()
    Object.assign(server, { config: second })
    await expect(apply()).rejects.toThrow('certificate not readable')
    expect(identity()).toMatchObject({ uiUrl: 'http://initial.example.dev:6731' })
    releaseFirst()
    await older
    expect(identity()).toMatchObject({ uiUrl: 'http://first.example.dev:6731' })
    await registry.publish(null)
  })

  it('lists the interface addresses the load balancer serves, the previous ones while it fails to apply a configuration the interfaces still get', async () => {
    const adt = { name: 'acme-devtool', displayName: 'Acme Devtool', exposeToDesktop: true, uiPath: undefined, host: 'old.example.dev', ports: { server: 6730, loadBalancer: 6731, public: null } }
    const served = { adt, loadBalancers: {} }
    let failing = true
    const sent: string[] = []
    const registry = new InstanceRegistry(folder, 4242)
    const publish = vi.spyOn(registry, 'publish')
    const server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
      config: { adt: { ...adt, host: 'new.example.dev' }, loadBalancers: {} },
      version: '1.2.0',
      commandStreams: [],
      http: {
        port: () => 6730,
        sendToWsConnections: async (type: string) => {
          sent.push(type)
        }
      },
      lb: {
        reload: async () => {
          if (failing) {
            throw new Error('certificate not readable')
          }
          return false
        },
        recreate: async () => undefined
      },
      serviceHeaders: {},
      configWrapper: { getForClient: () => ({}) },
      authSession: { publish: async () => undefined },
      gitPage: { refreshShown: () => undefined },
      _instances: registry,
      _startedAt: '2026-12-03T09:12:44.031Z',
      _servedConfig: served,
      _applies: 0,
      _servedApply: 0
    })
    const apply = (server as unknown as { applyConfig: () => Promise<void> }).applyConfig.bind(server)
    const identity = (): DevtoolIdentity | null => (server as unknown as { identity: () => DevtoolIdentity | null }).identity()
    /**
     * Reads the file of the process once every change asked of the registry so far is written.
     * @returns What the file holds.
     */
    const listed = async (): Promise<unknown> => {
      await Promise.all(publish.mock.results.flatMap(result => result.type === 'return' ? [result.value] : []))
      return JSON.parse(await fs.readFile(path.join(folder, '4242.json'), 'utf8'))
    }

    await expect(apply()).rejects.toThrow('certificate not readable')
    expect(sent).toEqual(['config'])
    expect(identity()).toMatchObject({ uiUrl: 'http://old.example.dev:6731', localUrl: 'http://127.0.0.1:6730' })
    expect(await listed()).toMatchObject({ uiUrl: 'http://old.example.dev:6731' })

    failing = false
    await apply()
    expect(identity()).toMatchObject({ uiUrl: 'http://new.example.dev:6731' })
    expect(await listed()).toMatchObject({ uiUrl: 'http://new.example.dev:6731' })
  })

  it('follows exposeToDesktop and the port of the server, opening the interface server when it has one', async () => {
    const config = {
      adt: { name: 'acme-devtool', displayName: 'Acme Devtool', exposeToDesktop: true, uiPath: 'http://127.0.0.1:6731', host: null, ports: { server: 6730, loadBalancer: 6731, public: null } },
      loadBalancers: {}
    }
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
    expect(await listed()).toEqual({ format: 1, pid: process.pid, name: 'acme-devtool', displayName: 'Acme Devtool', version: '1.2.0', startedAt: '2026-12-03T09:12:44.031Z', serverPort: 6730, uiUrl: 'http://127.0.0.1:6731', localUrl: 'http://127.0.0.1:6731' })

    Object.assign(config.adt, { host: 'devtool.example.dev' })
    expect((server as unknown as { identity: () => DevtoolIdentity | null }).identity()).toMatchObject({ uiUrl: 'http://devtool.example.dev:6731', localUrl: 'http://127.0.0.1:6731' })
    Object.assign(config.adt, { host: null })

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
  it('answers who the devtool is on /devtool.json, and nothing while it is not listed', async () => {
    let identity: DevtoolIdentity | null = { format: 1, pid: 4242, name: 'acme-devtool', displayName: 'Acme Devtool', version: '1.2.0', startedAt: '2026-12-03T09:12:44.031Z', uiUrl: 'https://devtool.example.dev', localUrl: 'http://127.0.0.1:6730' }
    const listed = identity
    const context = { config: { adt: { ports: { server: 0 } } }, identity: () => identity } as unknown as ServerContextLike
    const http = DevtoolHttp.create(context)
    await http.listen()
    try {
      const response = await fetch(`http://127.0.0.1:${http.port()}/devtool.json?since=1`)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(await response.json()).toEqual(listed)

      identity = null
      const unlisted = await fetch(`http://127.0.0.1:${http.port()}/devtool.json`, { headers: { accept: 'text/html' } })
      expect(unlisted.status).toBe(404)
    } finally {
      await new Promise(resolve => {
        http.server.close(resolve)
      })
    }
  })
})

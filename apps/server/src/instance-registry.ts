import { rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { certificateDomainOf, loadBalancerAddress, logger, type RuntimeConfig, serviceUrl } from '@appsys-sas/devtool-shared'
import { LISTEN_ADDRESS } from './utils.js'

/** Version of the format of the instance files and of the identity of a running devtool. */
export const INSTANCE_FORMAT = 1

/** Path under which a running devtool tells who it is. */
export const IDENTITY_PATH = '/devtool.json'

const INSTANCE_FILE = /^(\d+)\.json(?:\.tmp)?$/

const NOTHING_TO_REMOVE = new Set(['ENOENT', 'ENOTDIR'])

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

const SIGNAL_EXIT_BASE = 128

/** The names of this machine browsers reach a server on it by, as URLs write them. */
const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]']

/** Who a running devtool is, and where its interface opens now. */
export interface DevtoolIdentity {
  format: typeof INSTANCE_FORMAT
  /** The process serving the devtool. */
  pid: number
  name: string
  displayName: string
  version: string
  /** When the server started, ISO 8601, telling apart two processes given the same pid. */
  startedAt: string
  /** The address opening the interface as a browser does, through the host of the devtool when it has one. */
  uiUrl: string
  /** The address opening the interface on this machine without the load balancer, when `uiUrl` does not load. */
  localUrl: string
}

/** A running devtool, as listed for the applications of this machine. */
export interface DevtoolInstance extends DevtoolIdentity {
  /** The port of the server, on `127.0.0.1`, answering `IDENTITY_PATH`. */
  serverPort: number
}

/**
 * Gives the folder listing the devtools running on this machine: `appsys/devtool/instances` in
 * `$XDG_STATE_HOME`, else in `~/.local/state`.
 * @param env The environment, `XDG_STATE_HOME` ignored unless absolute.
 * @param home The home folder.
 * @returns The absolute path of the folder.
 */
export function instancesFolder (env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const stateHome = env.XDG_STATE_HOME?.trim()
  const base = stateHome && path.isAbsolute(stateHome) ? stateHome : path.join(home, '.local', 'state')
  return path.join(base, 'appsys', 'devtool', 'instances')
}

/**
 * Gives the address opening the interface of a devtool on this machine without the load balancer.
 * @param uiPath The interface: a folder served by the server, or the URL of a server of its own.
 * @param serverPort The port of the server.
 * @returns The URL of the interface server, its origin and path only, else the address of the server.
 */
export function localUiUrlOf (uiPath: string | undefined, serverPort: number): string {
  const url = uiPath?.trim()
  if (url && /^https?:\/\//i.test(url) && URL.canParse(url)) {
    const { origin, pathname } = new URL(url)
    return pathname === '/' ? origin : `${origin}${pathname}`
  }
  return `http://${LISTEN_ADDRESS}:${serverPort}`
}

/**
 * Gives the address opening the interface of a devtool as a browser does: the host of the devtool through the
 * load balancer, when the devtool has a host its load balancer serves, else the address on this machine.
 * @param config The configuration the devtool runs with.
 * @param serverPort The port of the server.
 * @returns The URL of the interface.
 */
export function uiUrlOf (config: Pick<RuntimeConfig, 'adt' | 'loadBalancers'>, serverPort: number): string {
  const host = config.adt.host?.toLowerCase()
  const loadBalancer = loadBalancerAddress(config)
  if (host && (!loadBalancer.secure || certificateDomainOf(host, Object.keys(config.loadBalancers)) !== null)) {
    return serviceUrl(host, loadBalancer)
  }
  return localUiUrlOf(config.adt.uiPath, serverPort)
}

/**
 * Lists the origins of the pages of the interface of a devtool: the server and the URL of the interface on this
 * machine under each loopback name, and the host of the devtool through the load balancer, on each port browsers use.
 * @param config The configuration the devtool runs with.
 * @param serverPort The port of the server.
 * @returns The origins, as browsers send them.
 */
export function interfaceOrigins (config: Pick<RuntimeConfig, 'adt' | 'loadBalancers'>, serverPort: number): Set<string> {
  const origins = new Set<string>()
  for (const local of [`http://${LISTEN_ADDRESS}:${serverPort}`, localUiUrlOf(config.adt.uiPath, serverPort)]) {
    const url = new URL(local)
    origins.add(url.origin)
    if (LOOPBACK_NAMES.includes(url.hostname)) {
      for (const name of LOOPBACK_NAMES) {
        url.hostname = name
        origins.add(url.origin)
      }
    }
  }
  const host = config.adt.host?.toLowerCase()
  if (host) {
    const { secure } = loadBalancerAddress(config)
    for (const port of [config.adt.ports.public, config.adt.ports.loadBalancer, secure ? 443 : 80]) {
      if (port !== null) {
        origins.add(serviceUrl(host, { port, secure }))
      }
    }
  }
  return origins
}

/**
 * Removes a file, a missing file or folder counting as removed.
 * @param file The file.
 * @returns Resolves once the file is gone.
 */
async function removeFile (file: string): Promise<void> {
  await fs.rm(file, { force: true }).catch((error: unknown) => {
    if (!NOTHING_TO_REMOVE.has((error as NodeJS.ErrnoException).code ?? '')) {
      throw error
    }
  })
}

/**
 * Tells whether a process runs.
 * @param pid The process.
 * @returns True when it runs, even under another user.
 */
function isRunning (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Lists the running devtool in the instances folder, one file per process holding one line of JSON, each write replacing the file at once. */
export class InstanceRegistry {
  private readonly _folder: string

  private readonly _pid: number

  private readonly _file: string

  private _queue: Promise<void> = Promise.resolve()

  private _closed = false

  /** Whether a file of the process may exist, written or being written. */
  private _listed = false

  /**
   * Lists one process in a folder.
   * @param folder The instances folder.
   * @param pid The process listed.
   */
  constructor (folder: string = instancesFolder(), pid: number = process.pid) {
    this._folder = folder
    this._pid = pid
    this._file = path.join(folder, `${pid}.json`)
  }

  /**
   * Removes the files of the processes that no longer run, such as a devtool killed before it could remove its own.
   * @returns Resolves once done, never rejecting.
   */
  async prune (): Promise<void> {
    const names = await fs.readdir(this._folder).catch(() => [])
    await Promise.all(names.map(async name => {
      const pid = Number(INSTANCE_FILE.exec(name)?.[1])
      if (!pid || pid === this._pid || isRunning(pid)) {
        return
      }
      await fs.rm(path.join(this._folder, name), { force: true }).catch((error: unknown) => {
        logger.warn('Server', 'Instances', `${name} not removed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }))
  }

  /**
   * Lists the process, or stops listing it, after the previous change.
   * @param instance The devtool, null to stop listing it.
   * @returns Resolves once the change is written, never rejecting.
   */
  publish (instance: DevtoolInstance | null): Promise<void> {
    this._queue = this._queue
      .then(async () => {
        if (this._closed) {
          return
        }
        if (instance) {
          this._listed = true
          await this.write(instance)
        } else {
          await removeFile(this._file)
          await removeFile(`${this._file}.tmp`)
          this._listed = false
        }
      })
      .catch((error: unknown) => {
        logger.warn('Server', 'Instances', `${this._file} not ${instance ? 'written' : 'removed'}: ${error instanceof Error ? error.message : String(error)}`)
      })
    return this._queue
  }

  /**
   * Stops listing the process for good when it exits, and as soon as a stop signal reaches it, before the other
   * listeners of the signal: the process then exits with the code of the signal, running its exit listeners,
   * unless something else handles the signal.
   */
  closeOnExit (): void {
    process.once('exit', () => {
      this.close()
    })
    for (const signal of STOP_SIGNALS) {
      process.prependOnceListener(signal, () => {
        this.close()
        if (process.listenerCount(signal) === 0) {
          process.exit(SIGNAL_EXIT_BASE + os.constants.signals[signal])
        }
      })
    }
  }

  /**
   * Stops listing the process for good, at once, as when it exits, never throwing.
   */
  close (): void {
    this._closed = true
    this.removeNow()
  }

  /**
   * Removes the file of the process at once, never throwing, touching nothing when no file of it may exist.
   */
  private removeNow (): void {
    if (!this._listed) {
      return
    }
    for (const file of [this._file, `${this._file}.tmp`]) {
      try {
        rmSync(file, { force: true })
      } catch {
        // An exiting process has no one left to report to; readers check the pid of a file left behind.
      }
    }
  }

  /**
   * Writes the file of the process through a temporary file renamed over it, the temporary file removed when
   * a step fails, and the file removed again when the registry closed meanwhile.
   * @param instance The devtool.
   */
  private async write (instance: DevtoolInstance): Promise<void> {
    const temporary = `${this._file}.tmp`
    try {
      await fs.mkdir(this._folder, { recursive: true })
      await fs.writeFile(temporary, `${JSON.stringify(instance)}\n`)
      await fs.rename(temporary, this._file)
    } catch (error) {
      await removeFile(temporary)
      throw error
    } finally {
      if (this._closed) {
        this.removeNow()
      }
    }
  }
}

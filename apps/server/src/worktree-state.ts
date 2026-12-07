import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { withFileLock } from '@appsys-sas/devtool-environment'
import { logger } from '@appsys-sas/devtool-shared'

/** The ports the worktrees of the repositories hold, by repository, worktree folder and `<project>:<name>`. */
export type WorktreePorts = Record<string, Record<string, Record<string, number>>>

/** A worktree serving the shared hosts of a service. */
export interface ServingWorktree {
  /** The repository of the worktree, its folder shared by every worktree. */
  repository: string
  /** The folder of the worktree. */
  worktree: string
}

/** A change of the worktree serving the shared hosts of a service. */
export interface ServingChange {
  /** The worktree serving the service before, null for none. */
  previous: ServingWorktree | null
  /** Names this change among those of the service, until the next one. */
  revision: string
}

/** What the devtool keeps about the worktrees between two runs. */
interface StoredState {
  ports: WorktreePorts
  /** The worktree serving the shared hosts of each service, by key of the service of the sections themselves. */
  servedBy: Record<string, ServingWorktree>
  /** The revision of the last change of the worktree serving each service, giving the hosts back included. */
  revisions: Record<string, string>
}

/**
 * Gives a state holding nothing.
 * @returns The state.
 */
function emptyState (): StoredState {
  return { ports: {}, servedBy: {}, revisions: {} }
}

/** A port a worktree asks for. */
export interface PortRequest {
  repository: string
  worktree: string
  /** `<project>:<name>`. */
  key: string
}

/** A range of ports, both ends included. */
export interface PortRange {
  from: number
  to: number
}

/** How long a change waits for the lock another process holds. */
const LOCK_WAIT_MS = 5000

/** The addresses a port must be free on: every interface and the loopback, in IPv6 and IPv4. */
const PROBED_HOSTS = ['::', '0.0.0.0', '127.0.0.1', '::1']
/** The failures telling an address does not exist on this machine, rather than a port in use. */
const MISSING_ADDRESS = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT'])

/**
 * Tells whether a port is free on one address, by listening on it for an instant.
 * @param port The port.
 * @param host The address.
 * @returns True when nothing listens on it, or the address does not exist here.
 */
async function freeOn (port: number, host: string): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer()
    server.once('error', (error: NodeJS.ErrnoException) => resolve(MISSING_ADDRESS.has(error.code ?? '')))
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)))
  })
}

/**
 * Tells whether a port is free on every address of this machine.
 * @param port The port.
 * @returns True when nothing listens on it.
 */
export async function isPortFree (port: number): Promise<boolean> {
  for (const host of PROBED_HOSTS) {
    if (!(await freeOn(port, host))) {
      return false
    }
  }
  return true
}

/**
 * What the devtool keeps about the worktrees between two runs, in a file of its configuration folder: the ports
 * given to them and the worktree serving the shared hosts of each service. The file is the only state: each change
 * reads it again while holding a lock file shared with the other processes using the folder, then writes it through
 * a temporary file renamed over it, and fails when it cannot be written or the lock stays held.
 */
export class WorktreeState {
  private readonly _file: string | null
  private readonly _writable: boolean
  private readonly _isPortFree: (port: number) => Promise<boolean>
  private readonly _lockWaitMs: number
  /** The state of an instance keeping no file. */
  private _memory: StoredState = emptyState()
  private _queue: Promise<unknown> = Promise.resolve()
  /** Whether the file could not be parsed last time, its warning given once. */
  private _unparsable = false

  /**
   * @param file The file keeping the state, null to keep it in memory only.
   * @param writable Whether ports may be given and the file written, false to only read what another process gave.
   * @param portFree Tells whether a port is free.
   * @param lockWaitMs How long a change waits for the lock another process holds.
   */
  constructor (file: string | null, writable = true, portFree: (port: number) => Promise<boolean> = isPortFree, lockWaitMs = LOCK_WAIT_MS) {
    this._file = file
    this._writable = writable
    this._isPortFree = portFree
    this._lockWaitMs = lockWaitMs
  }

  /**
   * Gives the ports of the worktrees asking for them, giving a free port of the range to each request that has
   * none, and forgets the ports and services of the worktrees of the repositories listed that are gone.
   * @param range The ports given to worktrees.
   * @param live The worktrees of each repository listed, those of the other repositories kept as they are.
   * @param requests The ports asked for.
   * @param reserved Ports never given, such as those of the sections themselves.
   * @returns The ports, a request left without one when the range is full or the state is read only.
   * @throws When the file cannot be read or written, or another process holds its lock.
   */
  async allocate (range: PortRange, live: Map<string, Set<string>>, requests: PortRequest[], reserved: Set<number>): Promise<WorktreePorts> {
    if (!this._writable) {
      return this.ports()
    }
    return this.change(async state => {
      const ports = forgetGone(state, live)
      for (const [repository, worktrees] of Object.entries(ports)) {
        if (!live.has(repository)) {
          continue
        }
        for (const keys of Object.values(worktrees)) {
          for (const [key, port] of Object.entries(keys)) {
            if (reserved.has(port) || port < range.from || port > range.to) {
              delete keys[key]
            }
          }
        }
      }
      const used = new Set([...reserved, ...Object.values(ports).flatMap(worktrees => Object.values(worktrees).flatMap(keys => Object.values(keys)))])
      let next = range.from
      for (const request of requests) {
        if (ports[request.repository]?.[request.worktree]?.[request.key] !== undefined) {
          continue
        }
        for (; next <= range.to; next++) {
          if (!used.has(next) && await this._isPortFree(next)) {
            break
          }
        }
        if (next > range.to) {
          break
        }
        ((ports[request.repository] ??= {})[request.worktree] ??= {})[request.key] = next
        used.add(next)
      }
      state.ports = ports
      return structuredClone(ports)
    })
  }

  /**
   * Gives the ports the file holds, without giving any.
   * @returns The ports, by repository, worktree folder and `<project>:<name>`.
   * @throws When the file cannot be read.
   */
  async ports (): Promise<WorktreePorts> {
    return structuredClone((await this.load()).ports)
  }

  /**
   * Gives the worktree serving the shared hosts of each service.
   * @returns The worktrees, by key of the service of the sections themselves.
   * @throws When the file cannot be read.
   */
  async servedBy (): Promise<Record<string, ServingWorktree>> {
    return structuredClone((await this.load()).servedBy)
  }

  /**
   * Makes a worktree serve the shared hosts of a service, or gives them back to the sections themselves.
   * @param service The key of the service of the sections themselves.
   * @param serving The worktree, null to give the hosts back.
   * @param after When given, the change is made only while the last change of the service is the one of this revision.
   * @returns The change, null when it was not made as another change of the service came after the revision given.
   * @throws When the file cannot be read or written, or another process holds its lock.
   */
  async serve (service: string, serving: ServingWorktree | null, after?: string): Promise<ServingChange | null> {
    return this.change(state => {
      if (after !== undefined && state.revisions[service] !== after) {
        return null
      }
      const previous = state.servedBy[service] as ServingWorktree | undefined ?? null
      if (serving) {
        state.servedBy[service] = serving
      } else {
        delete state.servedBy[service]
      }
      const revision = randomUUID()
      state.revisions[service] = revision
      return { previous, revision }
    })
  }

  /**
   * Gives back to the sections themselves, in one change ordered after those asked before it, the shared hosts of
   * every service a worktree serves.
   * @param serves Tells whether a worktree serving a service is the one whose hosts are given back.
   * @returns Each change made, with the service it was made for.
   * @throws When the file cannot be read or written, or another process holds its lock.
   */
  async giveBack (serves: (serving: ServingWorktree) => boolean): Promise<(ServingChange & { service: string })[]> {
    return this.change(state => Object.entries(state.servedBy).filter(([, serving]) => serves(serving)).map(([service, previous]) => {
      delete state.servedBy[service]
      const revision = randomUUID()
      state.revisions[service] = revision
      return { service, previous, revision }
    }))
  }

  /**
   * Changes the state after the changes asked before it, whether they failed or not: reads it while holding the
   * lock of the file, changes it, then writes it when it changed.
   * @param step Changes the state in place.
   * @returns What the step returns.
   * @throws When the file cannot be read or written, or another process holds its lock.
   */
  private async change<T> (step: (state: StoredState) => T | Promise<T>): Promise<T> {
    const run = (): Promise<T> => {
      const apply = async (): Promise<T> => {
        const state = await this.load()
        const before = JSON.stringify(state)
        const result = await step(state)
        if (JSON.stringify(state) !== before) {
          await this.save(state)
        }
        return result
      }
      return this._file ? withFileLock(`${this._file}.lock`, this._file, apply, this._lockWaitMs) : apply()
    }
    const result = this._queue.then(run, run)
    this._queue = result.catch(() => undefined)
    return result
  }

  /**
   * Reads the state from the file, a missing file giving an empty state and a file that does not parse an empty
   * state too, logged once, as the next change writes it again.
   * @returns The state.
   * @throws When the file cannot be read.
   */
  private async load (): Promise<StoredState> {
    if (!this._file) {
      return structuredClone(this._memory)
    }
    let text: string
    try {
      text = await fs.readFile(this._file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyState()
      }
      throw new Error(`${this._file} cannot be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    try {
      const raw = JSON.parse(text) as Record<string, unknown>
      this._unparsable = false
      return {
        ports: isRecord(raw.ports) ? raw.ports as WorktreePorts : {},
        servedBy: isRecord(raw.servedBy) ? raw.servedBy as Record<string, ServingWorktree> : {},
        revisions: isRecord(raw.revisions) ? raw.revisions as Record<string, string> : {}
      }
    } catch (error) {
      if (!this._unparsable) {
        logger.warn('Server', 'Worktrees', `${this._file} is not JSON, its ports and served hosts are given again: ${error instanceof Error ? error.message : String(error)}`)
      }
      this._unparsable = true
      return emptyState()
    }
  }

  /**
   * Writes the state to the file through a temporary file of this process renamed over it.
   * @param state The state.
   * @throws When the file cannot be written, left as it was.
   */
  private async save (state: StoredState): Promise<void> {
    if (!this._file) {
      this._memory = state
      return
    }
    const temporary = `${this._file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.mkdir(path.dirname(this._file), { recursive: true })
      await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`)
      await fs.rename(temporary, this._file)
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined)
      throw new Error(`${this._file} cannot be written: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
}

/**
 * Forgets the ports and services of the worktrees that are gone, among the repositories listed.
 * @param state The state, its services changed in place.
 * @param live The worktrees of each repository listed.
 * @returns The ports kept.
 */
function forgetGone (state: StoredState, live: Map<string, Set<string>>): WorktreePorts {
  const isGone = (repository: string, worktree: string): boolean => live.has(repository) && !live.get(repository)!.has(worktree)
  for (const [service, serving] of Object.entries(state.servedBy)) {
    if (isGone(serving.repository, serving.worktree)) {
      delete state.servedBy[service]
    }
  }
  const kept: WorktreePorts = {}
  for (const [repository, worktrees] of Object.entries(state.ports)) {
    const live = Object.entries(worktrees).filter(([worktree]) => !isGone(repository, worktree))
    if (live.length) {
      kept[repository] = Object.fromEntries(live)
    }
  }
  return kept
}

/**
 * Tells whether a value is a plain map.
 * @param value The value.
 * @returns True for an object that is not a list.
 */
function isRecord (value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

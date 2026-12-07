import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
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

/** What the devtool keeps about the worktrees between two runs. */
interface StoredState {
  ports: WorktreePorts
  /** The worktree serving the shared hosts of each service, by key of the service of the sections themselves. */
  servedBy: Record<string, ServingWorktree>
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

/** How long a step waits for the lock another process holds. */
const LOCK_WAIT_MS = 5000
/** How long a step waits between two tries of the lock. */
const LOCK_RETRY_MS = 50
/** The age past which a lock is left by a process that stopped, longer than any step takes. */
const LOCK_STALE_MS = 30_000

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
 * given to them and the worktree serving the shared hosts of each service. Every change goes through one queue,
 * and is written to a temporary file renamed over the file.
 */
export class WorktreeState {
  private readonly _file: string | null
  private readonly _writable: boolean
  private readonly _isPortFree: (port: number) => Promise<boolean>
  private _state: StoredState | null = null
  private _queue: Promise<unknown> = Promise.resolve()
  /** Whether the file could not be read last time, its warning given once. */
  private _unreadable = false
  /** Whether the state in memory holds a change the file misses, its last write having failed. */
  private _unsaved = false

  /**
   * @param file The file keeping the state, null to keep it in memory only.
   * @param writable Whether ports may be given and the file written, false to only read what another process gave.
   * @param portFree Tells whether a port is free.
   */
  constructor (file: string | null, writable = true, portFree: (port: number) => Promise<boolean> = isPortFree) {
    this._file = file
    this._writable = writable
    this._isPortFree = portFree
  }

  /**
   * Gives the ports of the worktrees asking for them, giving a free port of the range to each request that has
   * none, and forgets the ports and services of the worktrees of the repositories listed that are gone.
   * @param range The ports given to worktrees.
   * @param live The worktrees of each repository listed, those of the other repositories kept as they are.
   * @param requests The ports asked for.
   * @param reserved Ports never given, such as those of the sections themselves.
   * @returns The ports, a request left without one when the range is full or the state is read only.
   */
  async allocate (range: PortRange, live: Map<string, Set<string>>, requests: PortRequest[], reserved: Set<number>): Promise<WorktreePorts> {
    return this.serialize(async () => {
      const state = await this.load()
      const before = JSON.stringify(state)
      const ports = forgetGone(state, live)
      for (const [repository, worktrees] of Object.entries(ports)) {
        if (!live.has(repository)) {
          continue
        }
        for (const keys of Object.values(worktrees)) {
          for (const [key, port] of Object.entries(keys)) {
            if (this._writable && (reserved.has(port) || port < range.from || port > range.to)) {
              delete keys[key]
            }
          }
        }
      }
      const used = new Set([...reserved, ...Object.values(ports).flatMap(worktrees => Object.values(worktrees).flatMap(keys => Object.values(keys)))])
      let next = range.from
      for (const request of requests) {
        const held = ports[request.repository]?.[request.worktree]?.[request.key] as number | undefined
        if (held !== undefined || !this._writable) {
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
      if (JSON.stringify(state) !== before) {
        await this.save(state)
      }
      return structuredClone(ports)
    })
  }

  /**
   * Gives the worktree serving the shared hosts of each service.
   * @returns The worktrees, by key of the service of the sections themselves.
   */
  async servedBy (): Promise<Record<string, ServingWorktree>> {
    return this.serialize(async () => structuredClone((await this.load()).servedBy))
  }

  /**
   * Makes a worktree serve the shared hosts of a service, or gives them back to the sections themselves.
   * @param service The key of the service of the sections themselves.
   * @param serving The worktree, null to give the hosts back.
   */
  async serve (service: string, serving: ServingWorktree | null): Promise<void> {
    return this.serialize(async () => {
      const state = await this.load()
      if (serving) {
        state.servedBy[service] = serving
      } else {
        delete state.servedBy[service]
      }
      await this.save(state)
    })
  }

  /**
   * Runs a step after the steps called before it, whether they failed or not, holding the lock of the file.
   * @param step The step.
   * @returns What the step returns.
   */
  private async serialize<T> (step: () => Promise<T>): Promise<T> {
    const locked = async (): Promise<T> => this.locked(step)
    const run = this._queue.then(locked, locked)
    this._queue = run.catch(() => undefined)
    return run
  }

  /**
   * Runs a step holding a lock file next to the file, so that another process sharing the configuration folder
   * reads and writes it only between two steps of this one. A lock older than a step can take is left by a process
   * that stopped and is taken over; a lock that cannot be made, or still held after a few seconds, is logged and the
   * step runs without it. The lock is removed afterwards only while it is still the one this step made.
   * @param step The step.
   * @returns What the step returns.
   */
  private async locked<T> (step: () => Promise<T>): Promise<T> {
    if (!this._file || !this._writable) {
      return step()
    }
    const lock = `${this._file}.lock`
    const token = `${process.pid} ${randomUUID()}\n`
    const deadline = Date.now() + LOCK_WAIT_MS
    const unlocked = async (error: unknown): Promise<T> => {
      logger.warn('Server', 'Worktrees', `${lock} cannot be taken, the ports are given without it: ${error instanceof Error ? error.message : String(error)}`)
      return step()
    }
    try {
      await fs.mkdir(path.dirname(lock), { recursive: true })
    } catch (error) {
      return unlocked(error)
    }
    for (;;) {
      try {
        await fs.writeFile(lock, token, { flag: 'wx' })
        break
      } catch (error) {
        const held = (error as NodeJS.ErrnoException).code === 'EEXIST' ? await readLock(lock) : undefined
        if (held && Date.now() - held.mtimeMs > LOCK_STALE_MS) {
          await removeStaleLock(lock, held.content)
        } else if (held === undefined || Date.now() > deadline) {
          return unlocked(error)
        } else if (held) {
          await delay(LOCK_RETRY_MS)
        }
      }
    }
    try {
      return await step()
    } finally {
      if ((await fs.readFile(lock, 'utf8').catch(() => null)) === token) {
        await fs.rm(lock, { force: true }).catch(() => undefined)
      }
    }
  }

  /**
   * Reads the state from the file at every step, so that another process sharing the configuration folder sees the
   * ports given by the other; a file missing or unreadable giving the state of this process, empty at first.
   * @returns The state.
   */
  private async load (): Promise<StoredState> {
    const kept = structuredClone(this._state ?? { ports: {}, servedBy: {} })
    if (!this._file || this._unsaved) {
      return kept
    }
    try {
      const raw = JSON.parse(await fs.readFile(this._file, 'utf8')) as Record<string, unknown>
      this._state = { ports: isRecord(raw.ports) ? raw.ports as WorktreePorts : {}, servedBy: isRecord(raw.servedBy) ? raw.servedBy as Record<string, ServingWorktree> : {} }
      return structuredClone(this._state)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !this._unreadable) {
        logger.warn('Server', 'Worktrees', `${this._file} cannot be read, the ports of this run are kept: ${error instanceof Error ? error.message : String(error)}`)
      }
      this._unreadable = (error as NodeJS.ErrnoException).code !== 'ENOENT'
      return kept
    }
  }

  /**
   * Writes the state to the file through a temporary file of this process renamed over it. A failure is logged and
   * the state kept in memory, read instead of the file until a later write succeeds, so a change made is never undone
   * by reading the file as it was.
   * @param state The state.
   */
  private async save (state: StoredState): Promise<void> {
    this._state = state
    if (!this._file || !this._writable) {
      return
    }
    const temporary = `${this._file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.mkdir(path.dirname(this._file), { recursive: true })
      await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`)
      await fs.rename(temporary, this._file)
      this._unsaved = false
    } catch (error) {
      this._unsaved = true
      await fs.rm(temporary, { force: true }).catch(() => undefined)
      logger.warn('Server', 'Worktrees', `${this._file} cannot be written, the change is kept for this run: ${error instanceof Error ? error.message : String(error)}`)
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
 * Reads a lock file another process holds.
 * @param lock The lock file.
 * @returns Its content and when it was made, null once it is gone.
 */
async function readLock (lock: string): Promise<{ content: string, mtimeMs: number } | null> {
  try {
    const [stat, content] = await Promise.all([fs.stat(lock), fs.readFile(lock, 'utf8')])
    return { content, mtimeMs: stat.mtimeMs }
  } catch {
    return null
  }
}

/**
 * Removes a lock file left by a process that stopped, unless another process replaced it since it was read: the lock
 * is moved aside first, then put back when it is not the one read.
 * @param lock The lock file.
 * @param content The content of the lock read as left by a process that stopped.
 */
export async function removeStaleLock (lock: string, content: string): Promise<void> {
  const aside = `${lock}.${randomUUID()}.stale`
  if (!await fs.rename(lock, aside).then(() => true, () => false)) {
    return
  }
  if ((await fs.readFile(aside, 'utf8').catch(() => null)) !== content) {
    await fs.link(aside, lock).catch(() => undefined)
  }
  await fs.rm(aside, { force: true }).catch(() => undefined)
}

/**
 * Tells whether a value is a plain map.
 * @param value The value.
 * @returns True for an object that is not a list.
 */
function isRecord (value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

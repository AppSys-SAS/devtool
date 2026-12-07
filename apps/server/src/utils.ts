import { realpathSync } from 'node:fs'
import type { Server, Socket } from 'node:net'
import path from 'node:path'

/** Address the server listens on, so only this machine reaches it. */
export const LISTEN_ADDRESS = '127.0.0.1'

/**
 * Tells whether a path is a folder or lies under it, a name starting with two dots being one of its own.
 * @param folder The folder.
 * @param target The path.
 * @returns True when the path is the folder or under it.
 */
export function isInFolder (folder: string, target: string): boolean {
  const relative = path.relative(folder, target)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/**
 * Gives the real path of a folder, the links leading to it followed, or the path itself when it cannot be read.
 * @param folder The folder.
 * @returns Its real path.
 */
export function realPathOf (folder: string): string {
  try {
    return realpathSync(folder)
  } catch {
    return folder
  }
}

/**
 * Starts a server listening on a port of an address.
 * @param server The server.
 * @param port The port.
 * @param host The address.
 * @returns Resolves once the server listens, rejects when it cannot.
 */
export async function startListening (server: Server, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    try {
      server.listen(port, host, () => {
        server.off('error', reject)
        resolve()
      })
    } catch (error) {
      server.off('error', reject)
      throw error
    }
  })
}

/** The connections still open on each server given to {@link trackConnections}. */
const openConnections = new WeakMap<Server, Set<Socket>>()

/**
 * Keeps the connections a server accepts, so that {@link closeAtOnce} can end them.
 * @template T The type of the server.
 * @param server The server.
 * @returns The same server.
 */
export function trackConnections<T extends Server> (server: T): T {
  const connections = new Set<Socket>()
  openConnections.set(server, connections)
  server.on('connection', (socket: Socket) => {
    connections.add(socket)
    socket.once('close', () => connections.delete(socket))
  })
  return server
}

/**
 * Closes a server without waiting for its clients: it stops accepting connections and ends those still open
 * that {@link trackConnections} kept.
 * @param server The server.
 * @returns Resolves once the server is closed.
 */
export async function closeAtOnce (server: Server): Promise<void> {
  const closed = new Promise<void>(resolve => {
    server.close(() => resolve())
  })
  for (const socket of openConnections.get(server) ?? []) {
    socket.destroy()
  }
  await closed
}

export function isObject (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Merges objects into a target, from left to right: nested objects are merged key by key, any
 * other value replaces the target one. Sources that are not objects and `__proto__` keys are ignored.
 * @param target The object to merge into, left untouched when it is not an object.
 * @param sources The objects to merge.
 * @returns The target.
 */
export function mergeDeep (target: Record<string, unknown>, ...sources: Record<string, unknown>[]): Record<string, unknown> {
  if (!isObject(target)) {
    return target
  }

  for (const source of sources) {
    if (!isObject(source)) {
      continue
    }

    for (const [key, value] of Object.entries(source)) {
      if (key !== '__proto__') {
        target[key] = isObject(value) ? mergeDeep(toRecord(target[key]), value) : value
      }
    }
  }

  return target
}

export function toRecord (value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {}
}

export function toStringRecord (value: unknown): Record<string, string> | null {
  const readRecord = (record: Record<string, unknown>, output: Record<string, string>): boolean => {
    for (const [key, item] of Object.entries(record)) {
      if (typeof item !== 'string') {
        return false
      }
      output[key] = item
    }
    return true
  }

  if (isObject(value)) {
    const output: Record<string, string> = {}
    if (!readRecord(value, output)) {
      return null
    }
    return output
  }

  if (Array.isArray(value)) {
    const output: Record<string, string> = {}
    for (const item of value) {
      if (!isObject(item)) {
        return null
      }
      if (!readRecord(item, output)) {
        return null
      }
    }
    return output
  }

  return null
}

export function toStringArray (value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    return null
  }
  return value as string[]
}

export function toCommandArgsArray (value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null
  }

  const args: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      args.push(item)
      continue
    }

    if (typeof item === 'number' && Number.isFinite(item)) {
      args.push(String(item))
      continue
    }

    return null
  }

  return args
}

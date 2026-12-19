import http from 'node:http'
import net from 'node:net'
import { logger } from '@appsys-sas/devtool-shared'
import { type AuthReader, CommandSecrets, findInvalidValueBlocks, readsSignedInDeveloper, textAroundValueBlocks, valueReadFailure } from './command-automation.js'
import { runValueCommand } from './environment.js'

/** How long a value that could not be read is left out before a request reads it again. */
export const SERVICE_HEADERS_RETRY_MS = 30_000

/** What a service adds to the requests it forwards: headers or cookies. */
export type ServiceHeaderKind = 'header' | 'cookie'

/** A header or a cookie a service adds to the requests it forwards, its value blocks not read yet. */
export interface ServiceHeaderEntry {
  /** Names the entry in warnings. */
  setting: string
  /** Its name, lower case for a header. */
  name: string
  text: string
}

/** The headers and cookies a service adds to the requests it forwards, their value blocks not read yet. */
export interface DeclaredServiceHeaders {
  /** The folder of the project declaring the service, where the value blocks are read. */
  folder: string
  /** The 1Password account the references are read from, null for the default one. */
  opAccount: string | null
  headers: ServiceHeaderEntry[]
  cookies: ServiceHeaderEntry[]
}

/** The headers and cookies a service adds to the requests it forwards, their value blocks read. */
export interface ServiceHeaders {
  /** Whether a failed value should be refreshed in the background. */
  retry?: boolean
  /** Headers set on every request, by lower-case name. */
  headers: Record<string, string>
  /** Cookies merged into the `Cookie` header of every request, by name. */
  cookies: Record<string, string>
}

/** Reads the headers and cookies a service adds to the requests it forwards. */
export interface ServiceHeadersReader {
  /** Fully literal values that can be installed with the routing table. */
  readonly literal?: ServiceHeaders
  /**
   * Gives what the service adds to a request.
   * @returns The headers and cookies, without the values that cannot be read.
   */
  read(): Promise<ServiceHeaders>
  /**
   * Forgets the values read, the next request reading them again.
   */
  forget(): void
}

/** Adds a warning to the configuration, never quoting a value. */
export type ServiceHeadersWarn = (setting: string, message: string) => void

/** The headers and cookies of a service, their value blocks not read yet. */
interface ServiceHeaderEntries {
  headers: ServiceHeaderEntry[]
  cookies: ServiceHeaderEntry[]
}

/** A read of the headers and cookies of a service. */
interface ServiceHeadersRead {
  values: ServiceHeaders
  /** The settings of the values that could not be read. */
  failed: string[]
}

/** A read of the values a service reads once, shared by its requests. */
interface StoredRead {
  read: Promise<ServiceHeadersRead>
  /** When the read failed for a value, null while it runs or once it succeeded. */
  failedAt: number | null
}

/** Headers describing the connection or the body of a request, which the load balancer writes itself. */
const CONNECTION_HEADER_NAMES = new Set(['host', 'connection', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'http2-settings'])

/**
 * Tells why a header or a cookie may not be added to the requests a service forwards, by its name.
 * @param name The name of the header or the cookie.
 * @param kind Whether it names a header or a cookie.
 * @returns The problem, null when the name is accepted.
 */
export function serviceHeaderNameProblem (name: string, kind: ServiceHeaderKind): string | null {
  try {
    http.validateHeaderName(name)
  } catch {
    return `is not a valid ${kind} name`
  }
  const lower = name.toLowerCase()
  if (kind === 'header' && lower === 'cookie') {
    return 'must be given with cookies: { <name>: <value> }'
  }
  if (kind === 'header' && (CONNECTION_HEADER_NAMES.has(lower) || lower.startsWith('proxy-'))) {
    return 'cannot be set, the load balancer writes it'
  }
  return null
}

/**
 * Tells whether a target is reached unencrypted on another machine, where what a service adds to its
 * requests could be read on the network: a target in `http://` whose host is neither `localhost` nor a
 * loopback address (127.0.0.0/8, ::1).
 * @param target The URL of the target.
 * @returns Whether the target is reached in plain HTTP on another machine.
 */
export function exposesServiceHeaders (target: string): boolean {
  const url = new URL(target)
  if (url.protocol === 'https:') {
    return false
  }
  const host = url.hostname
  return !(host === 'localhost' || host === '[::1]' || (net.isIPv4(host) && host.startsWith('127.')))
}

/**
 * Tells why a value may not be sent as a header or a cookie, never quoting it.
 * @param value The value.
 * @param kind Whether it is the value of a header or of a cookie.
 * @returns The problem, null when the value is accepted.
 */
function serviceHeaderValueProblem (value: string, kind: ServiceHeaderKind): string | null {
  try {
    http.validateHeaderValue('value', value)
  } catch {
    return `holds a character a ${kind} cannot carry, such as a line break`
  }
  return kind === 'cookie' && /[;,\s]/.test(value) ? 'holds a ;, a comma or a space, which a cookie cannot carry' : null
}

/**
 * Tells why the text of a header or a cookie a service adds is invalid, the text inside its value blocks
 * checked once read, never quoting it.
 * @param text The raw text.
 * @param kind Whether it is the text of a header or of a cookie.
 * @returns The problem, null when the text is accepted.
 */
export function serviceHeaderTextProblem (text: unknown, kind: ServiceHeaderKind): string | null {
  if (typeof text !== 'string') {
    return 'must be a text'
  }
  if (findInvalidValueBlocks(text).length) {
    return 'holds an unknown value block, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}'
  }
  return serviceHeaderValueProblem(textAroundValueBlocks(text), kind)
}

/**
 * Tells whether a text holds value blocks.
 * @param text The text.
 * @returns True when it holds one.
 */
function holdsValueBlocks (text: string): boolean {
  return textAroundValueBlocks(text) !== text
}

/**
 * Keeps the entries of headers and cookies passing a test.
 * @param entries The entries.
 * @param keep Tells whether an entry is kept.
 * @returns The entries kept.
 */
function entriesWhere (entries: ServiceHeaderEntries, keep: (entry: ServiceHeaderEntry) => boolean): ServiceHeaderEntries {
  return { headers: entries.headers.filter(keep), cookies: entries.cookies.filter(keep) }
}

/**
 * The headers and cookies of a service, their value blocks read when a request needs them, never when the
 * configuration is applied: the values reading the signed-in developer on every request, the others once,
 * the read shared by the requests until forgotten. A value that cannot be read is left out, then read again
 * by the first request {@link SERVICE_HEADERS_RETRY_MS} later.
 */
export class ServiceHeadersSource implements ServiceHeadersReader {
  readonly literal?: ServiceHeaders
  /** The values read once, shared by the requests. */
  private readonly _stable: ServiceHeaderEntries

  /** The values read on every request, those reading the signed-in developer. */
  private readonly _live: ServiceHeaderEntries

  /** The read of the values read once, null before the first request or once forgotten. */
  private _stored: StoredRead | null = null

  /** When each value read on every request last failed, by setting. */
  private readonly _liveFailures = new Map<string, number>()

  /** Counts the times the values were forgotten, telling a read started before the last time. */
  private _liveGeneration = 0

  /**
   * @param _declared The headers and cookies of the service.
   * @param _readAuth Reads the values of the signed-in developer, null to leave out at once the values holding value blocks.
   * @param _warn Adds a warning to the configuration.
   */
  constructor (
    private readonly _declared: DeclaredServiceHeaders,
    private readonly _readAuth: AuthReader | null,
    private readonly _warn: ServiceHeadersWarn
  ) {
    const kept = entriesWhere(_declared, entry => {
      if (_readAuth || !holdsValueBlocks(entry.text)) {
        return true
      }
      _warn(entry.setting, 'is left out, the load balancer running on its own reads no value block')
      return false
    })
    this._stable = entriesWhere(kept, entry => !readsSignedInDeveloper(entry.text))
    this._live = entriesWhere(kept, entry => readsSignedInDeveloper(entry.text))
    if (![...kept.headers, ...kept.cookies].some(entry => holdsValueBlocks(entry.text))) {
      this.literal = {
        headers: Object.fromEntries(kept.headers.map(entry => [entry.name, entry.text])),
        cookies: Object.fromEntries(kept.cookies.map(entry => [entry.name, entry.text]))
      }
    }
  }

  /**
   * Gives what the service adds to a request, reading the values it needs.
   * @returns The headers and cookies, without the values that cannot be read.
   */
  async read (): Promise<ServiceHeaders> {
    const [stable, live] = await Promise.all([this.stableValues(), this.liveValues()])
    const values: ServiceHeaders = { headers: { ...stable.headers, ...live.headers }, cookies: { ...stable.cookies, ...live.cookies } }
    if (this._stored?.failedAt != null || this._liveFailures.size) {
      values.retry = true
    }
    return values
  }

  /**
   * Forgets the values read and the failed reads, the next request reading them again.
   */
  forget (): void {
    this._stored = null
    this._liveGeneration += 1
    this._liveFailures.clear()
  }

  /**
   * Gives the values read once: the read running or done, unless it failed for a value long enough ago, the values
   * that failed being then read again and added to those read before.
   * @returns The values.
   */
  private async stableValues (): Promise<ServiceHeaders> {
    const stored = this._stored
    if (stored && (stored.failedAt === null || Date.now() - stored.failedAt < SERVICE_HEADERS_RETRY_MS)) {
      return (await stored.read).values
    }
    const next: StoredRead = { read: stored ? stored.read.then(async previous => this.readFailedAgain(previous)) : this.readEntries(this._stable), failedAt: null }
    this._stored = next
    const result = await next.read
    if (result.failed.length) {
      next.failedAt = Date.now()
    }
    return result.values
  }

  /**
   * Reads again the values read once that could not be read, keeping the values read before.
   * @param previous The read before.
   * @returns The values read before with those read now, and the settings of those still unread.
   */
  private async readFailedAgain (previous: ServiceHeadersRead): Promise<ServiceHeadersRead> {
    const failed = new Set(previous.failed)
    const again = await this.readEntries(entriesWhere(this._stable, entry => failed.has(entry.setting)))
    return {
      values: { headers: { ...previous.values.headers, ...again.values.headers }, cookies: { ...previous.values.cookies, ...again.values.cookies } },
      failed: again.failed
    }
  }

  /**
   * Reads the values read on every request, leaving out those that failed lately; a failure of a read started
   * before the values were forgotten is not kept.
   * @returns The values.
   */
  private async liveValues (): Promise<ServiceHeaders> {
    const now = Date.now()
    const generation = this._liveGeneration
    const result = await this.readEntries(entriesWhere(this._live, entry => now - (this._liveFailures.get(entry.setting) ?? -Infinity) >= SERVICE_HEADERS_RETRY_MS))
    if (generation === this._liveGeneration) {
      for (const [setting, at] of this._liveFailures) {
        if (now - at >= SERVICE_HEADERS_RETRY_MS) {
          this._liveFailures.delete(setting)
        }
      }
      for (const setting of result.failed) {
        this._liveFailures.set(setting, Date.now())
      }
    }
    return result.values
  }

  /**
   * Reads the value blocks of headers and cookies one after the other, in the folder of the project; a value that
   * cannot be read, or holds a character a header or a cookie cannot carry once read, is left out with a warning
   * that never quotes it.
   * @param entries The headers and cookies.
   * @returns The values read, and the settings of those that could not be read.
   */
  private async readEntries (entries: ServiceHeaderEntries): Promise<ServiceHeadersRead> {
    const failed: string[] = []
    const readAuth = this._readAuth
    const secrets = readAuth && [...entries.headers, ...entries.cookies].some(entry => holdsValueBlocks(entry.text))
      ? new CommandSecrets({ account: this._declared.opAccount, folder: this._declared.folder, runShell: async command => runValueCommand(command, this._declared.folder), readAuth })
      : null
    const read = async (list: ServiceHeaderEntry[], kind: ServiceHeaderKind): Promise<Record<string, string>> => {
      const values: Record<string, string> = {}
      for (const entry of list) {
        try {
          const value = secrets ? await secrets.resolve(entry.text) : entry.text
          const problem = serviceHeaderValueProblem(value, kind)
          if (problem) {
            this._warn(entry.setting, `is left out, once read it ${problem}`)
          } else {
            values[entry.name] = value
          }
        } catch (error) {
          failed.push(entry.setting)
          logger.warn('Config', entry.setting, valueReadFailure(error))
          this._warn(entry.setting, `cannot be read, the ${kind} is left out`)
        }
      }
      return values
    }
    try {
      return { values: { headers: await read(entries.headers, 'header'), cookies: await read(entries.cookies, 'cookie') }, failed }
    } finally {
      secrets?.close()
    }
  }
}

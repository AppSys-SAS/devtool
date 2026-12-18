import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { withFileLock } from '@appsys-sas/devtool-environment'
import { type ForgeLocalPayload, logger } from '@appsys-sas/devtool-shared'

/** The file of the cache folder keeping what the devtool keeps about the items of the forges. */
export const FORGE_LOCAL_FILE = 'forge-local.json'
/** How long an item untouched is kept, in milliseconds. */
const KEPT_FOR_MS = 60 * 24 * 60 * 60 * 1000
/** How many items are kept at most, those touched last. */
const KEPT_ITEMS = 500
/** The longest text kept, in characters. */
const TEXT_LENGTH = 200_000
/** The longest name of a place or of a path kept, in characters. */
const NAME_LENGTH = 1000
/** How long a change waits for another process holding the file, in milliseconds. */
const LOCK_WAIT_MS = 5000

/** What the devtool keeps about an item of a forge. */
interface StoredItem {
  /** When it was last changed, in milliseconds since the epoch. */
  updatedAt: number
  drafts: Record<string, string>
  viewed: Record<string, string>
}

/** What the file holds. */
interface StoredState {
  items: Record<string, StoredItem>
}

/**
 * Tells whether a value is an object whose every value is a string.
 * @param value The value.
 * @returns Whether it is.
 */
function isTextRecord (value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(entry => typeof entry === 'string')
}

/**
 * Keeps, in a file of the cache folder, what the forges themselves do not keep about their items: the texts being
 * written about them and the files marked viewed, for a forge that keeps no such mark. Changes run one after another
 * in this process, under a lock between processes, each written through a temporary file renamed over the file.
 */
export class ForgeLocalStore {
  private _file: string | null = null
  private _queue: Promise<unknown> = Promise.resolve()
  private _unparsable = false

  /**
   * Sets the folder the file lives in, the cache folder of the configuration.
   * @param folder The folder, null to keep everything in no file.
   */
  configure (folder: string | null): void {
    this._file = folder ? path.join(folder, FORGE_LOCAL_FILE) : null
  }

  /**
   * Reads what is kept about an item.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @returns What is kept, empty for an item nothing is kept about.
   * @throws When the file cannot be read.
   */
  async read (key: string, number: number): Promise<ForgeLocalPayload> {
    const state = await this.load()
    return payloadOf(key, number, state.items[itemKey(key, number)])
  }

  /**
   * Keeps the text being written in a place about an item, or forgets it.
   * @param key The integration.
   * @param number The number of the item.
   * @param slot The place the text is written in.
   * @param text The text, null or blank to forget it.
   * @returns What is kept about the item once changed.
   * @throws When the place or the text is too long, or the file cannot be read or written.
   */
  writeDraft (key: string, number: number, slot: string, text: string | null): Promise<ForgeLocalPayload> {
    if (slot.length > NAME_LENGTH || (text?.length ?? 0) > TEXT_LENGTH) {
      return Promise.reject(new Error('The text, or the place it is written in, is too long to be kept'))
    }
    return this.change(key, number, item => {
      if (text?.trim()) {
        item.drafts[slot] = text
      } else {
        delete item.drafts[slot]
      }
    })
  }

  /**
   * Keeps a file of an item marked viewed with the fingerprint of its changes, or forgets the mark.
   * @param key The integration.
   * @param number The number of the item.
   * @param file The path of the file.
   * @param fingerprint The fingerprint of its changes when marked viewed, null to forget the mark.
   * @returns What is kept about the item once changed.
   * @throws When the path or the fingerprint is too long, or the file cannot be read or written.
   */
  writeViewed (key: string, number: number, file: string, fingerprint: string | null): Promise<ForgeLocalPayload> {
    if (file.length > NAME_LENGTH || (fingerprint?.length ?? 0) > NAME_LENGTH) {
      return Promise.reject(new Error('The path of the file is too long to be kept'))
    }
    return this.change(key, number, item => {
      if (fingerprint) {
        item.viewed[file] = fingerprint
      } else {
        delete item.viewed[file]
      }
    })
  }

  /**
   * Changes what is kept about an item, after the changes asked before it, under the lock of the file, dropping the
   * items untouched for too long and the oldest beyond the most kept, and an item left empty.
   * @param key The integration.
   * @param number The number of the item.
   * @param step Changes the item in place.
   * @returns What is kept about the item once changed.
   * @throws When the file cannot be read or written, or another process holds its lock.
   */
  private change (key: string, number: number, step: (item: StoredItem) => void): Promise<ForgeLocalPayload> {
    const run = (): Promise<ForgeLocalPayload> => {
      const apply = async (): Promise<ForgeLocalPayload> => {
        const state = await this.load()
        const name = itemKey(key, number)
        const now = Date.now()
        const item = state.items[name] ?? { updatedAt: now, drafts: {}, viewed: {} }
        step(item)
        item.updatedAt = now
        state.items[name] = item
        const kept = Object.entries(state.items)
          .filter(([, entry]) => now - entry.updatedAt <= KEPT_FOR_MS && (Object.keys(entry.drafts).length > 0 || Object.keys(entry.viewed).length > 0))
          .sort(([, first], [, second]) => second.updatedAt - first.updatedAt)
          .slice(0, KEPT_ITEMS)
        await this.save({ items: Object.fromEntries(kept) })
        return payloadOf(key, number, Object.keys(item.drafts).length || Object.keys(item.viewed).length ? item : undefined)
      }
      const file = this._file
      return file ? withFileLock(`${file}.lock`, file, apply, LOCK_WAIT_MS) : apply()
    }
    const result = this._queue.then(run, run)
    this._queue = result.catch(() => undefined)
    return result
  }

  /**
   * Reads the file, a missing file giving nothing kept and a file that does not parse nothing kept too, logged once,
   * as the next change writes it again; an item of the wrong shape is left out.
   * @returns What the file holds.
   * @throws When the file cannot be read.
   */
  private async load (): Promise<StoredState> {
    if (!this._file) {
      return { items: {} }
    }
    let text: string
    try {
      text = await fs.readFile(this._file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { items: {} }
      }
      throw new Error(`${this._file} cannot be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    try {
      const raw = JSON.parse(text) as { items?: unknown }
      this._unparsable = false
      const items = typeof raw.items === 'object' && raw.items !== null ? Object.entries(raw.items as Record<string, unknown>) : []
      return {
        items: Object.fromEntries(items.flatMap(([name, entry]): [string, StoredItem][] => {
          const item = entry as Partial<StoredItem> | null
          return item && typeof item.updatedAt === 'number' && isTextRecord(item.drafts) && isTextRecord(item.viewed)
            ? [[name, { updatedAt: item.updatedAt, drafts: item.drafts, viewed: item.viewed }]]
            : []
        }))
      }
    } catch (error) {
      if (!this._unparsable) {
        logger.warn('Server', 'Forges', `${this._file} is not JSON, the texts being written and the files viewed it kept are lost: ${error instanceof Error ? error.message : String(error)}`)
      }
      this._unparsable = true
      return { items: {} }
    }
  }

  /**
   * Writes the file through a temporary file of this process renamed over it.
   * @param state What the file holds.
   * @throws When the file cannot be written, left as it was.
   */
  private async save (state: StoredState): Promise<void> {
    if (!this._file) {
      return
    }
    const temporary = `${this._file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.mkdir(path.dirname(this._file), { recursive: true })
      await fs.writeFile(temporary, `${JSON.stringify(state)}\n`, { mode: 0o600 })
      await fs.rename(temporary, this._file)
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined)
      throw new Error(`${this._file} cannot be written: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
}

/**
 * Names an item in the file.
 * @param key The integration.
 * @param number The number of the item.
 * @returns The name.
 */
function itemKey (key: string, number: number): string {
  return `${key}#${number}`
}

/**
 * Gives what is kept about an item as the interface reads it.
 * @param key The integration.
 * @param number The number of the item.
 * @param item What is kept, undefined for nothing.
 * @returns The payload.
 */
function payloadOf (key: string, number: number, item: StoredItem | undefined): ForgeLocalPayload {
  return { key, number, drafts: { ...item?.drafts }, viewed: { ...item?.viewed }, error: null }
}

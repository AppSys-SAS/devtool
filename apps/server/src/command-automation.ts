import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { AUTH_VALUES, type AuthValue } from '@appsys-sas/devtool-auth'
import { ansiSequences, stripAnsi, unfinishedAnsiStart, type VisibleText, visibleText } from '@appsys-sas/devtool-shared'
import { parse as parseYaml } from 'yaml'
import { OpTerminal } from './op-terminal.js'

const VALUE_BLOCK = /\{\{\s*(.*?)\s*\}\}/gs
const VALUE_SOURCES = {
  op: /^op:\/\/[^\r\n]+$/,
  file: /^file:\/\/([^#\r\n]+)(?:#(\/[^\r\n]*))?$/,
  shell: /^\$\((.+)\)$/s,
  auth: new RegExp(`^auth://(${AUTH_VALUES.join('|')})$`)
} satisfies Record<string, RegExp>
const MAX_OUTPUT_LENGTH = 8192
const MIN_SUBSTRING_LENGTH = 4
const MAX_HELD_ESCAPES = 256
const SCRUBBED = '••••'

/** A part of an output hidden by a mask, from its start to its end, both indexes in the output. */
interface MaskedPart {
  start: number
  end: number
}

/** How an output splits: what can be shown now, its values hidden, and the end kept for what follows. */
export interface OutputSplit {
  shown: string
  kept: string
}

/** An answer the server types when the output of a command asks its question. */
export interface CommandAnswer {
  pattern: RegExp
  /** The answer, its value blocks read when its question shows. */
  value: string
}

/** What the server does on its own around a command of the configuration. */
export interface CommandAutomation {
  /** A command whose success makes the command needless, null to always run it. */
  unless: string[] | null
  /** The 1Password account the references are read from, null for the default one. */
  opAccount: string | null
  answers: CommandAnswer[]
}

/** Runs a shell command and gives its standard output, failing when the command fails. */
export type ShellRunner = (command: string) => Promise<string>

/** Gives a value of the signed-in developer, failing when nobody is signed in. */
export type AuthReader = (value: AuthValue) => Promise<string>

/** Where the value blocks of a command are read. */
export interface CommandSecretsOptions {
  /** The 1Password account the references are read from, null for the default one. */
  account: string | null
  /** The folder relative file references are resolved from. */
  folder: string
  /** Runs the shell commands of the substitutions. */
  runShell: ShellRunner
  /** Reads the values of the signed-in developer. */
  readAuth: AuthReader
}

/**
 * Lists the value blocks of a text that none of the value sources reads.
 * @param text The text.
 * @returns Each invalid block, as written.
 */
export function findInvalidValueBlocks (text: string): string[] {
  return [...text.matchAll(VALUE_BLOCK)]
    .filter(([, expression]) => !Object.values(VALUE_SOURCES).some(source => source.test(expression)))
    .map(([block]) => block)
}

/**
 * Parses a YAML, JSON or environment file, its format told by its name.
 * @param file The path of the file.
 * @param content Its content.
 * @returns The parsed document.
 */
function parseValueFile (file: string, content: string): unknown {
  const name = path.basename(file)
  if (/\.ya?ml$/i.test(name)) {
    return parseYaml(content)
  }
  if (/\.json$/i.test(name)) {
    return JSON.parse(content)
  }
  if (/^\.env(\..+)?$|\.env$/i.test(name)) {
    return parseEnv(content)
  }
  throw new Error(`unknown format of ${file}, expected .yml, .yaml, .json or .env`)
}

/**
 * Builds the pattern finding a value as a whole word: a value starting with a word character touches no
 * word character before it, and one ending with a word character none after it.
 * @param value The value.
 * @returns The pattern, finding every occurrence.
 */
function wholeWord (value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = /^[\p{L}\p{N}_]/u.test(value) ? String.raw`(?<![\p{L}\p{M}\p{N}_])` : ''
  const after = /[\p{L}\p{M}\p{N}_]$/u.test(value) ? String.raw`(?![\p{L}\p{M}\p{N}_])` : ''
  return new RegExp(`${before}${escaped}${after}`, 'gu')
}

/**
 * Finds the first place of a text from which its end could still become a value: its end is a proper start
 * of the value, or, when asked, the whole value, whose next character is not known yet.
 * @param text The text.
 * @param value The value.
 * @param whole Whether the whole value at the end of the text counts.
 * @param boundary Tells whether a value may start at a place of the text, every place by default.
 * @returns The place, the length of the text when its end cannot become the value.
 */
function valueStartAtEnd (text: string, value: string, whole: boolean, boundary: (start: number) => boolean = () => true): number {
  for (let start = Math.max(0, text.length - (whole ? value.length : value.length - 1)); start < text.length; start++) {
    if (text[start] === value[0] && value.startsWith(text.slice(start)) && boundary(start)) {
      return start
    }
  }
  return text.length
}

/**
 * Builds an output with some of its parts hidden by a mask, the complete terminal escape sequences inside a
 * hidden part kept after its mask and the rest of the part dropped.
 * @param text The output.
 * @param parts The parts hidden, disjoint.
 * @param end Where the output built stops, parts ending after it being left out.
 * @returns The output up to its end, its parts hidden.
 */
function applyMasks (text: string, parts: MaskedPart[], end = text.length): string {
  let output = ''
  let cursor = 0
  for (const part of parts.filter(item => item.end <= end).sort((left, right) => left.start - right.start)) {
    output += text.slice(cursor, part.start) + SCRUBBED + ansiSequences(text.slice(part.start, part.end)).join('')
    cursor = part.end
  }
  return output + text.slice(cursor, end)
}

/**
 * Reads the value blocks of the texts of a command, `{{ op://<vault>/<item>/<field> }}` from
 * 1Password in a terminal of its own, `{{ file://<path>#<pointer> }}` from a file,
 * `{{ $(<command>) }}` from the output of a shell command and `{{ auth://<value> }}` from the
 * signed-in developer, each expression once, and hides every value read from the output.
 */
export class CommandSecrets {
  private readonly _values = new Map<string, string>()

  private _terminal: OpTerminal | null = null

  private readonly _readers: Record<keyof typeof VALUE_SOURCES, (match: RegExpExecArray) => Promise<string>> = {
    op: async match => {
      this._terminal ??= OpTerminal.open(this._options.account)
      return this._terminal.read(match[0])
    },
    file: async match => this.readFile(match[1], match[2] ?? null),
    shell: async match => (await this._options.runShell(match[1])).replace(/[\r\n]+$/, ''),
    auth: async match => this._options.readAuth(match[1] as AuthValue)
  }

  /**
   * @param _options Where the value blocks are read.
   */
  constructor (private readonly _options: CommandSecretsOptions) {}

  /**
   * Replaces the value blocks of a text by their values.
   * @param text The text.
   * @returns The text with the values read.
   */
  async resolve (text: string): Promise<string> {
    let resolved = ''
    let end = 0
    for (const match of text.matchAll(VALUE_BLOCK)) {
      resolved += text.slice(end, match.index) + (await this.read(match[1]))
      end = match.index + match[0].length
    }

    return resolved + text.slice(end)
  }

  /**
   * Closes the 1Password terminal, the next run of the command asking 1Password again.
   */
  close (): void {
    this._terminal?.close()
    this._terminal = null
  }

  /**
   * Hides the values read in output: anywhere for a value of at least four characters; as a whole word of the
   * visible text, terminal escape sequences aside, for a shorter one holding a letter or a digit, so that it
   * masks no part of other words.
   * @param text The output.
   * @returns The output, each value replaced by a mask.
   */
  scrub (text: string): string {
    const visible = visibleText(text)
    return applyMasks(text, this.maskedParts(text, visible))
  }

  /**
   * Starts hiding the values read in an output delivered in chunks, a value split across chunks included.
   * @returns The scrubber of the output.
   */
  scrubber (): OutputScrubber {
    return new OutputScrubber(this)
  }

  /**
   * Splits an output into what can be shown now, its values hidden, and its end kept for what follows: an end
   * that could still become a value of at least four characters, that could still become a shorter value or
   * is one whose next visible character is not known yet, or an unfinished escape sequence. The part shown
   * never ends inside a hidden part. Once the end kept would outgrow the longest value and an escape sequence,
   * shorter values are no longer waited for: an end that could still become one is hidden instead.
   * @param text The output not shown yet.
   * @returns The output to show now and the end kept.
   */
  split (text: string): OutputSplit {
    const visible = visibleText(text)
    const parts = this.maskedParts(text, visible)
    const limit = Math.max(0, ...[...this._values.values()].map(value => value.length)) + MAX_HELD_ESCAPES
    const kept = this.keptFrom(text, visible)
    let cut = Math.min(kept.anyValue, kept.shortValue)
    if (text.length - cut > limit) {
      cut = kept.anyValue
      let end = kept.shortValue
      for (const offset of visible.offsets) {
        if (offset >= cut) {
          break
        }
        end = Math.max(end, offset + 1)
      }
      const hidden = { start: kept.shortValue, end }
      if (hidden.start < hidden.end && parts.every(part => part.end <= hidden.start || part.start >= hidden.end)) {
        parts.push(hidden)
      }
    }
    const crossed = parts.find(part => part.start < cut && cut < part.end)
    if (crossed) {
      cut = crossed.start
    }
    return { shown: applyMasks(text, parts, cut), kept: text.slice(cut) }
  }

  /**
   * Lists the parts of an output the values hide, disjoint: the values from the longest to the shortest, each
   * from left to right, never over a part already hidden.
   * @param text The output.
   * @param visible The visible text of the output.
   * @returns The hidden parts.
   */
  private maskedParts (text: string, visible: VisibleText): MaskedPart[] {
    const parts: MaskedPart[] = []
    const taken = new Uint8Array(text.length)
    const isFree = (start: number, end: number): boolean => taken.subarray(start, end).every(item => item === 0)
    const take = (start: number, end: number): void => {
      taken.fill(1, start, end)
      parts.push({ start, end })
    }
    for (const value of [...new Set(this._values.values())].sort((left, right) => right.length - left.length)) {
      if (value.length >= MIN_SUBSTRING_LENGTH) {
        for (let start = text.indexOf(value); start >= 0;) {
          const free = isFree(start, start + value.length)
          if (free) {
            take(start, start + value.length)
          }
          start = text.indexOf(value, free ? start + value.length : start + 1)
        }
      } else if (/[\p{L}\p{N}]/u.test(value)) {
        const words = visible.offsets.map((offset, index) => (taken[offset] ? '•' : visible.text[index])).join('')
        for (const match of words.matchAll(wholeWord(value))) {
          const start = visible.offsets[match.index]
          const end = visible.offsets[match.index + match[0].length - 1] + 1
          if (isFree(start, end)) {
            take(start, end)
          }
        }
      }
    }
    return parts
  }

  /**
   * Finds where the end of an output that could still become a value starts.
   * @param text The output.
   * @param visible The visible text of the output.
   * @returns Where an unfinished escape sequence or an end that could still become a value of at least four
   * characters starts, and where an end that could still become a shorter value, or is one, starts; the length
   * of the output when there is none.
   */
  private keptFrom (text: string, visible: VisibleText): { anyValue: number, shortValue: number } {
    const wordStart = (start: number): boolean => start === 0 || !/[\p{L}\p{M}\p{N}_]/u.test(visible.text[start - 1])
    let anyValue = unfinishedAnsiStart(text)
    let shortValue = text.length
    for (const value of new Set(this._values.values())) {
      if (value.length >= MIN_SUBSTRING_LENGTH) {
        anyValue = Math.min(anyValue, valueStartAtEnd(text, value, false))
      } else if (/[\p{L}\p{N}]/u.test(value)) {
        const start = valueStartAtEnd(visible.text, value, true, /^[\p{L}\p{N}_]/u.test(value) ? wordStart : undefined)
        shortValue = Math.min(shortValue, start < visible.offsets.length ? visible.offsets[start] : text.length)
      }
    }
    return { anyValue, shortValue }
  }

  /**
   * Gives the value of the expression of a block, read on its first use.
   * @param expression The expression, between the braces.
   * @returns Its value.
   */
  private async read (expression: string): Promise<string> {
    let value = this._values.get(expression)
    if (value === undefined) {
      value = await this.readOnce(expression)
      this._values.set(expression, value)
    }
    return value
  }

  /**
   * Reads the value of the expression of a block.
   * @param expression The expression, between the braces.
   * @returns Its value.
   */
  private async readOnce (expression: string): Promise<string> {
    for (const [source, pattern] of Object.entries(VALUE_SOURCES)) {
      const match = pattern.exec(expression)
      if (match) {
        return this._readers[source as keyof typeof VALUE_SOURCES](match)
      }
    }
    throw new Error(`Unknown value block {{ ${expression} }}`)
  }

  /**
   * Reads a file, or the value a JSON pointer designates in a YAML, JSON or environment file.
   * @param filePath The path of the file, `~/` for the home folder, relative to the folder of the command.
   * @param pointer A JSON pointer such as `/hosts/0/token`, null for the whole file.
   * @returns The content of the file without its trailing newlines, or the value as text.
   */
  private async readFile (filePath: string, pointer: string | null): Promise<string> {
    const file = path.resolve(this._options.folder, filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath)
    const content = await fs.readFile(file, 'utf8')
    if (pointer === null) {
      return content.replace(/[\r\n]+$/, '')
    }

    let value = parseValueFile(file, content)
    const keys = pointer.split('/').slice(1).map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'))
    for (const [index, key] of keys.entries()) {
      if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) {
        throw new Error(`file://${filePath}#${pointer}: no key /${keys.slice(0, index + 1).join('/')}`)
      }
      value = (value as Record<string, unknown>)[key]
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new Error(`file://${filePath}#${pointer}: not a text, number or boolean`)
    }
    return String(value)
  }
}

/**
 * Hides the values read in an output delivered in chunks, keeping the end of a chunk that a value may
 * straddle until what follows tells.
 */
export class OutputScrubber {
  private _pending = ''

  /**
   * Starts with nothing kept.
   * @param _secrets The values to hide.
   */
  constructor (private readonly _secrets: CommandSecrets) {}

  /**
   * Tells whether the end of the output is kept, waiting for what follows.
   * @returns Whether some output is kept.
   */
  get pending (): boolean {
    return this._pending.length > 0
  }

  /**
   * Takes the next chunk of the output.
   * @param chunk The chunk.
   * @returns The output that can be shown now, its values hidden.
   */
  feed (chunk: string): string {
    const { shown, kept } = this._secrets.split(this._pending + chunk)
    this._pending = kept
    return shown
  }

  /**
   * Gives the output kept so far, once nothing else is expected right now.
   * @returns The output kept, its values hidden.
   */
  flush (): string {
    const kept = this._pending
    this._pending = ''
    return this._secrets.scrub(kept)
  }
}

/**
 * Follows the output of a command and gives the answer to type when the output since the previous
 * answer asks one of the declared questions, each answered once, the way expect does.
 */
export class AnswerMatcher {
  private _output = ''

  private readonly _pending: CommandAnswer[]

  /**
   * @param answers The answers, tried in this order.
   */
  constructor (answers: CommandAnswer[]) {
    this._pending = [...answers]
  }

  /**
   * Takes output of the command.
   * @param data The output.
   * @returns The answer to type, its value blocks not read yet, null when the output asks nothing declared.
   */
  feed (data: string): string | null {
    if (!this._pending.length) {
      return null
    }

    this._output = `${this._output}${stripAnsi(data)}`.slice(-MAX_OUTPUT_LENGTH)
    for (const [index, answer] of this._pending.entries()) {
      const match = answer.pattern.exec(this._output)
      if (match) {
        this._output = this._output.slice(match.index + match[0].length)
        return this._pending.splice(index, 1)[0].value
      }
    }
    return null
  }
}

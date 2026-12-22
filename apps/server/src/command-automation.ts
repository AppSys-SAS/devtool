import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { AUTH_VALUES, type AuthValue } from '@appsys-sas/devtool-auth'
import { insideControlSequence, insideString, scanTerminal, staysIn, stripAnsi, TERMINAL_GROUND, TerminalRole, type TerminalScan } from '@appsys-sas/devtool-shared'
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
const SCRUBBED_ASCII = '****'
const STRING_TERMINATOR = '\u001b\\'
const WORD_CHARACTER = /^[\p{L}\p{M}\p{N}_]/u
const WORD_START = /^[\p{L}\p{N}_]/u

/** Where an output starts: the state of the terminal, and whether what it showed last is a word character. */
export interface ScrubContext {
  state: number
  afterWord: boolean
}

/** A part of an output hidden by a mask, from its start to its end, both indexes in the output. */
interface MaskedPart {
  start: number
  end: number
  /** Whether the escape sequences inside the part are kept after its mask. */
  keepsSequences: boolean
  /** Whether the mask takes the place of the part inside the sequence or string it lies in. */
  inPlace: boolean
  /** Where the earliest value the part hides starts, before the part when an escape sequence kept whole holds its start. */
  origin: number
  /** The hidden parts it holds, hidden again inside the escape sequences it keeps. */
  inner: MaskedPart[]
}

/** How hiding a range goes. */
interface HideOptions {
  /** Whether the escape sequences inside the range are kept after its mask. */
  keepsSequences: boolean
  /** Whether the range widens to the parts it partly crosses. */
  widening: boolean
  /** Whether the mask takes the place of the range inside the sequence or string it lies in. */
  inPlace?: boolean
  /** Where the value the range hides starts, the start of the range by default. */
  origin?: number
}

/** Where a value found in an output gets hidden. */
interface ValueRange {
  start: number
  end: number
  /** Whether the mask takes the place of the value inside the sequence or string it lies in. */
  inPlace: boolean
  /** Where the escape sequence the value runs into starts when that sequence is not finished yet, -1 otherwise. */
  unfinishedFrom: number
}

/** The characters of an output a terminal shows, with the index of each one in the output. */
interface ShownText {
  text: string
  offsets: number[]
}

/** How an output splits: what can be shown now, its values hidden, the end kept for what follows, and where it starts. */
export interface OutputSplit {
  shown: string
  kept: string
  next: ScrubContext
}

const GROUND_CONTEXT: ScrubContext = { state: TERMINAL_GROUND, afterWord: false }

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

/**
 * Gives an automation in a form JSON keeps whole, its patterns by text and flags, to tell two versions of it apart.
 * @param automation The automation, null when the command declares none.
 * @returns Its check, account and answers, null for none.
 */
export function automationValues (automation: CommandAutomation | null): unknown {
  return automation && {
    unless: automation.unless,
    opAccount: automation.opAccount,
    answers: automation.answers.map(answer => [answer.pattern.source, answer.pattern.flags, answer.value])
  }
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
 * Gives the text written around the value blocks of a text.
 * @param text The text.
 * @returns The text without its value blocks, the whole text when it holds none.
 */
export function textAroundValueBlocks (text: string): string {
  return text.replace(VALUE_BLOCK, '')
}

/**
 * Tells whether a text reads a value of the signed-in developer, `{{ auth://… }}`.
 * @param text The text.
 * @returns True when one of its value blocks reads one.
 */
export function readsSignedInDeveloper (text: string): boolean {
  return [...text.matchAll(VALUE_BLOCK)].some(([, expression]) => VALUE_SOURCES.auth.test(expression))
}

/** A value block that cannot be read, with a cause quoting neither the command, its output, nor a file or its content. */
export class ValueBlockError extends Error {
  /**
   * @param message Why, as the terminal of a command shows it.
   * @param neutralCause Why, quoting neither the command, its output, nor a file or its content.
   * @param options The error causing it.
   */
  constructor (message: string, readonly neutralCause: string, options?: ErrorOptions) {
    super(message, options)
  }
}

/**
 * Describes why a value block could not be read without quoting the command, its output, a file or its content:
 * the neutral cause of a {@link ValueBlockError}, the exit code or signal of a failed command, the code of a file
 * error, else a cause saying nothing more.
 * @param error The error of the read.
 * @returns The cause.
 */
export function valueReadFailure (error: unknown): string {
  if (error instanceof ValueBlockError) {
    return error.neutralCause
  }
  const failure = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown, signal?: unknown, cmd?: unknown }
  if (typeof failure.cmd === 'string') {
    return typeof failure.signal === 'string' ? `a command was stopped by ${failure.signal}` : `a command failed with exit code ${String(failure.code)}`
  }
  if (typeof failure.code === 'string') {
    return failure.code === 'ENOENT' ? 'a file is missing' : `a file cannot be read (${failure.code})`
  }
  return 'a value block cannot be read'
}

/**
 * Parses a YAML, JSON or environment file, its format told by its name.
 * @param file The path of the file.
 * @param content Its content.
 * @returns The parsed document.
 * @throws {ValueBlockError} When the format is unknown or the content does not parse.
 */
function parseValueFile (file: string, content: string): unknown {
  const name = path.basename(file)
  const format = /\.ya?ml$/i.test(name) ? 'YAML' : /\.json$/i.test(name) ? 'JSON' : /^\.env(\..+)?$|\.env$/i.test(name) ? '.env' : null
  if (!format) {
    throw new ValueBlockError(`unknown format of ${file}, expected .yml, .yaml, .json or .env`, 'a file has an unknown format')
  }
  try {
    return format === 'YAML' ? parseYaml(content) : format === 'JSON' ? JSON.parse(content) : parseEnv(content)
  } catch (error) {
    throw new ValueBlockError(error instanceof Error ? error.message : String(error), `a file holds invalid ${format}`, { cause: error })
  }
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
 * Tells whether a character of an output is a word character, a surrogate pair read whole.
 * @param text The output.
 * @param index The index of the character, the second half of a pair standing for the whole pair.
 * @returns Whether it is a letter, a mark, a digit or an underscore.
 */
function isWordCharacter (text: string, index: number): boolean {
  const code = text.charCodeAt(index)
  return WORD_CHARACTER.test(code >= 0xdc00 && code <= 0xdfff && index > 0 ? text.slice(index - 1, index + 1) : text[index])
}

/**
 * Gives the characters of an output a terminal shows, a cursor move standing as a space between words.
 * @param text The output.
 * @param scan The way the terminal reads it.
 * @returns The characters shown and their indexes.
 */
function shownText (text: string, scan: TerminalScan): ShownText {
  const offsets: number[] = []
  let shown = ''
  for (let index = 0; index < text.length; index++) {
    const role = scan.roles[index]
    if (role === TerminalRole.shown || role === TerminalRole.move) {
      offsets.push(index)
      shown += role === TerminalRole.move ? ' ' : text[index]
    }
  }
  return { text: shown, offsets }
}

/**
 * The parts of an output hidden by masks, kept disjoint.
 */
class MaskedParts {
  private readonly _owners: Int32Array

  private readonly _ends: Int32Array

  private readonly _parts: (MaskedPart | null)[] = []

  /**
   * Starts with no part hidden.
   * @param _text The output.
   * @param _scan The way the terminal reads it.
   */
  constructor (private readonly _text: string, private readonly _scan: TerminalScan) {
    this._owners = new Int32Array(_text.length).fill(-1)
    this._ends = new Int32Array(_text.length)
    for (let index = _text.length - 1; index >= 0; index--) {
      const sameSequence = index + 1 < _text.length && this.inSequence(index + 1) && _scan.starts[index + 1] === _scan.starts[index]
      this._ends[index] = this.inSequence(index) && sameSequence ? this._ends[index + 1] : index + 1
    }
  }

  /**
   * Finds where a value found in the output gets hidden: within the payload of one string, such as a window
   * title, a mask takes its place; elsewhere the range widens to the whole escape sequences it cuts through,
   * on both sides, unless one of them started before the output or is not finished yet. The sequences the
   * value then starts or ends in are left whole, the value being dropped from the one sequence it lies in, if any.
   * @param start The start of the value.
   * @param end The end of the value.
   * @returns The range to hide, empty when nothing outside those sequences is left, and where the unfinished
   * escape sequence the value runs into starts.
   */
  locate (start: number, end: number): ValueRange {
    const { roles, starts, states } = this._scan
    const length = this._text.length
    if (roles.subarray(start, end).every(role => role === TerminalRole.payload)) {
      return { start, end, inPlace: true, unfinishedFrom: -1 }
    }
    const from = this.inSequence(start) ? starts[start] : start
    const to = this.inSequence(end - 1) ? this._ends[end - 1] : end
    const unfinished = to === length && states[length] !== TERMINAL_GROUND
    if (from >= 0 && !unfinished) {
      return { start: from, end: to, inPlace: false, unfinishedFrom: -1 }
    }
    const inside = this.inSequence(start) && (this._ends[start] > end || (this._ends[start] === length && states[length] !== TERMINAL_GROUND))
    const kept = inside ? start : (this.inSequence(start) ? this._ends[start] : start)
    const last = !inside && this.inSequence(end - 1) && starts[end - 1] > kept ? starts[end - 1] : end
    return { start: kept, end: Math.max(kept, last), inPlace: inside, unfinishedFrom: unfinished ? from : -1 }
  }

  /**
   * Hides a range unless a part already covers it whole. A range crossing other parts takes in the parts lying
   * inside it, and, when asked, widens to the parts it only partly crosses; otherwise it is left as it is.
   * @param start The start of the range.
   * @param end The end of the range.
   * @param options How the range gets hidden.
   * @returns Whether the range is hidden.
   */
  hide (start: number, end: number, options: HideOptions): boolean {
    const first = this._parts[this._owners[start]]
    if (end <= start || (first && this._owners[end - 1] === this._owners[start] && first.start <= start && end <= first.end)) {
      return false
    }
    const owners = [...new Set(this._owners.subarray(start, end).filter(owner => owner >= 0))]
    const crossed = owners.map(owner => this._parts[owner]!)
    if (crossed.some(part => part.start <= start && end <= part.end) || (!options.widening && crossed.some(part => part.start < start || end < part.end))) {
      return false
    }
    const from = Math.min(start, ...crossed.map(part => part.start))
    const to = Math.max(end, ...crossed.map(part => part.end))
    for (const owner of owners) {
      this._parts[owner] = null
    }
    const origin = Math.min(options.origin ?? start, ...crossed.map(part => part.origin))
    this._owners.fill(this._parts.length, from, to)
    this._parts.push({ start: from, end: to, keepsSequences: options.keepsSequences, inPlace: (options.inPlace ?? false) && crossed.length === 0, origin, inner: crossed })
    return true
  }

  /**
   * Finds the part a cut at a place of the output would split: the part the place falls strictly inside, or the
   * part starting there when the value it hides starts before it.
   * @param index The place, between two characters.
   * @returns The part, null when a cut there splits none.
   */
  crossing (index: number): MaskedPart | null {
    const part = index < this._owners.length ? this._parts[this._owners[index]] : undefined
    return part && (part.start < index || part.origin < part.start) ? part : null
  }

  /**
   * Tells whether the output shown up to a place ends with a word character, as written before any mask.
   * @param end The place.
   * @param before Whether the output shown before this one ends with a word character.
   * @returns Whether the last character the terminal shows before the place is a word character, a cursor move
   * being none.
   */
  afterWordAt (end: number, before: boolean): boolean {
    for (let index = end - 1; index >= 0; index--) {
      const role = this._scan.roles[index]
      if (role === TerminalRole.move) {
        return false
      }
      if (role === TerminalRole.shown) {
        return isWordCharacter(this._text, index)
      }
    }
    return before
  }

  /**
   * Builds the output up to a place with its parts hidden, the escape sequences a part keeps following its mask.
   * @param end Where the output built stops, never inside a part.
   * @returns The output up to the place, its parts hidden.
   */
  render (end: number): string {
    let output = ''
    let cursor = 0
    const parts = this._parts.filter((part): part is MaskedPart => part !== null && part.end <= end)
    for (const part of parts.sort((left, right) => left.start - right.start)) {
      output += this._text.slice(cursor, part.start) + this.maskOf(part, true) + (part.keepsSequences ? this.sequencesOf(part) : '')
      cursor = part.end
    }
    return output + this._text.slice(cursor, end)
  }

  /**
   * Tells whether a character of the output belongs to an escape sequence or a string.
   * @param index The index of the character.
   * @returns Whether the terminal reads it outside its ground state.
   */
  private inSequence (index: number): boolean {
    return this._scan.states[index] !== TERMINAL_GROUND || this._scan.states[index + 1] !== TERMINAL_GROUND
  }

  /**
   * Gives what takes the place of a part: in its place, inside a string a mask the terminal reads without leaving
   * that string and inside an escape sequence nothing; elsewhere a string terminator when the part drops the one
   * of a string, then a mask when the terminal shows any of it, or a space when it only drops a cursor move.
   * @param part The part.
   * @param shown Whether the characters the part hides from the screen get a mask of their own.
   * @returns The text standing for the part.
   */
  private maskOf (part: MaskedPart, shown: boolean): string {
    const state = this._scan.states[part.start]
    if (part.inPlace) {
      if (!insideString(state)) {
        return ''
      }
      return staysIn(state, SCRUBBED) ? SCRUBBED : SCRUBBED_ASCII
    }
    const covered = this._scan.roles.subarray(part.start, part.end)
    const showsAny = covered.includes(TerminalRole.shown)
    const stand = shown && showsAny ? SCRUBBED : (!showsAny && covered.includes(TerminalRole.move) ? ' ' : '')
    return (insideString(state) ? STRING_TERMINATOR : '') + stand
  }

  /**
   * Gives the escape sequences inside a part, the parts it holds still hidden in them.
   * @param part The part.
   * @returns The escape sequences, in order.
   */
  private sequencesOf (part: MaskedPart): string {
    let output = ''
    let cursor = part.start
    for (const inner of [...part.inner].sort((left, right) => left.start - right.start)) {
      output += this.sequencesBetween(cursor, inner.start) + this.maskOf(inner, false) + (inner.keepsSequences ? this.sequencesOf(inner) : '')
      cursor = inner.end
    }
    return output + this.sequencesBetween(cursor, part.end)
  }

  /**
   * Gives the characters of a range a terminal reads as escape sequences or their payload.
   * @param start The start of the range.
   * @param end The end of the range.
   * @returns The characters, in order.
   */
  private sequencesBetween (start: number, end: number): string {
    let output = ''
    for (let index = start; index < end; index++) {
      const role = this._scan.roles[index]
      if (role === TerminalRole.control || role === TerminalRole.payload || role === TerminalRole.move) {
        output += this._text[index]
      }
    }
    return output
  }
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
      try {
        this._terminal ??= OpTerminal.open(this._options.account)
        return await this._terminal.read(match[0])
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new ValueBlockError(message, message.endsWith('timed out') ? 'a 1Password read timed out' : 'a 1Password read failed', { cause: error })
      }
    },
    file: async match => this.readFile(match[1], match[2] ?? null),
    shell: async match => (await this._options.runShell(match[1])).replace(/[\r\n]+$/, ''),
    auth: async match => {
      try {
        return await this._options.readAuth(match[1] as AuthValue)
      } catch (error) {
        throw new ValueBlockError(error instanceof Error ? error.message : String(error), 'a value of the signed-in developer cannot be read', { cause: error })
      }
    }
  }

  /**
   * @param _options Where the value blocks are read.
   */
  constructor (private readonly _options: CommandSecretsOptions) {}

  /**
   * Replaces the value blocks of a text by their values.
   * @param text The text.
   * @param signal Lets no other block be read once aborted.
   * @returns The text with the values read.
   * @throws When a value cannot be read, or when the signal is aborted before one is.
   */
  async resolve (text: string, signal?: AbortSignal): Promise<string> {
    let resolved = ''
    let end = 0
    for (const match of text.matchAll(VALUE_BLOCK)) {
      signal?.throwIfAborted()
      resolved += text.slice(end, match.index) + (await this.read(match[1]))
      end = match.index + match[0].length
    }

    return resolved + text.slice(end)
  }

  /**
   * Gives the values read so far, by the expression of their block.
   * @returns The expressions and their values.
   */
  entries (): [string, string][] {
    return [...this._values.entries()]
  }

  /**
   * Takes values read elsewhere as read here, so that they are hidden in output and not read again.
   * @param entries The expressions and their values.
   */
  remember (entries: [string, string][]): void {
    for (const [expression, value] of entries) {
      this._values.set(expression, value)
    }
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
    return this.split(text, GROUND_CONTEXT, false).shown
  }

  /**
   * Starts hiding the values read in an output delivered in chunks, a value split across chunks included.
   * @returns The scrubber of the output.
   */
  scrubber (): OutputScrubber {
    return new OutputScrubber(this)
  }

  /**
   * Splits an output into what can be shown now, its values hidden, and, when asked, its end kept for what
   * follows: an unfinished escape sequence, an end that could still become a value of at least four characters,
   * in the output or in what the terminal shows of it, and an end of what the terminal shows that could still
   * become a shorter value or is one whose next character is not known yet. The part shown never ends inside a
   * hidden part nor, short ones aside, inside an escape sequence. Once the end kept would outgrow the longest
   * value and an escape sequence, what is shown is no longer waited for: an end that could still become a value
   * is hidden instead.
   * @param text The output not shown yet.
   * @param context Where the output starts.
   * @param holding Whether an end that could still become a value is kept rather than shown with what is known.
   * @returns The output to show now, the end kept and where that end starts.
   */
  split (text: string, context: ScrubContext, holding: boolean): OutputSplit {
    const scan = scanTerminal(text, context.state)
    const shown = shownText(text, scan)
    const parts = new MaskedParts(text, scan)
    const limit = Math.max(0, ...this.hiddenValues().map(value => value.length)) + MAX_HELD_ESCAPES
    const held = this.hideValues(text, scan, shown, parts, context.afterWord, holding ? limit : null)
    const cut = holding ? this.cutOf(text, scan, shown, parts, context.afterWord, held, limit) : text.length
    return {
      shown: parts.render(cut),
      kept: text.slice(cut),
      next: { state: scan.states[cut], afterWord: parts.afterWordAt(cut, context.afterWord) }
    }
  }

  /**
   * Lists the values to hide, from the longest to the shortest, a value spanning several lines also as a
   * terminal writes it, each line ending with a carriage return.
   * @returns The values, each once.
   */
  private hiddenValues (): string[] {
    const values = [...this._values.values()].flatMap(value => (/(?<!\r)\n/.test(value) ? [value, value.replace(/\r?\n/g, '\r\n')] : [value]))
    return [...new Set(values)].sort((left, right) => right.length - left.length)
  }

  /**
   * Hides the values in an output, each from left to right: the values of at least four characters, longest
   * first, in the output, then in what the terminal shows of it across escape sequences, taking in the parts
   * lying inside them; then each shorter value holding a letter or a digit as a whole word of what the terminal
   * shows, taking in the parts its span crosses. A span starting or ending on a cursor move is left out.
   * @param text The output.
   * @param scan The way the terminal reads it.
   * @param shown What the terminal shows of it.
   * @param parts The hidden parts, completed.
   * @param afterWord Whether the output follows a word character already shown.
   * @param limit How far back the end kept may start, null when nothing is kept.
   * @returns Where a value running into an unfinished escape sequence makes the end kept start, the length of the
   * output when none does.
   */
  private hideValues (text: string, scan: TerminalScan, shown: ShownText, parts: MaskedParts, afterWord: boolean, limit: number | null): number {
    const values = this.hiddenValues()
    const long = values.filter(value => value.length >= MIN_SUBSTRING_LENGTH)
    const onMove = (from: number, to: number): boolean => scan.roles[from] === TerminalRole.move || scan.roles[to - 1] === TerminalRole.move
    let held = text.length
    for (const value of long) {
      for (let start = text.indexOf(value); start >= 0;) {
        const range = parts.locate(start, start + value.length)
        const holds = limit !== null && range.unfinishedFrom >= 0 && text.length - range.unfinishedFrom <= limit
        held = holds ? Math.min(held, range.unfinishedFrom) : held
        const hidden = !holds && parts.hide(range.start, range.end, { keepsSequences: false, widening: false, inPlace: range.inPlace, origin: start })
        start = text.indexOf(value, hidden ? start + value.length : start + 1)
      }
    }
    for (const value of long) {
      for (let index = shown.text.indexOf(value); index >= 0;) {
        const from = shown.offsets[index]
        const to = shown.offsets[index + value.length - 1] + 1
        const hidden = to - from > value.length && !onMove(from, to) && parts.hide(from, to, { keepsSequences: true, widening: false })
        index = shown.text.indexOf(value, hidden ? index + value.length : index + 1)
      }
    }
    for (const value of values.filter(item => item.length < MIN_SUBSTRING_LENGTH && /[\p{L}\p{N}]/u.test(item))) {
      for (const match of shown.text.matchAll(wholeWord(value))) {
        const from = shown.offsets[match.index]
        const to = shown.offsets[match.index + match[0].length - 1] + 1
        if ((match.index > 0 || !afterWord || !WORD_START.test(value)) && !onMove(from, to)) {
          parts.hide(from, to, { keepsSequences: true, widening: true })
        }
      }
    }
    return held
  }

  /**
   * Finds where the output shown now stops, the rest being kept for what follows.
   * @param text The output.
   * @param scan The way the terminal reads it.
   * @param shown What the terminal shows of it.
   * @param parts The hidden parts, completed with an end hidden once the end kept would outgrow its limit.
   * @param afterWord Whether the output follows a word character already shown.
   * @param held Where a value running into an unfinished escape sequence makes the end kept start.
   * @param limit How far back the end kept may start.
   * @returns The index the output shown stops at.
   */
  private cutOf (text: string, scan: TerminalScan, shown: ShownText, parts: MaskedParts, afterWord: boolean, held: number, limit: number): number {
    const values = this.hiddenValues()
    const sequenceStart = text.length > 0 ? scan.starts[text.length - 1] : -1
    const unfinished = insideControlSequence(scan.states[text.length]) && sequenceStart >= 0 && text.length - sequenceStart <= MAX_HELD_ESCAPES
    let anyValue = Math.min(held, unfinished ? sequenceStart : text.length)
    for (const value of values.filter(item => item.length >= MIN_SUBSTRING_LENGTH)) {
      anyValue = Math.min(anyValue, valueStartAtEnd(text, value, false))
    }
    const count = shown.offsets.filter(offset => offset < anyValue).length
    const words = shown.text.slice(0, count)
    const wordStart = (start: number): boolean => (start === 0 ? !afterWord : !isWordCharacter(words, start - 1))
    let candidate = count
    for (const value of values) {
      if (value.length >= MIN_SUBSTRING_LENGTH) {
        candidate = Math.min(candidate, valueStartAtEnd(words, value, false))
      } else if (/[\p{L}\p{N}]/u.test(value)) {
        candidate = Math.min(candidate, valueStartAtEnd(words, value, true, WORD_START.test(value) ? wordStart : undefined))
      }
    }
    let cut = Math.min(anyValue, candidate < count ? shown.offsets[candidate] : text.length)
    if (text.length - cut > limit) {
      parts.hide(shown.offsets[candidate], shown.offsets[count - 1] + 1, { keepsSequences: true, widening: true })
      cut = anyValue
    }
    const sequence = cut > 0 && insideControlSequence(scan.states[cut]) ? scan.starts[cut - 1] : -1
    if (sequence >= 0 && text.length - sequence <= limit) {
      cut = sequence
    }
    const crossed = parts.crossing(cut)
    if (crossed) {
      cut = crossed.origin < crossed.start || text.length - crossed.start > limit ? crossed.end : crossed.start
    }
    return cut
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
        throw new ValueBlockError(`file://${filePath}#${pointer}: no key /${keys.slice(0, index + 1).join('/')}`, 'a file holds no such key')
      }
      value = (value as Record<string, unknown>)[key]
    }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new ValueBlockError(`file://${filePath}#${pointer}: not a text, number or boolean`, 'a key of a file holds no text, number or boolean')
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

  private _context = GROUND_CONTEXT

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
    return this.take(this._pending + chunk, true)
  }

  /**
   * Gives the output kept so far, once nothing else is expected right now.
   * @returns The output kept, its values hidden.
   */
  flush (): string {
    return this.take(this._pending, false)
  }

  /**
   * Shows the output not shown yet, keeping its end for what follows when asked, and remembers where that end starts.
   * @param text The output not shown yet.
   * @param holding Whether an end that could still become a value is kept.
   * @returns The output that can be shown now, its values hidden.
   */
  private take (text: string, holding: boolean): string {
    const { shown, kept, next } = this._secrets.split(text, this._context, holding)
    this._pending = kept
    this._context = next
    return shown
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

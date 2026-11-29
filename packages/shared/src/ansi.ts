const GROUND = 0
const ESCAPE = 1
const ESCAPE_INTERMEDIATE = 2
const CSI_ENTRY = 3
const CSI_PARAM = 4
const CSI_INTERMEDIATE = 5
const CSI_IGNORE = 6
const SOS_PM_APC_STRING = 7
const OSC_STRING = 8
const DCS_ENTRY = 9
const DCS_PARAM = 10
const DCS_IGNORE = 11
const DCS_INTERMEDIATE = 12
const DCS_PASSTHROUGH = 13
const STATE_COUNT = 14
const PARSER_STATE = 0x0f
const PLAIN_CSI = 0x10
const NON_ASCII_PRINTABLE = 0xa0
const STRING_STATES = new Set([SOS_PM_APC_STRING, OSC_STRING, DCS_PASSTHROUGH])
const SEQUENCE_INTRODUCERS = new Set([0x1b, 0x90, 0x98, 0x9b, 0x9d, 0x9e, 0x9f])
const EXECUTING_STATES = new Set([GROUND, ESCAPE, ESCAPE_INTERMEDIATE, CSI_ENTRY, CSI_PARAM, CSI_INTERMEDIATE, CSI_IGNORE])
const CURSOR_CONTROLS = new Set([0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x84, 0x85])
const CURSOR_CSI_FINALS = new Set([...'ABCDEFGHIZadefru`'].map(final => final.charCodeAt(0)))
const CURSOR_ESC_FINALS = new Set([...'8DEM'].map(final => final.charCodeAt(0)))

/** The state of a terminal outside any escape sequence. */
export const TERMINAL_GROUND = GROUND

/** What a terminal does with a character of its output. */
export const TerminalRole = {
  /** Printed, or run as a control moving the cursor such as a line feed. */
  shown: 0,
  /** Leaving the screen as it is, such as a delete character or a bell. */
  ignored: 1,
  /** Part of an escape sequence, its payload aside. */
  control: 2,
  /** Part of the payload of a string such as a window title. */
  payload: 3,
  /** Ending an escape sequence that moves the cursor, which splits the words around it. */
  move: 4
} as const

/** The way a terminal reads each character of an output. */
export interface TerminalScan {
  /** The role of each character, from {@link TerminalRole}. */
  roles: Uint8Array
  /** The state of the terminal before each character, then after the last one. */
  states: Uint8Array
  /** Where the escape sequence each character belongs to starts, its own index outside a sequence, -1 for one started before the text. */
  starts: Int32Array
}

/**
 * Builds the state transitions of the DEC ANSI parser, the VT500 table xterm.js runs.
 * @returns The next state for each state and character class, at `state << 8 | code`.
 */
function buildTransitions (): Uint8Array {
  const table = new Uint8Array(STATE_COUNT << 8)
  const range = (start: number, end: number): number[] => Array.from({ length: end - start }, (_, index) => start + index)
  const set = (codes: number[], states: number[], next: number | null): void => {
    for (const state of states) {
      for (const code of codes) {
        table[state << 8 | code] = next ?? state
      }
    }
  }
  const printables = range(0x20, 0x7f)
  const executables = [...range(0x00, 0x18), 0x19, ...range(0x1c, 0x20)]
  const prefixes = [0x3c, 0x3d, 0x3e, 0x3f]
  set(printables, [GROUND], GROUND)
  set([0x18, 0x1a, 0x99, 0x9a, ...range(0x80, 0x98), 0x9c], range(0, STATE_COUNT), GROUND)
  set([0x1b], range(0, STATE_COUNT), ESCAPE)
  set([0x9d], range(0, STATE_COUNT), OSC_STRING)
  set([0x98, 0x9e, 0x9f], range(0, STATE_COUNT), SOS_PM_APC_STRING)
  set([0x9b], range(0, STATE_COUNT), CSI_ENTRY)
  set([0x90], range(0, STATE_COUNT), DCS_ENTRY)
  set(executables, range(0, STATE_COUNT), null)
  set([0x7f], range(ESCAPE, STATE_COUNT), null)
  set([0x5d], [ESCAPE], OSC_STRING)
  set(printables, [OSC_STRING, SOS_PM_APC_STRING, DCS_PASSTHROUGH], null)
  set([0x07, 0x18, 0x1a, 0x9c], [OSC_STRING], GROUND)
  set([0x58, 0x5e, 0x5f], [ESCAPE], SOS_PM_APC_STRING)
  set([0x5b], [ESCAPE], CSI_ENTRY)
  set(range(0x40, 0x7f), [CSI_ENTRY, CSI_PARAM, CSI_INTERMEDIATE, CSI_IGNORE], GROUND)
  set(range(0x30, 0x3c), [CSI_ENTRY, CSI_PARAM], CSI_PARAM)
  set(prefixes, [CSI_ENTRY], CSI_PARAM)
  set(prefixes, [CSI_PARAM], CSI_IGNORE)
  set(range(0x20, 0x40), [CSI_IGNORE], null)
  set(range(0x20, 0x30), [CSI_ENTRY, CSI_PARAM, CSI_INTERMEDIATE], CSI_INTERMEDIATE)
  set(range(0x30, 0x40), [CSI_INTERMEDIATE], CSI_IGNORE)
  set(range(0x20, 0x30), [ESCAPE, ESCAPE_INTERMEDIATE], ESCAPE_INTERMEDIATE)
  set(range(0x30, 0x7f), [ESCAPE_INTERMEDIATE], GROUND)
  set([...range(0x30, 0x50), ...range(0x51, 0x58), 0x59, 0x5a, 0x5c, ...range(0x60, 0x7f)], [ESCAPE], GROUND)
  set([0x50], [ESCAPE], DCS_ENTRY)
  set(range(0x20, 0x30), [DCS_ENTRY, DCS_PARAM, DCS_INTERMEDIATE], DCS_INTERMEDIATE)
  set(range(0x30, 0x3c), [DCS_ENTRY, DCS_PARAM], DCS_PARAM)
  set(prefixes, [DCS_ENTRY], DCS_PARAM)
  set(prefixes, [DCS_PARAM], DCS_IGNORE)
  set(range(0x30, 0x40), [DCS_INTERMEDIATE], DCS_IGNORE)
  set(range(0x20, 0x80), [DCS_IGNORE], null)
  set(range(0x40, 0x7f), [DCS_ENTRY, DCS_PARAM, DCS_INTERMEDIATE], DCS_PASSTHROUGH)
  set([0x18, 0x1a, 0x9c], [DCS_PASSTHROUGH], GROUND)
  set([NON_ASCII_PRINTABLE], [GROUND, OSC_STRING, CSI_IGNORE, DCS_IGNORE, DCS_PASSTHROUGH], null)
  return table
}

const TRANSITIONS = buildTransitions()

/**
 * Reads an output the way a terminal does, telling for each character whether it is shown, dropped, part of an
 * escape sequence, the end of one moving the cursor, or part of the payload of a string.
 * @param text The output.
 * @param state The state of the terminal before the output, {@link TERMINAL_GROUND} by default.
 * @returns The role, state and sequence start of each character.
 */
export function scanTerminal (text: string, state = TERMINAL_GROUND): TerminalScan {
  const roles = new Uint8Array(text.length)
  const states = new Uint8Array(text.length + 1)
  const starts = new Int32Array(text.length)
  let current = state & PARSER_STATE
  let start = -1
  let plain = (state & PLAIN_CSI) !== 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    const following = text.charCodeAt(index + 1)
    const pair = code >= 0xd800 && code <= 0xdbff && following >= 0xdc00 && following <= 0xdfff
    const next = TRANSITIONS[current << 8 | Math.min(code, NON_ASCII_PRINTABLE)]
    const control = code < 0x20 || (code >= 0x7f && code < NON_ASCII_PRINTABLE)
    const before = current | (plain ? PLAIN_CSI : 0)
    let role: number = TerminalRole.control
    if (EXECUTING_STATES.has(current) && next === current && control && code !== 0x1b) {
      role = CURSOR_CONTROLS.has(code) ? TerminalRole.shown : TerminalRole.ignored
      start = current === GROUND ? index : start
    } else if (current === GROUND && next === GROUND) {
      role = control ? (CURSOR_CONTROLS.has(code) ? TerminalRole.shown : TerminalRole.ignored) : TerminalRole.shown
      start = index
    } else {
      const csiMove = (current === CSI_ENTRY || current === CSI_PARAM) && plain && CURSOR_CSI_FINALS.has(code)
      const escMove = current === ESCAPE && CURSOR_ESC_FINALS.has(code)
      if (STRING_STATES.has(current) && next === current) {
        role = TerminalRole.payload
      } else if (next === GROUND && (csiMove || escMove || code === 0x84 || code === 0x85)) {
        role = TerminalRole.move
      }
      if (current === GROUND || SEQUENCE_INTRODUCERS.has(code)) {
        start = index
      }
      plain = next === CSI_ENTRY || (plain && next === CSI_PARAM && !(code >= 0x3c && code <= 0x3f))
    }
    const end = pair ? index + 2 : index + 1
    roles.fill(role, index, end)
    states.fill(before, index, end)
    starts.fill(start, index, end)
    index = end - 1
    current = next
  }
  states[text.length] = current | (plain ? PLAIN_CSI : 0)
  return { roles, states, starts }
}

/**
 * Tells whether a terminal state lies inside an escape sequence, the payload of a string aside.
 * @param state The state, from {@link TerminalScan.states}.
 * @returns Whether a character read in that state belongs to an unfinished escape sequence.
 */
export function insideControlSequence (state: number): boolean {
  return state !== GROUND && !STRING_STATES.has(state & PARSER_STATE)
}

/**
 * Tells whether a terminal state lies inside the payload of a string, such as a window title.
 * @param state The state, from {@link TerminalScan.states}.
 * @returns Whether a printable character read in that state belongs to a string.
 */
export function insideString (state: number): boolean {
  return STRING_STATES.has(state & PARSER_STATE)
}

/**
 * Tells whether a terminal reading a character in a state stays in that state, such as a printable character
 * inside a window title.
 * @param state The state, from {@link TerminalScan.states}.
 * @param character The character.
 * @returns Whether the state is left unchanged.
 */
export function staysIn (state: number, character: string): boolean {
  const parser = state & PARSER_STATE
  return TRANSITIONS[parser << 8 | Math.min(character.charCodeAt(0), NON_ASCII_PRINTABLE)] === parser
}

/**
 * Removes what a terminal does not show from a text, such as colors, cursor moves or window titles.
 * @param text The text.
 * @returns The characters a terminal shows.
 */
export function stripAnsi (text: string): string {
  const { roles } = scanTerminal(text)
  let plain = ''
  let from = -1
  for (let index = 0; index <= text.length; index++) {
    const shown = index < text.length && roles[index] === TerminalRole.shown
    if (shown && from < 0) {
      from = index
    } else if (!shown && from >= 0) {
      plain += text.slice(from, index)
      from = -1
    }
  }
  return plain
}

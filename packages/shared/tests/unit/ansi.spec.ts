import { describe, expect, it } from 'vitest'
import { insideControlSequence, scanTerminal, stripAnsi, TERMINAL_GROUND } from '../../src/ansi.js'

/**
 * Spells the role of each character of an output: s shown, i ignored, c escape sequence, p string payload, m cursor move.
 * @param text The output.
 * @param state The state of the terminal before it.
 * @returns One letter per character.
 */
function rolesOf (text: string, state = TERMINAL_GROUND): string {
  return [...scanTerminal(text, state).roles].map(role => 'sicpm'[role]).join('')
}

describe('scanTerminal', () => {
  it.each([
    ['printed text and controls', 'a\tb\n', 'ssss'],
    ['a color', 'a\x1b[1mb', 'sccccs'],
    ['a window title ended by a bell', 'a\x1b]0;t\x07b', 'sccpppcs'],
    ['a window title ended by a string terminator', 'a\x1b]0;t\x1b\\b', 'sccpppccs'],
    ['a window title ended by the escape of a color', 'a\x1b]0;t\x1b[1mb', 'sccpppccccs'],
    ['a window title cancelled', 'a\x1b]0;\x18b', 'sccppcs'],
    ['an 8-bit color', 'a\x9b1mb', 'scccs'],
    ['an 8-bit window title', 'a\x9d0;t\x9cb', 'scpppcs'],
    ['a delete character', 'a\x7fb', 'sis'],
    ['controls leaving the screen as it is', 'a\x00b\x07c\x18d', 'sisisis'],
    ['a line feed run inside an escape sequence', 'a\x1b\nb', 'scsc'],
    ['cursor moves', 'a\x1b[1Cb\x1b[2;3Hc\x1bMd', 'scccmscccccmscms'],
    ['cursor restores and a scroll region', 'a\x1b8b\x1b[uc\x1b[rd', 'scmsccmsccms'],
    ['sequences ending on a cursor letter without moving it', 'a\x1b[?1Cb\x1b[1 Cc', 'scccccscccccs'],
    ['a next line control ending an escape sequence', 'a\x1b\x85b', 'scms'],
    ['a device control string', 'a\x1bP1$r0m\x1b\\b', 'scccccppccs'],
    ['a character a terminal drops after an escape', 'a\x1b\u{1F600}b', 'scccs']
  ])('reads %s the way a terminal does', (_label, text, roles) => {
    expect(rolesOf(text)).toBe(roles)
  })

  it('goes on from the state a previous output ended in', () => {
    const { states } = scanTerminal('a\x1b]0;tit')
    expect(rolesOf('le\x07b', states[states.length - 1])).toBe('ppcs')
  })

  it.each([
    ['a cursor move', 'a\x1b[1', 'ms'],
    ['a sequence with a private prefix', 'a\x1b[?1', 'cs']
  ])('ends %s started by a previous output the way it would in one piece', (_label, start, roles) => {
    const { states } = scanTerminal(start)
    expect(rolesOf('Cb', states[states.length - 1])).toBe(roles)
  })

  it('tells where the escape sequence of each character starts', () => {
    expect([...scanTerminal('a\x1b[1mb\x1b]0;t\x1b\\').starts]).toEqual([0, 1, 1, 1, 1, 5, 6, 6, 6, 6, 6, 11, 11])
  })

  it.each([
    ['an unfinished color', 'ok \x1b[1;3', true],
    ['a lone escape', 'ok \x1b', true],
    ['an unfinished window title', 'ok \x1b]0;title', false],
    ['a finished color', 'ok \x1b[1m', false]
  ])('tells whether an output ending with %s ends inside an escape sequence', (_label, text, inside) => {
    expect(insideControlSequence(scanTerminal(text).states[text.length])).toBe(inside)
  })
})

describe('stripAnsi', () => {
  it('removes color sequences', () => {
    expect(stripAnsi('\x1b[31merror\x1b[0m')).toBe('error')
  })

  it.each([
    ['a window title ended by the escape of a color', 'x \x1b]0;t\x1b[1mada!', 'x ada!'],
    ['a cancelled window title', 'x \x1b]0;\x18ada', 'x ada'],
    ['an 8-bit color', 'x a\x9b1mda!', 'x ada!'],
    ['a delete character', 'a\x7fb', 'ab']
  ])('keeps what a terminal shows around %s', (_label, text, plain) => {
    expect(stripAnsi(text)).toBe(plain)
  })

  it('removes sequences with several parameters', () => {
    expect(stripAnsi('\x1b[1;32;48;5;236mready\x1b[39;49m')).toBe('ready')
  })

  it('removes sequences without parameters', () => {
    expect(stripAnsi('\x1b[mplain\x1b[K')).toBe('plain')
  })

  it('removes cursor and erase sequences', () => {
    expect(stripAnsi('\x1b[2K\x1b[1A\x1b[1Gline\x1b[0J')).toBe('line')
  })

  it.each([
    { name: 'a hidden cursor', sequence: '\x1b[?25l' },
    { name: 'a device attributes request', sequence: '\x1b[>0c' },
    { name: 'a key modifier option', sequence: '\x1b[>4;1m' },
    { name: 'a cursor shape with an intermediate byte', sequence: '\x1b[2 q' },
    { name: 'a soft reset with an intermediate byte', sequence: '\x1b[!p' }
  ])('removes the CSI sequence of $name', ({ sequence }) => {
    expect(stripAnsi(`before${sequence}after`)).toBe('beforeafter')
  })

  it('removes operating system commands terminated by BEL', () => {
    expect(stripAnsi('\x1b]0;window title\x07body')).toBe('body')
  })

  it('removes operating system commands terminated by ST', () => {
    expect(stripAnsi('\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\')).toBe('link')
  })

  it.each([
    { name: 'a device control string', sequence: '\x1bP+q544e\x1b\\' },
    { name: 'a device control string with parameters', sequence: '\x1bP1$r0m\x1b\\' },
    { name: 'a start of string', sequence: '\x1bXpayload\x1b\\' },
    { name: 'a privacy message', sequence: '\x1b^payload\x1b\\' },
    { name: 'an application program command', sequence: '\x1b_Gi=1\x1b\\' },
    { name: 'an empty application program command', sequence: '\x1b_\x1b\\' }
  ])('removes $name with its payload', ({ sequence }) => {
    expect(stripAnsi(`before${sequence}after`)).toBe('beforeafter')
  })

  it('removes each string up to its own terminator', () => {
    expect(stripAnsi('\x1bP+q544e\x1b\\a\x1b_Gi=1\x1b\\b')).toBe('ab')
  })

  it.each([
    { name: 'the ASCII charset in G0', sequence: '\x1b(B' },
    { name: 'the line drawing charset in G0', sequence: '\x1b(0' },
    { name: 'the line drawing charset in G1', sequence: '\x1b)0' },
    { name: 'a charset in G2', sequence: '\x1b*B' },
    { name: 'a charset in G3', sequence: '\x1b+B' },
    { name: 'a multi-byte charset', sequence: '\x1b$(B' },
    { name: 'a UTF-8 selection', sequence: '\x1b%G' },
    { name: 'a screen alignment test', sequence: '\x1b#8' }
  ])('removes the designation of $name', ({ sequence }) => {
    expect(stripAnsi(`before${sequence}after`)).toBe('beforeafter')
  })

  it('removes a charset designation before text', () => {
    expect(stripAnsi('\x1b(Btext')).toBe('text')
  })

  it.each([
    { name: 'a cursor save', sequence: '\x1b7' },
    { name: 'a cursor restore', sequence: '\x1b8' },
    { name: 'an application keypad', sequence: '\x1b=' },
    { name: 'a normal keypad', sequence: '\x1b>' },
    { name: 'a full reset', sequence: '\x1bc' },
    { name: 'a reverse index', sequence: '\x1bM' },
    { name: 'an index', sequence: '\x1bD' },
    { name: 'a next line', sequence: '\x1bE' },
    { name: 'a tab set', sequence: '\x1bH' },
    { name: 'a string terminator', sequence: '\x1b\\' },
    { name: 'the lowest final byte', sequence: '\x1b@' },
    { name: 'the highest final byte', sequence: '\x1b~' }
  ])('removes the two-character sequence of $name', ({ sequence }) => {
    expect(stripAnsi(`before${sequence}after`)).toBe('beforeafter')
  })

  it('removes consecutive sequences of every kind', () => {
    expect(stripAnsi('\x1b7\x1b(B\x1b[m\x1b]0;title\x07\x1b_Gi=1\x1b\\ok\x1b8')).toBe('ok')
  })

  it('keeps the text between sequences intact', () => {
    expect(stripAnsi('\x1b[32m✔\x1b[0m done\n\t\x1b[33mwarn\x1b[0m: é')).toBe('✔ done\n\twarn: é')
  })

  it('returns text without escape sequences unchanged', () => {
    expect(stripAnsi('no colors [31m here (B ]0;x')).toBe('no colors [31m here (B ]0;x')
  })

  it('returns an empty string for an empty string', () => {
    expect(stripAnsi('')).toBe('')
  })

  it('gives the same result on repeated calls', () => {
    const text = '\x1b[31mred\x1b[0m'

    expect(stripAnsi(text)).toBe('red')
    expect(stripAnsi(text)).toBe('red')
  })
})

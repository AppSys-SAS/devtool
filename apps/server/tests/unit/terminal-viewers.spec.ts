import { describe, expect, it } from 'vitest'
import type { StreamOutputLine, WsPayloadMap } from '@appsys-sas/devtool-shared'
import { TerminalViewers, VIEWER_MESSAGE, VIEWER_WINDOW } from '../../src/terminal-viewers.js'

/** What a terminal sent, by interface. */
interface Sent {
  viewer: object
  type: keyof WsPayloadMap
  data: WsPayloadMap['streamOutput'] | WsPayloadMap['streamActivity']
}

/**
 * Builds a terminal whose output is kept in a list, recording what it sends.
 * @returns The output kept, the viewers and what they sent.
 */
function terminal (): { output: { start: number, lines: StreamOutputLine[], shown: number }, viewers: TerminalViewers, sent: Sent[] } {
  const output = { start: 0, lines: [] as StreamOutputLine[], shown: 1000 }
  const sent: Sent[] = []
  const viewers = new TerminalViewers('t1', () => output, (viewer, type, data) => {
    sent.push({ viewer, type, data: data as Sent['data'] })
  })
  return { output, viewers, sent }
}

/**
 * Builds a piece of output.
 * @param content - Its text.
 * @param type - Its kind.
 * @returns The piece.
 */
function piece (content: string, type: StreamOutputLine['type'] = 'stdout'): StreamOutputLine {
  return { date: 0, type, content, cols: 80, rows: 24 }
}

/**
 * Adds a piece of output to a terminal and hands it to its viewers.
 * @param target - The terminal.
 * @param target.output - Its output kept.
 * @param target.viewers - Its viewers.
 * @param line - The piece.
 * @param interfaces - Every open interface.
 */
function add (target: ReturnType<typeof terminal>, line: StreamOutputLine, interfaces: object[]): void {
  target.output.lines.push(line)
  target.viewers.added(line, interfaces)
}

/**
 * Gives the output messages sent to an interface.
 * @param sent - What the terminal sent.
 * @param viewer - The interface.
 * @returns The output messages.
 */
function outputsOf (sent: Sent[], viewer: object): WsPayloadMap['streamOutput'][] {
  return sent.filter(item => item.viewer === viewer && item.type === 'streamOutput').map(item => item.data as WsPayloadMap['streamOutput'])
}

describe('TerminalViewers', () => {
  it('sends an interface the whole output kept when it subscribes, then what follows', () => {
    const target = terminal()
    const ui = {}
    add(target, piece('a'), [])
    add(target, piece('b'), [])
    target.viewers.subscribe(ui)
    add(target, piece('c'), [ui])

    expect(outputsOf(target.sent, ui).map(item => [item.initial, item.output.map(line => line.content).join('')])).toEqual([[true, 'ab'], [false, 'c']])
  })

  it('sends a subscribing interface only the output holding the lines its terminal keeps', () => {
    const target = terminal()
    const ui = {}
    target.output.shown = 3
    for (const line of ['old\r\n', 'a\r\n', 'b\r\n', 'c\r\n', 'd\r\nprompt$ ']) {
      add(target, piece(line), [])
    }
    target.viewers.subscribe(ui)
    expect(outputsOf(target.sent, ui)[0].output.map(line => line.content).join('')).toBe('a\r\nb\r\nc\r\nd\r\nprompt$ ')
  })

  it('sends a subscribing interface every line its terminal keeps, however long they are', () => {
    const target = terminal()
    const ui = {}
    target.output.shown = 3
    for (let index = 0; index < 5; index++) {
      add(target, piece(`${String(index).repeat(2 * 1024 * 1024)}\r\n`), [])
    }
    target.viewers.subscribe(ui)
    expect(outputsOf(target.sent, ui).flatMap(item => item.output.map(line => line.content[0]))).toEqual(['1', '2', '3', '4'])
  })

  it('sends the output kept whole at once to a subscribing interface, even beyond its window', () => {
    const target = terminal()
    const ui = {}
    for (let index = 0; index < 8; index++) {
      add(target, piece(`${'x'.repeat(VIEWER_MESSAGE - 2)}\r\n`), [])
    }
    target.viewers.subscribe(ui)
    const outputs = outputsOf(target.sent, ui)
    expect(outputs.reduce((sum, item) => sum + item.output.length, 0)).toBe(8)
    expect(outputs.at(-1)?.more).toBe(false)
    add(target, piece('live'), [ui])
    expect(outputsOf(target.sent, ui)).toHaveLength(outputs.length)
  })

  it('sends an empty snapshot to an interface subscribing to a terminal without output, so that it erases what it shows', () => {
    const target = terminal()
    const ui = {}
    target.viewers.subscribe(ui)
    expect(outputsOf(target.sent, ui)).toEqual([{ slug: 't1', output: [], initial: true, more: false, subscription: 1 }])
  })

  it('tells which messages of the output kept are followed by more of it, never mixing it with the output after it', () => {
    const target = terminal()
    const ui = {}
    const big = 'x'.repeat(VIEWER_MESSAGE)
    add(target, piece(big), [])
    add(target, piece(big), [])
    target.viewers.subscribe(ui)
    add(target, piece('live'), [ui])
    expect(outputsOf(target.sent, ui).map(item => [item.initial, item.more, item.output.length, item.output.at(-1)?.content.length])).toEqual([
      [true, true, 1, VIEWER_MESSAGE],
      [false, false, 1, VIEWER_MESSAGE],
      [false, false, 1, 4]
    ])
  })

  it('holds the output an interface has no room for until it acknowledges what it received, never more than its window', () => {
    const target = terminal()
    const ui = {}
    target.viewers.subscribe(ui)
    const big = 'x'.repeat(VIEWER_MESSAGE)
    for (let index = 0; index < 8; index++) {
      add(target, piece(big), [ui])
    }
    const received = (): number => outputsOf(target.sent, ui).reduce((sum, item) => sum + item.output.reduce((total, line) => total + line.content.length, 0), 0)
    expect(received()).toBe(VIEWER_WINDOW)

    target.viewers.acknowledge(ui, 1, VIEWER_MESSAGE)
    expect(received()).toBe(VIEWER_WINDOW + VIEWER_MESSAGE)
    target.viewers.acknowledge(ui, 1, VIEWER_WINDOW)
    expect(received()).toBe(8 * VIEWER_MESSAGE)
  })

  it('sends a lagging interface the lines its terminal keeps again, at once, once what it missed was dropped', () => {
    const target = terminal()
    const ui = {}
    target.output.shown = 3
    target.viewers.subscribe(ui)
    add(target, piece('x'.repeat(VIEWER_WINDOW)), [ui])
    for (let index = 0; index < 10; index++) {
      add(target, piece(`y${index}\r\n`), [ui])
    }
    target.output.lines.splice(0, 3)
    target.output.start = 3
    target.viewers.acknowledge(ui, 1, VIEWER_WINDOW)

    const snapshot = outputsOf(target.sent, ui).slice(2)
    expect(snapshot[0]).toMatchObject({ initial: true })
    expect(snapshot.flatMap(item => item.output.map(line => line.content))).toEqual(['y6\r\n', 'y7\r\n', 'y8\r\n', 'y9\r\n'])
    expect(snapshot.at(-1)?.more).toBe(false)
  })

  it('sends a lagging interface the output kept again once what it missed was dropped', () => {
    const target = terminal()
    const ui = {}
    target.viewers.subscribe(ui)
    add(target, piece('x'.repeat(VIEWER_WINDOW)), [ui])
    add(target, piece('lost'), [ui])
    target.output.lines.splice(0, 2)
    target.output.start = 2
    add(target, piece('kept'), [ui])

    target.viewers.acknowledge(ui, 1, VIEWER_WINDOW)
    const last = outputsOf(target.sent, ui).at(-1)
    expect(last).toMatchObject({ initial: true, subscription: 1 })
    expect(last?.output.map(line => line.content)).toEqual(['kept'])
  })

  it('ignores the acknowledgements of an earlier subscription', () => {
    const target = terminal()
    const ui = {}
    target.viewers.subscribe(ui)
    target.viewers.unsubscribe(ui)
    target.viewers.subscribe(ui)
    add(target, piece('x'.repeat(VIEWER_WINDOW)), [ui])
    add(target, piece('next'), [ui])
    target.viewers.acknowledge(ui, 1, VIEWER_WINDOW)
    expect(outputsOf(target.sent, ui).flatMap(item => item.output.map(line => line.content))).not.toContain('next')
    target.viewers.acknowledge(ui, 2, VIEWER_WINDOW)
    expect(outputsOf(target.sent, ui).flatMap(item => item.output.map(line => line.content))).toContain('next')
  })

  it('tells an interface not showing the terminal once of its output, and of every error', () => {
    const target = terminal()
    const ui = {}
    add(target, piece('a'), [ui])
    add(target, piece('b'), [ui])
    add(target, piece('boom', 'stderr'), [ui])
    add(target, piece('bang', 'stderr'), [ui])
    expect(target.sent.map(item => [item.type, item.data])).toEqual([
      ['streamActivity', { slug: 't1', stderr: null }],
      ['streamActivity', { slug: 't1', stderr: 'boom' }],
      ['streamActivity', { slug: 't1', stderr: 'bang' }]
    ])

    target.viewers.subscribe(ui)
    target.viewers.unsubscribe(ui)
    add(target, piece('c'), [ui])
    expect(target.sent.at(-1)).toMatchObject({ type: 'streamActivity', data: { slug: 't1', stderr: null } })
  })

  it('skips the output forgotten by a clear for the interfaces showing it', () => {
    const target = terminal()
    const ui = {}
    target.viewers.subscribe(ui)
    add(target, piece('x'.repeat(VIEWER_WINDOW)), [ui])
    add(target, piece('cleared'), [ui])
    target.output.start = 2
    target.output.lines = []
    target.viewers.cleared()
    add(target, piece('after'), [ui])
    target.viewers.acknowledge(ui, 1, VIEWER_WINDOW)
    const contents = outputsOf(target.sent, ui).flatMap(item => item.output.map(line => line.content))
    expect(contents).not.toContain('cleared')
    expect(contents.at(-1)).toBe('after')
    expect(outputsOf(target.sent, ui).at(-1)?.initial).toBe(false)
  })
})

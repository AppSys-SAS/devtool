import type { StreamOutputLine } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandStreamOutputStore, connectStreamOutput, type StreamOutputView } from '@/stores/command-stream-output'
import notificationStore from '@/stores/notification'
import type { CommandStreamLine } from '@/types'

vi.mock('@/router/utils', () => ({
  getStreamRoute: (projectSlug: string | null, directorySlug: string | null, streamSlug: string) => ({ name: 'stream', params: { streamSlug } }),
  isCurrentRoute: () => false
}))

vi.mock('@/stores/notification', () => ({
  default: { askPermission: vi.fn(), send: vi.fn() }
}))

const connection = { subscribe: vi.fn(), unsubscribe: vi.fn(), acknowledge: vi.fn() }

/**
 * Builds a store of output for the terminal `t1`, its errors notified.
 * @param history - The characters of output kept at most.
 * @returns The store.
 */
function store (history = 1_000_000): CommandStreamOutputStore {
  const output = new CommandStreamOutputStore(null, () => history)
  output.update({ slug: 't1', name: 'Dev', projectSlug: null, directorySlug: null, primary: false, notifications: true })
  return output
}

/**
 * Builds a piece of output sent by the server.
 * @param content - Its text.
 * @param type - Its kind.
 * @returns The piece.
 */
function piece (content: string, type: StreamOutputLine['type'] = 'stdout'): StreamOutputLine {
  return { date: 0, type, content, cols: 100, rows: 30 }
}

/**
 * Builds a view recording what it is asked to show, calling back only when asked to.
 * @returns The view, what it was asked and the callbacks waiting.
 */
function view (): { view: StreamOutputView, calls: string[], pending: (() => void)[] } {
  const calls: string[] = []
  const pending: (() => void)[] = []
  return {
    calls,
    pending,
    view: {
      write: (lines: CommandStreamLine[], done) => {
        calls.push(`write:${lines.map(line => line.content).join('')}`)
        pending.push(done)
      },
      replay: (lines: CommandStreamLine[], first, last, done) => {
        calls.push(`replay${first ? ':first' : ''}${last ? ':last' : ''}:${lines.map(line => `${line.content}@${line.cols}x${line.rows}`).join('')}`)
        pending.push(done)
      },
      clear: () => calls.push('clear')
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  connectStreamOutput(connection)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('CommandStreamOutputStore', () => {
  it('follows the output once a view shows it, and acknowledges it only once the view has shown it', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    expect(connection.subscribe).toHaveBeenCalledWith('t1')

    output.receive([piece('a'), piece('b')], true, false, 4)
    output.receive([piece('c')], false, false, 4)
    expect(shown.calls).toEqual(['replay:first:last:a@100x30b@100x30', 'write:c'])
    expect(connection.acknowledge).not.toHaveBeenCalled()

    shown.pending.forEach(done => done())
    expect(connection.acknowledge.mock.calls).toEqual([['t1', 4, 2], ['t1', 4, 1]])
  })

  it('replays the output kept sent in several parts as one replay, without notifying nor marking it unread', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    expect(output.receive([piece('a', 'stderr')], true, true, 1)).toBe(false)
    expect(output.receive([piece('b')], false, true, 1)).toBe(false)
    expect(output.receive([piece('c')], false, false, 1)).toBe(false)
    expect(output.receive([piece('d')], false, false, 1)).toBe(true)
    expect(shown.calls).toEqual(['replay:first:a@100x30', 'replay:b@100x30', 'replay:last:c@100x30', 'write:d'])
    expect(notificationStore.send).not.toHaveBeenCalled()
  })

  it('shows what it keeps to a second view at once, and stops following once no view shows it', () => {
    const output = store()
    const first = view()
    const second = view()
    output.attach(first.view)
    output.receive([piece('a')], true, false, 1)
    output.attach(second.view)
    expect(second.calls).toEqual(['replay:first:last:a@100x30'])
    expect(connection.subscribe).toHaveBeenCalledTimes(1)

    output.detach(first.view)
    expect(connection.unsubscribe).not.toHaveBeenCalled()
    output.detach(second.view)
    expect(connection.unsubscribe).toHaveBeenCalledWith('t1')
    expect(output.lines).toEqual([])
  })

  it('gives a view attached while the output kept is on its way that output once it arrives, not an empty one first', () => {
    const output = store()
    const first = view()
    const second = view()
    output.attach(first.view)
    output.attach(second.view)
    expect(second.calls).toEqual([])
    output.receive([piece('a')], true, false, 1)
    expect(second.calls).toEqual(['replay:first:last:a@100x30'])
  })

  it('drops the parts of the output kept still on their way once cleared here, until the server confirms the clear', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    output.receive([piece('a')], true, true, 1)
    output.clear()
    expect(output.receive([piece('b')], false, true, 1)).toBe(false)
    expect(shown.calls).toEqual(['replay:first:a@100x30', 'clear'])
    expect(connection.acknowledge).toHaveBeenCalledWith('t1', 1, 1)

    output.clear(true)
    output.receive([piece('new')], false, false, 1)
    expect(shown.calls.at(-1)).toBe('write:new')
    expect(output.lines.map(line => line.content)).toEqual(['new'])
  })

  it('acknowledges output once the views still showing the terminal have shown it, a view leaving taken as done', () => {
    const output = store()
    const leaving = view()
    const staying = view()
    output.attach(leaving.view)
    output.attach(staying.view)
    output.receive([piece('abc')], true, false, 1)
    staying.pending.forEach(done => done())
    expect(connection.acknowledge).not.toHaveBeenCalled()

    output.detach(leaving.view)
    expect(connection.acknowledge.mock.calls).toEqual([['t1', 1, 3]])
    leaving.pending.forEach(done => done())
    expect(connection.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('stops following the output once no view shows it, and gets it whole again once a view shows it again', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    output.detach(shown.view)
    expect(connection.unsubscribe).toHaveBeenCalledWith('t1')
    output.receive([piece('late')], false, false, 1)
    expect(output.lines).toEqual([])

    output.attach(shown.view)
    expect(connection.subscribe).toHaveBeenCalledTimes(2)
  })

  it('ignores output of an earlier subscription until the output kept arrives', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    output.receive([piece('a')], true, false, 1)
    output.detach(shown.view)
    output.attach(shown.view)
    output.receive([piece('old')], false, false, 2)
    expect(output.lines.map(line => line.content)).toEqual([])
    output.receive([piece('new')], true, false, 2)
    expect(output.lines.map(line => line.content)).toEqual(['new'])
  })

  it('keeps the latest output up to the history, each piece counted with the cost of keeping it', () => {
    const output = store(2 * 64 + 5)
    output.attach(view().view)
    output.receive([piece('abc'), piece('def'), piece('gh')], true, false, 1)
    expect(output.lines.map(line => line.content)).toEqual(['def', 'gh'])
    output.receive([piece(''), piece('')], false, false, 1)
    expect(output.lines.map(line => line.content)).toEqual(['', ''])
  })

  it('notifies an error that arrives once no view follows the terminal, marking it unread', () => {
    const output = store()
    const shown = view()
    output.attach(shown.view)
    output.receive([], true, false, 1)
    output.detach(shown.view)
    expect(output.receive([piece('late error', 'stderr')], false, false, 1)).toBe(true)
    expect(vi.mocked(notificationStore.send).mock.calls.map(call => call[1])).toEqual(['late error'])
    expect(output.receive([piece('late output')], false, false, 1)).toBe(false)
  })

  it('notifies the first error at once and the errors that follow shortly after as one notification with their count', () => {
    const output = store()
    output.attach(view().view)
    output.receive([], true, false, 1)
    output.receive([piece('first', 'stderr')], false, false, 1)
    output.receive([piece('second', 'stderr'), piece('third', 'stderr')], false, false, 1)
    expect(output.activity('fourth')).toBe(true)
    expect(vi.mocked(notificationStore.send).mock.calls.map(call => call[1])).toEqual(['first'])

    vi.advanceTimersByTime(3_000)
    expect(vi.mocked(notificationStore.send).mock.calls.map(call => call[1])).toEqual(['first', '3 more messages, the last: fourth'])
    vi.advanceTimersByTime(3_000)
    expect(notificationStore.send).toHaveBeenCalledTimes(2)
  })
})

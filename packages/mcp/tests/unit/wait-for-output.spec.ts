import { EventEmitter } from 'node:events'
import type { StreamOutputLine } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpHost, McpTerminal, McpTerminalEvents } from '../../src/host.js'
import { terminalTools } from '../../src/terminals.js'
import type { McpCall } from '../../src/tool.js'

/** A running terminal an agent waits on, and how its output is written. */
interface WaitedTerminal {
  stream: McpTerminal
  /** Writes a piece of output, the oldest pieces dropped beyond the history given. */
  write: (content: string, kept?: number) => void
  /** The result of the wait. */
  waiting: Promise<{ status: string }>
}

/**
 * Starts waiting on a running terminal an agent may read, its timers faked.
 * @param input - What the wait is asked for.
 * @returns The terminal, how its output is written and the result of the wait.
 */
async function waitOn (input: { pattern?: string, exit?: boolean, since?: number, timeout: number }): Promise<WaitedTerminal> {
  vi.useFakeTimers()
  const output: StreamOutputLine[] = []
  const stream = {
    slug: 't1',
    name: 'Terminal',
    origin: null,
    command: null,
    projectSlug: null,
    directorySlug: null,
    primary: false,
    running: true,
    exitCode: null,
    cwd: '/work',
    args: [],
    runningArgs: null,
    portConflict: null,
    output,
    outputStart: 0,
    size: { cols: 80, rows: 24 },
    events: new EventEmitter<McpTerminalEvents>()
  } as unknown as McpTerminal & { outputStart: number }
  const host = {
    config: { adt: { mcp: { terminals: { read: { level: 'allow', from: 'test' } }, ownTerminals: 'allow' } }, projects: {} },
    streams: [stream]
  } as unknown as McpHost
  const tool = terminalTools(host).find(candidate => candidate.name === 'wait_for_output')
  const call = { client: null, describe: () => undefined, authorize: async () => ({}) } as unknown as McpCall
  const waiting = tool?.run({ terminal: 't1', ...input }, call) as Promise<{ status: string }>
  await vi.advanceTimersByTimeAsync(0)
  const write = (content: string, kept = Number.MAX_SAFE_INTEGER): void => {
    const line: StreamOutputLine = { date: 0, type: 'stdout', content, cols: 80, rows: 24 }
    output.push(line)
    while (output.length > kept) {
      output.shift()
      stream.outputStart += 1
    }
    stream.events.emit('output', line)
  }
  return { stream, write, waiting }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('wait_for_output', () => {
  it('reports a match written shortly before the timeout as matched', async () => {
    const { write, waiting } = await waitOn({ pattern: 'ready', timeout: 1 })
    await vi.advanceTimersByTimeAsync(950)
    write('ready\n')
    await vi.advanceTimersByTimeAsync(60)
    expect((await waiting).status).toBe('matched')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports a match written right before the process ends as matched', async () => {
    const { stream, write, waiting } = await waitOn({ pattern: 'ready', exit: true, timeout: 1 })
    write('ready\n')
    ;(stream as { running: boolean }).running = false
    stream.events.emit('update')
    await vi.advanceTimersByTimeAsync(0)
    expect((await waiting).status).toBe('matched')
  })

  it('reports a match written right before the terminal closes as matched', async () => {
    const { stream, write, waiting } = await waitOn({ pattern: 'ready', timeout: 1 })
    write('ready\n')
    stream.events.emit('close')
    await vi.advanceTimersByTimeAsync(0)
    expect((await waiting).status).toBe('matched')
  })

  it('reports a match dropped from the terminal right after it was written as matched', async () => {
    const { write, waiting } = await waitOn({ pattern: 'ready', timeout: 1 })
    for (const content of ['rea', 'dy\n', 'later\n']) {
      write(content, 1)
    }
    await vi.advanceTimersByTimeAsync(1100)
    expect((await waiting).status).toBe('matched')
  })

  it('reports a line rewritten in the same turn as matched when it matched before', async () => {
    const { write, waiting } = await waitOn({ pattern: '^ready$', timeout: 1 })
    write('ready\r')
    write('busy\n')
    await vi.advanceTimersByTimeAsync(1100)
    expect((await waiting).status).toBe('matched')
  })

  it('never matches the start of a line from the middle of a long line', async () => {
    const { write, waiting } = await waitOn({ pattern: '^ready +GO$', timeout: 1 })
    write(`prefixready${' '.repeat(4091)}`)
    await vi.advanceTimersByTimeAsync(0)
    write('GO\n')
    await vi.advanceTimersByTimeAsync(1100)
    expect((await waiting).status).toBe('timeout')
  })

  it('looks only at the output written after the cursor', async () => {
    const { write, waiting } = await waitOn({ pattern: 'ready', since: 2, timeout: 1 })
    write('ready\n')
    await vi.advanceTimersByTimeAsync(1100)
    expect((await waiting).status).toBe('timeout')
  })

  it('leaves no timer behind once a wait without a match times out or its terminal closes', async () => {
    const timedOut = await waitOn({ pattern: 'ready', timeout: 1 })
    await vi.advanceTimersByTimeAsync(990)
    timedOut.write('busy\n')
    await vi.advanceTimersByTimeAsync(20)
    expect((await timedOut.waiting).status).toBe('timeout')
    expect(vi.getTimerCount()).toBe(0)

    const closed = await waitOn({ pattern: 'ready', timeout: 1 })
    closed.write('busy\n')
    await vi.advanceTimersByTimeAsync(0)
    closed.write('still busy\n')
    closed.stream.events.emit('close')
    expect((await closed.waiting).status).toBe('closed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports a match spanning more output than a piece and its window as matched', async () => {
    const { write, waiting } = await waitOn({ pattern: 'BEGIN[\\s\\S]*END', timeout: 3 })
    for (const content of ['BEGIN\n', `${'x'.repeat(5000)}\n`, 'END\n']) {
      write(content)
      await vi.advanceTimersByTimeAsync(0)
    }
    await vi.advanceTimersByTimeAsync(1100)
    expect((await waiting).status).toBe('matched')
  })
})

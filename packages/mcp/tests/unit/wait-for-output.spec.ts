import { EventEmitter } from 'node:events'
import type { StreamOutputLine } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpHost, McpTerminal, McpTerminalEvents } from '../../src/host.js'
import { terminalTools } from '../../src/terminals.js'
import type { McpCall } from '../../src/tool.js'

/**
 * Builds a running terminal an agent may read, and the host holding it.
 * @returns The terminal, its output and the host.
 */
function readableTerminal (): { stream: McpTerminal, output: StreamOutputLine[], host: McpHost } {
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
  } as unknown as McpTerminal
  const host = {
    config: { adt: { mcp: { terminals: { read: { level: 'allow', from: 'test' } }, ownTerminals: 'allow' } }, projects: {} },
    streams: [stream]
  } as unknown as McpHost
  return { stream, output, host }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('wait_for_output', () => {
  it('reports a match written shortly before the timeout as matched', async () => {
    vi.useFakeTimers()
    const { stream, output, host } = readableTerminal()
    const tool = terminalTools(host).find(candidate => candidate.name === 'wait_for_output')
    const call = { client: null, describe: () => undefined, authorize: async () => ({}) } as unknown as McpCall
    const waiting = tool?.run({ terminal: 't1', pattern: 'ready', timeout: 1 }, call) as Promise<{ status: string }>

    await vi.advanceTimersByTimeAsync(950)
    const line: StreamOutputLine = { date: 0, type: 'stdout', content: 'ready\n', cols: 80, rows: 24 }
    output.push(line)
    stream.events.emit('output', line)
    await vi.advanceTimersByTimeAsync(60)

    expect((await waiting).status).toBe('matched')
  })

  it('reports a match written right before the process ends as matched', async () => {
    vi.useFakeTimers()
    const { stream, output, host } = readableTerminal()
    const tool = terminalTools(host).find(candidate => candidate.name === 'wait_for_output')
    const call = { client: null, describe: () => undefined, authorize: async () => ({}) } as unknown as McpCall
    const waiting = tool?.run({ terminal: 't1', pattern: 'ready', exit: true, timeout: 1 }, call) as Promise<{ status: string }>
    await vi.advanceTimersByTimeAsync(0)

    const line: StreamOutputLine = { date: 0, type: 'stdout', content: 'ready\n', cols: 80, rows: 24 }
    output.push(line)
    stream.events.emit('output', line)
    ;(stream as { running: boolean }).running = false
    stream.events.emit('update')
    await vi.advanceTimersByTimeAsync(0)

    expect((await waiting).status).toBe('matched')
  })

  it('reports a match written right before the terminal closes as matched', async () => {
    vi.useFakeTimers()
    const { stream, output, host } = readableTerminal()
    const tool = terminalTools(host).find(candidate => candidate.name === 'wait_for_output')
    const call = { client: null, describe: () => undefined, authorize: async () => ({}) } as unknown as McpCall
    const waiting = tool?.run({ terminal: 't1', pattern: 'ready', timeout: 1 }, call) as Promise<{ status: string }>
    await vi.advanceTimersByTimeAsync(0)

    const line: StreamOutputLine = { date: 0, type: 'stdout', content: 'ready\n', cols: 80, rows: 24 }
    output.push(line)
    stream.events.emit('output', line)
    stream.events.emit('close')
    await vi.advanceTimersByTimeAsync(0)

    expect((await waiting).status).toBe('matched')
  })

  it('reports a match dropped from the terminal right after it was written as matched', async () => {
    vi.useFakeTimers()
    const { stream, output, host } = readableTerminal()
    const tool = terminalTools(host).find(candidate => candidate.name === 'wait_for_output')
    const call = { client: null, describe: () => undefined, authorize: async () => ({}) } as unknown as McpCall
    const waiting = tool?.run({ terminal: 't1', pattern: 'ready', timeout: 1 }, call) as Promise<{ status: string }>
    await vi.advanceTimersByTimeAsync(0)

    for (const content of ['rea', 'dy\n', 'later\n']) {
      const line: StreamOutputLine = { date: 0, type: 'stdout', content, cols: 80, rows: 24 }
      output.splice(0, output.length, line)
      ;(stream as { outputStart: number }).outputStart += 1
      stream.events.emit('output', line)
    }
    await vi.advanceTimersByTimeAsync(1100)

    expect((await waiting).status).toBe('matched')
  })
})

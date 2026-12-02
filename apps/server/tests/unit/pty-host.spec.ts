import { spawn as spawnProcess } from 'node:child_process'
import { type IPty, spawn } from '@lydell/node-pty'
import { describe, expect, it, vi } from 'vitest'
import { PtyHost } from '../../src/pty-host.js'
import type { PtyHostEvent, PtyHostMessage, PtySpawnRequest } from '../../src/pty-host-protocol.js'

/** A pty host whose messages are recorded, each sent at once unless held. */
interface RecordedHost {
  host: PtyHost
  messages: PtyHostEvent[][]
  /** Sends the messages held so far, then sends the next ones at once. */
  release: () => void
  /** Waits for an event of the host. */
  waitFor: (predicate: (event: PtyHostEvent) => boolean) => Promise<void>
}

/**
 * Starts a pty host recording its messages.
 * @param held - Whether its messages wait for {@link RecordedHost.release}.
 * @returns The host and what it sent.
 */
function recordedHost (held = false): RecordedHost {
  const messages: PtyHostEvent[][] = []
  let holding = held
  const waiting: (() => void)[] = []
  const listeners: (() => void)[] = []
  const host = new PtyHost(spawn, (message: PtyHostMessage, sent) => {
    messages.push(message.events)
    listeners.forEach(listener => listener())
    if (holding) {
      waiting.push(sent)
    } else {
      setImmediate(sent)
    }
  })
  return {
    host,
    messages,
    release: () => {
      holding = false
      waiting.splice(0).forEach(sent => sent())
    },
    waitFor: async predicate => new Promise(resolve => {
      const check = (): void => {
        if (messages.flat().some(predicate)) {
          resolve()
        }
      }
      listeners.push(check)
      check()
    })
  }
}

/**
 * Builds a request starting a shell command.
 * @param id - The terminal.
 * @param command - The shell command.
 * @param settings - The other settings of the request.
 * @returns The request.
 */
function request (id: number, command: string, settings: Partial<PtySpawnRequest> = {}): PtySpawnRequest {
  return {
    type: 'spawn',
    id,
    attempts: [{ file: '/bin/sh', args: ['-c', command] }],
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    cols: 80,
    rows: 24,
    secrets: [],
    answers: [],
    ports: [],
    serverPid: process.pid,
    history: 1024 * 1024,
    ...settings
  }
}

/**
 * Gives the output of a terminal in the order it was sent.
 * @param messages - The messages of the host.
 * @param id - The terminal.
 * @returns The output.
 */
function outputOf (messages: PtyHostEvent[][], id: number): string {
  return messages.flat().filter(event => event.type === 'output' && event.id === id).map(event => (event.type === 'output' ? event.data : '')).join('')
}

/**
 * Tells whether a process still exists.
 * @param pid - The process.
 * @returns Whether it exists.
 */
function running (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('PtyHost', () => {
  it('tells the process, then the whole output, then the exit of a command, in that order', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'printf "a\\nb\\n"; exit 3'))
    await recorded.waitFor(event => event.type === 'exit')

    const events = recorded.messages.flat()
    expect(events[0]).toMatchObject({ type: 'spawned', id: 1 })
    expect(events.at(-1)).toEqual({ type: 'exit', id: 1, exitCode: 3 })
    expect(outputOf(recorded.messages, 1)).toBe('a\r\nb\r\n')
  })

  it('gathers a flood of output in few messages and loses none of it', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'seq 1 200000'))
    await recorded.waitFor(event => event.type === 'exit')

    const output = outputOf(recorded.messages, 1)
    expect(output.split('\r\n').filter(Boolean)).toHaveLength(200_000)
    expect(output.endsWith('200000\r\n')).toBe(true)
    expect(recorded.messages.length).toBeLessThan(2000)
  })

  it('hands output in pieces of at most 64 KB and messages of at most 1 MB while the server lags', async () => {
    const recorded = recordedHost(true)
    recorded.host.handle(request(1, 'seq 1 600000', { history: 8 * 1024 * 1024 }))
    await recorded.waitFor(event => event.type === 'spawned')
    await new Promise(resolve => {
      setTimeout(resolve, 2000)
    })
    recorded.release()
    await recorded.waitFor(event => event.type === 'exit')

    const sizes = recorded.messages.map(events => events.reduce((sum, event) => sum + (event.type === 'output' ? event.data.length : 0), 0))
    expect(Math.max(...recorded.messages.flat().map(event => (event.type === 'output' ? event.data.length : 0)))).toBeLessThanOrEqual(64 * 1024)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024)
    expect(outputOf(recorded.messages, 1).split('\r\n').filter(Boolean)).toHaveLength(600_000)
  })

  it('reports a port in use before the end of a command that stops right after reporting it', async () => {
    const holder = spawnProcess(process.execPath, ['-e', 'const s = require("net").createServer().listen(0, "127.0.0.1", () => console.log(s.address().port))'])
    try {
      const port = await new Promise<number>(resolve => {
        holder.stdout.once('data', (data: Buffer) => resolve(Number(data.toString().trim())))
      })
      const recorded = recordedHost()
      recorded.host.handle(request(1, `echo "Error: listen EADDRINUSE: address already in use 127.0.0.1:${port}"; exit 1`))
      await recorded.waitFor(event => event.type === 'exit')

      const types = recorded.messages.flat().map(event => event.type)
      expect(types.indexOf('portConflict')).toBeGreaterThan(-1)
      expect(types.indexOf('portConflict')).toBeLessThan(types.indexOf('exit'))

      const own = recordedHost()
      own.host.handle(request(1, `echo "Error: listen EADDRINUSE: address already in use 127.0.0.1:${port}"; exit 1`, { serverPid: holder.pid }))
      await own.waitFor(event => event.type === 'exit')
      expect(own.messages.flat().map(event => event.type)).not.toContain('portConflict')
    } finally {
      holder.kill()
    }
  })

  it('reports a port in use written without a final line break by a command that stops right after', async () => {
    const holder = spawnProcess(process.execPath, ['-e', 'const s = require("net").createServer().listen(0, "127.0.0.1", () => console.log(s.address().port))'])
    try {
      const port = await new Promise<number>(resolve => {
        holder.stdout.once('data', (data: Buffer) => resolve(Number(data.toString().trim())))
      })
      const recorded = recordedHost()
      recorded.host.handle(request(1, `printf "Error: listen EADDRINUSE: address already in use 127.0.0.1:${port}"; exit 1`))
      await recorded.waitFor(event => event.type === 'exit')

      const types = recorded.messages.flat().map(event => event.type)
      expect(types.indexOf('portConflict')).toBeGreaterThan(-1)
      expect(types.indexOf('portConflict')).toBeLessThan(types.indexOf('exit'))
    } finally {
      holder.kill()
    }
  })

  it('keeps the output queued for a lagging server within the history when answers release it', async () => {
    const recorded = recordedHost(true)
    const history = 64 * 1024
    const block = (letter: string): string => `head -c 70000 /dev/zero | tr "\\000" ${letter}`
    recorded.host.handle(request(1, `${block('a')}; echo ask-one; ${block('b')}; echo ask-two; ${block('c')}; sleep 1`, {
      history,
      answers: [{ source: 'ask-one', flags: '' }, { source: 'ask-two', flags: '' }]
    }))
    await new Promise(resolve => {
      setTimeout(resolve, 700)
    })
    recorded.release()
    await recorded.waitFor(event => event.type === 'exit')

    expect(recorded.messages.flat().filter(event => event.type === 'answer')).toHaveLength(2)
    expect(outputOf(recorded.messages, 1).length).toBeLessThanOrEqual(history)
  })

  it('keeps the latest output up to the history while the server reads slower than the output comes', async () => {
    const recorded = recordedHost(true)
    recorded.host.handle(request(1, 'sleep 0.2; seq 1 100000', { history: 1000 }))
    await recorded.waitFor(event => event.type === 'spawned')
    await new Promise(resolve => {
      setTimeout(resolve, 1500)
    })
    recorded.release()
    await recorded.waitFor(event => event.type === 'exit')

    const output = outputOf(recorded.messages, 1)
    expect(output.length).toBeLessThanOrEqual(1000)
    expect(output.endsWith('99999\r\n100000\r\n')).toBe(true)
  })

  it('hides the values of the command in its output', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'printf "token=hunter2secret\\n"', { secrets: [['op://vault/item/token', 'hunter2secret']] }))
    await recorded.waitFor(event => event.type === 'exit')

    const output = outputOf(recorded.messages, 1)
    expect(output).not.toContain('hunter2secret')
    expect(output).toContain('token=')
  })

  it('hides the values the server reads while the command runs, before the answer typed is echoed', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'printf "Password: "; read value; printf "got %s\\n" "$value"', { answers: [{ source: 'Password:', flags: '' }] }))
    await recorded.waitFor(event => event.type === 'answer')
    expect(recorded.messages.flat().find(event => event.type === 'answer')).toEqual({ type: 'answer', id: 1, index: 0 })

    recorded.host.handle({ type: 'remember', id: 1, entries: [['op://vault/item/password', 'swordfish42']] })
    recorded.host.handle({ type: 'write', id: 1, data: 'swordfish42\r' })
    await recorded.waitFor(event => event.type === 'exit')
    const output = outputOf(recorded.messages, 1)
    expect(output).toContain('got ')
    expect(output).not.toContain('swordfish42')
  })

  it('finds a question asked early in a burst of output', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'printf "Continue? "; seq 1 5000; read value', { answers: [{ source: 'Continue\\?', flags: '' }] }))
    await recorded.waitFor(event => event.type === 'answer')
    recorded.host.handle({ type: 'write', id: 1, data: 'y\r' })
    await recorded.waitFor(event => event.type === 'exit')
  })

  it('tells why no shell could start a command', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'true', { attempts: [] }))
    await recorded.waitFor(event => event.type === 'failed')
    expect(recorded.messages.flat()).toEqual([{ type: 'failed', id: 1, errors: [] }])
  })

  it('stops a command it cannot follow, tells why, and starts no other shell for it', async () => {
    const started: IPty[] = []
    const events: PtyHostEvent[] = []
    const host = new PtyHost((...args: Parameters<typeof spawn>) => {
      const pty = spawn(...args)
      started.push(pty)
      return pty
    }, (message, sent) => {
      events.push(...message.events)
      setImmediate(sent)
    })
    const shell = { file: '/bin/sh', args: ['-c', 'sleep 30'] }
    try {
      host.handle(request(1, 'sleep 30', { attempts: [shell, shell], answers: [{ source: '(', flags: '' }] }))
      expect(started).toHaveLength(1)
      await new Promise(resolve => {
        started[0].onExit(resolve)
      })
      await vi.waitFor(() => expect(events).toEqual([{ type: 'failed', id: 1, errors: [expect.stringMatching(/^terminal: /)] }]))
    } finally {
      started.forEach(pty => pty.kill('SIGKILL'))
    }
  })

  it('tells why it could not follow a command whose process is already gone', async () => {
    const events: PtyHostEvent[] = []
    const gone = {
      pid: 1,
      kill: () => {
        throw new Error('kill ESRCH')
      }
    } as unknown as IPty
    const host = new PtyHost(() => gone, (message, sent) => {
      events.push(...message.events)
      setImmediate(sent)
    })
    host.handle(request(1, 'true', { answers: [{ source: '(', flags: '' }] }))
    await vi.waitFor(() => expect(events).toEqual([{ type: 'failed', id: 1, errors: [expect.stringMatching(/^terminal: /), 'stop: kill ESRCH'] }]))
  })

  it('keeps the output written before a resize with the size it was written for', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'printf before; sleep 0.3; printf after'))
    await recorded.waitFor(event => event.type === 'output')
    recorded.host.handle({ type: 'resize', id: 1, cols: 120, rows: 40 })
    await recorded.waitFor(event => event.type === 'exit')

    const sizes = recorded.messages.flat().flatMap(event => (event.type === 'output' ? [`${event.data}@${event.cols}x${event.rows}`] : []))
    expect(sizes).toEqual(['before@80x24', 'after@120x40'])
  })

  it('kills on shutdown a descendant of a command that ignores the request to stop', { timeout: 10_000 }, async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'sh -c \'trap "" TERM HUP; echo child=$$; exec sleep 30\' & wait'))
    await recorded.waitFor(event => event.type === 'output' && /child=\d+/.test(event.data))
    const child = Number(/child=(\d+)/.exec(outputOf(recorded.messages, 1))?.[1])
    try {
      await recorded.host.shutdown()
      await vi.waitFor(() => expect(running(child)).toBe(false))
    } finally {
      if (running(child)) {
        process.kill(child, 'SIGKILL')
      }
    }
  })

  it('asks the processes of a command to stop once, through its process group', { timeout: 10_000 }, async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'sh -c \'trap "" TERM HUP; echo child=$$; exec sleep 30\' & wait'))
    await recorded.waitFor(event => event.type === 'output' && /child=\d+/.test(event.data))
    const shell = recorded.messages.flat().find(event => event.type === 'spawned')
    const child = Number(/child=(\d+)/.exec(outputOf(recorded.messages, 1))?.[1])
    const kill = vi.spyOn(process, 'kill')
    try {
      await recorded.host.shutdown()
      expect(kill.mock.calls.filter(([, name]) => name === 'SIGTERM').map(([pid]) => pid)).toEqual([shell?.type === 'spawned' ? -shell.pid : 0])
    } finally {
      kill.mockRestore()
      if (running(child)) {
        process.kill(child, 'SIGKILL')
      }
    }
  })

  it('kills on shutdown a descendant that left the process group of its command and ignores the request to stop', { timeout: 10_000 }, async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'perl -e \'use POSIX qw(setsid); setsid(); $SIG{TERM} = $SIG{HUP} = "IGNORE"; $| = 1; print "child=$$\\n"; sleep 30\' & wait'))
    await recorded.waitFor(event => event.type === 'output' && /child=\d+/.test(event.data))
    const child = Number(/child=(\d+)/.exec(outputOf(recorded.messages, 1))?.[1])
    try {
      await recorded.host.shutdown()
      await vi.waitFor(() => expect(running(child)).toBe(false))
    } finally {
      if (running(child)) {
        process.kill(child, 'SIGKILL')
      }
    }
  })

  it('kills on shutdown a descendant of a command in its process group when the processes cannot be listed', { timeout: 10_000 }, async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'sh -c \'trap "" TERM HUP; echo child=$$; exec sleep 30\' & wait'))
    await recorded.waitFor(event => event.type === 'output' && /child=\d+/.test(event.data))
    const child = Number(/child=(\d+)/.exec(outputOf(recorded.messages, 1))?.[1])
    const path = process.env.PATH
    try {
      process.env.PATH = '/nonexistent'
      await recorded.host.shutdown()
      process.env.PATH = path
      await vi.waitFor(() => expect(running(child)).toBe(false))
    } finally {
      process.env.PATH = path
      if (running(child)) {
        process.kill(child, 'SIGKILL')
      }
    }
  })

  it('stops every command it runs on shutdown', async () => {
    const recorded = recordedHost()
    recorded.host.handle(request(1, 'trap "" HUP; sleep 30'))
    await recorded.waitFor(event => event.type === 'spawned')
    await recorded.host.shutdown()
    await recorded.waitFor(event => event.type === 'exit')
  })

  it('starts no command once it is stopping', async () => {
    const started: IPty[] = []
    const events: PtyHostEvent[] = []
    const host = new PtyHost((...args: Parameters<typeof spawn>) => {
      const pty = spawn(...args)
      started.push(pty)
      return pty
    }, (message, sent) => {
      events.push(...message.events)
      setImmediate(sent)
    })
    try {
      const stopping = host.shutdown()
      host.handle(request(1, 'sleep 30'))
      await stopping
      expect(started).toHaveLength(0)
      await vi.waitFor(() => expect(events).toEqual([{ type: 'failed', id: 1, errors: ['the terminal host is stopping'] }]))
    } finally {
      started.forEach(pty => pty.kill('SIGKILL'))
    }
  })
})

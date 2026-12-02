import { type ChildProcess, spawn } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { PortConflictWatcher } from '../../src/ports.js'

let listener: ChildProcess | null = null

/**
 * Starts a process listening on a free TCP port of this machine.
 * @returns The port.
 */
async function listen (): Promise<number> {
  const child = spawn(process.execPath, ['-e', 'const s = require("net").createServer().listen(0, "127.0.0.1", () => console.log(s.address().port))'])
  listener = child
  return new Promise((resolve, reject) => {
    child.stdout.once('data', (data: Buffer) => resolve(Number(data.toString().trim())))
    child.once('error', reject)
  })
}

afterEach(() => {
  listener?.kill()
  listener = null
})

describe('PortConflictWatcher', () => {
  it('finds a port in use reported in the middle of a burst of output', async () => {
    const port = await listen()
    const watcher = new PortConflictWatcher([])
    const burst = `${'log line\r\n'.repeat(1000)}Error: listen EADDRINUSE: address already in use 127.0.0.1:${port}\r\n${'log line\r\n'.repeat(1000)}`

    const conflict = await watcher.feed(burst)
    expect(conflict?.port).toBe(port)
    expect(conflict?.owners.map(owner => owner.pid)).toContain(listener?.pid)
  })

  it('waits for the end of the line reporting the port in use', async () => {
    const port = await listen()
    const watcher = new PortConflictWatcher([])
    expect(await watcher.feed('Error: listen EADDRIN')).toBeNull()
    expect(await watcher.feed(`USE: address already in use 127.0.0.1:${port}`)).toBeNull()
    expect((await watcher.feed('\n'))?.port).toBe(port)
  })

  it('checks the expected ports when the report names none, and reports once', async () => {
    const port = await listen()
    const watcher = new PortConflictWatcher([port])
    expect((await watcher.feed('\u001b[31mError: address already in use\u001b[0m\n'))?.port).toBe(port)
    expect(await watcher.feed(`Error: listen EADDRINUSE :${port}\n`)).toBeNull()
  })

  it('finds a port in use reported far into a long line after another hint', async () => {
    const port = await listen()
    const watcher = new PortConflictWatcher([])
    expect((await watcher.feed(`in use ${'x'.repeat(2028)} already running at 127.0.0.1:${port}\n`))?.port).toBe(port)
  })

  it('finds a port in use reported with escape sequences between or inside its words', async () => {
    const port = await listen()
    for (const report of [
      'Error: address already \u001b[31min\u001b[0m use\n',
      'Error: address already i\u001b[31mn\u001b[0m use\n',
      'Error: address already in\u001b(B use\n',
      'Error: address already i\u001b]0;title\u0007n use\n',
      'Error: address already i\u009b1mn use\n'
    ]) {
      expect((await new PortConflictWatcher([port]).feed(report))?.port).toBe(port)
    }
    expect((await new PortConflictWatcher([]).feed(`Error: listen EADDR\u001b[1mINUSE\u001b[0m :${port}\n`))?.port).toBe(port)
  })
})

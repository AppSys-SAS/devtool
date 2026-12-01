import type { IPty, IPtyForkOptions } from '@lydell/node-pty'
import treeKill from 'tree-kill'
import { AnswerMatcher, CommandSecrets, type OutputScrubber } from './command-automation.js'
import { PortConflictWatcher } from './ports.js'
import type { PtyHostEvent, PtyHostMessage, PtyHostRequest, PtySpawnRequest } from './pty-host-protocol.js'

const FLUSH_MS = 5
const FLUSH_CHARACTERS = 64 * 1024
const SEGMENT_CHARACTERS = 64 * 1024
const MESSAGE_CHARACTERS = 1024 * 1024
const SCRUB_IDLE_MS = 50
const ANSWER_WINDOW = 4096
const SHUTDOWN_TIMEOUT_MS = 2_000
const LOOKUP_LIMIT_MS = 10_000

/** Starts a process in a pseudo terminal. */
export type PtySpawner = (file: string, args: string[], options: IPtyForkOptions) => IPty

/** Hands a message to the server, calling back once it is sent. */
export type PtyHostSender = (message: PtyHostMessage, sent: () => void) => void

/** Output written for one size of the terminal. */
interface OutputSegment {
  data: string
  cols: number
  rows: number
}

/** A command running in a terminal of the host, and what follows its output. */
interface HostedTerminal {
  pty: IPty
  cols: number
  rows: number
  /** Output read from the terminal and not looked at yet. */
  raw: string
  answers: AnswerMatcher
  secrets: CommandSecrets
  /** Hides the values in the output, null while the command has no value to hide. */
  scrubber: OutputScrubber | null
  ports: PortConflictWatcher
  /** The lookups of the processes holding a port the output reports in use, not finished yet. */
  lookups: Set<Promise<void>>
  /** Shows the end the scrubber keeps once no output follows it for a while. */
  idle: ReturnType<typeof setTimeout> | null
  /** Output looked at and not handed to the server yet. */
  pending: OutputSegment[]
  pendingLength: number
  /** The characters of output held at most while the server reads it slower than it comes. */
  history: number
}

/**
 * Runs the terminals of the server: reads their output without ever pausing them, answers their questions, hides
 * their values and watches their ports, and hands the server their output gathered by terminal in pieces of bounded
 * size, one message of bounded size at a time, the output of a terminal held meanwhile up to its history.
 */
export class PtyHost {
  private readonly _terminals = new Map<number, HostedTerminal>()

  private _queue: PtyHostEvent[] = []

  private _sending = false

  private _timer: ReturnType<typeof setTimeout> | null = null

  /**
   * @param _spawn Starts a process in a pseudo terminal.
   * @param _send Hands a message to the server.
   */
  constructor (
    private readonly _spawn: PtySpawner,
    private readonly _send: PtyHostSender
  ) {}

  /**
   * Handles a request of the server.
   * @param request The request.
   */
  handle (request: PtyHostRequest): void {
    switch (request.type) {
      case 'spawn':
        this.spawn(request)
        return
      case 'write':
        this._terminals.get(request.id)?.pty.write(request.data)
        return
      case 'resize':
        this.resize(request.id, request.cols, request.rows)
        return
      case 'remember':
        this.remember(request.id, request.entries)
        return
      case 'kill':
        this.kill(request.id, request.signal)
    }
  }

  /**
   * Sends a signal to the process of a terminal, ignoring a signal the system does not know.
   * @param id The terminal.
   * @param signal The signal.
   */
  private kill (id: number, signal: string): void {
    try {
      this._terminals.get(id)?.pty.kill(signal)
    } catch {
      return
    }
  }

  /**
   * Stops every terminal and its descendants, killing those still running after a while.
   * @returns A promise resolved once every terminal ended or was killed.
   */
  async shutdown (): Promise<void> {
    const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS
    await killTrees([...this._terminals.values()].map(terminal => terminal.pty.pid), 'SIGTERM', deadline)
    while (this._terminals.size && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 50)
      })
    }
    await killTrees([...this._terminals.values()].map(terminal => terminal.pty.pid), 'SIGKILL', Date.now() + SHUTDOWN_TIMEOUT_MS)
  }

  /**
   * Starts a command with the first shell that can, telling the server its process or why none could.
   * @param request The command.
   */
  private spawn (request: PtySpawnRequest): void {
    const errors: string[] = []
    for (const attempt of request.attempts) {
      let pty: IPty
      try {
        pty = this._spawn(attempt.file, attempt.args, { name: 'xterm-256color', cwd: request.cwd, env: request.env, cols: request.cols, rows: request.rows })
      } catch (error) {
        errors.push(`shell ${attempt.file}: ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      try {
        this.follow(request, pty)
      } catch (error) {
        this._terminals.delete(request.id)
        errors.push(`terminal: ${error instanceof Error ? error.message : String(error)}`)
        try {
          pty.kill('SIGKILL')
        } catch (killError) {
          errors.push(`stop: ${killError instanceof Error ? killError.message : String(killError)}`)
        }
        break
      }
      this.enqueue({ type: 'spawned', id: request.id, pid: pty.pid })
      return
    }
    this.enqueue({ type: 'failed', id: request.id, errors })
  }

  /**
   * Follows the output and the end of a command just started.
   * @param request The command.
   * @param pty Its terminal.
   */
  private follow (request: PtySpawnRequest, pty: IPty): void {
    /**
     * Refuses to read a value, the values of a command being read by the server only.
     * @returns A rejected promise.
     */
    const unavailable = (): Promise<string> => Promise.reject(new Error('Values are read by the server'))
    const secrets = new CommandSecrets({ account: null, folder: request.cwd, runShell: unavailable, readAuth: unavailable })
    secrets.remember(request.secrets)
    const terminal: HostedTerminal = {
      pty,
      cols: request.cols,
      rows: request.rows,
      raw: '',
      answers: new AnswerMatcher(request.answers.map((answer, index) => ({ pattern: new RegExp(answer.source, answer.flags), value: String(index) }))),
      secrets,
      scrubber: request.secrets.length || request.answers.length ? secrets.scrubber() : null,
      ports: new PortConflictWatcher(request.ports, [process.pid, request.serverPid]),
      lookups: new Set(),
      idle: null,
      pending: [],
      pendingLength: 0,
      history: request.history
    }
    this._terminals.set(request.id, terminal)
    pty.onData(data => {
      terminal.raw += data
      if (terminal.raw.length >= FLUSH_CHARACTERS) {
        this.look(request.id, terminal)
      }
      this._timer ??= setTimeout(() => this.flush(), FLUSH_MS)
    })
    pty.onExit(({ exitCode }) => {
      this.look(request.id, terminal)
      this.showKept(terminal)
      void Promise.allSettled(terminal.lookups).then(() => {
        this.enqueue({ type: 'exit', id: request.id, exitCode })
        this._terminals.delete(request.id)
      })
    })
  }

  /**
   * Resizes a terminal, the output read before kept with the size it was written for.
   * @param id The terminal.
   * @param cols The columns.
   * @param rows The rows.
   */
  private resize (id: number, cols: number, rows: number): void {
    const terminal = this._terminals.get(id)
    if (!terminal) {
      return
    }
    this.look(id, terminal)
    terminal.cols = cols
    terminal.rows = rows
    try {
      terminal.pty.resize(cols, rows)
    } catch {
      return
    }
  }

  /**
   * Hides values read by the server in the output that follows.
   * @param id The terminal.
   * @param entries The expressions and their values.
   */
  private remember (id: number, entries: [string, string][]): void {
    const terminal = this._terminals.get(id)
    if (!terminal || !entries.length) {
      return
    }
    terminal.secrets.remember(entries)
    terminal.scrubber ??= terminal.secrets.scrubber()
  }

  /**
   * Looks at the output read from every terminal, then hands it to the server unless a message is being sent.
   */
  private flush (): void {
    this._timer = null
    for (const [id, terminal] of this._terminals) {
      this.look(id, terminal)
    }
    this.pump()
  }

  /**
   * Looks at the output read from a terminal: answers its questions, hides its values, watches its ports, and keeps
   * what can be shown for the server.
   * @param id The terminal.
   * @param terminal The terminal.
   */
  private look (id: number, terminal: HostedTerminal): void {
    const data = terminal.raw
    if (!data) {
      return
    }
    terminal.raw = ''
    if (terminal.idle) {
      clearTimeout(terminal.idle)
      terminal.idle = null
    }
    this.keep(terminal, terminal.scrubber ? terminal.scrubber.feed(data) : data)
    if (terminal.scrubber?.pending) {
      terminal.idle = setTimeout(() => {
        terminal.idle = null
        this.showKept(terminal)
        this._timer ??= setTimeout(() => this.flush(), FLUSH_MS)
      }, SCRUB_IDLE_MS)
    }
    for (let offset = 0; offset < data.length; offset += ANSWER_WINDOW) {
      for (let answer = terminal.answers.feed(data.slice(offset, offset + ANSWER_WINDOW)); answer !== null; answer = terminal.answers.feed('')) {
        this.enqueue({ type: 'answer', id, index: Number(answer) })
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const lookup = Promise.race([
      terminal.ports.feed(data).then(conflict => {
        if (conflict) {
          this.enqueue({ type: 'portConflict', id, conflict })
        }
      }),
      new Promise<void>(resolve => {
        timer = setTimeout(resolve, LOOKUP_LIMIT_MS)
      })
    ]).finally(() => clearTimeout(timer))
    terminal.lookups.add(lookup)
    void lookup.finally(() => terminal.lookups.delete(lookup))
  }

  /**
   * Shows the end of the output the scrubber keeps.
   * @param terminal The terminal.
   */
  private showKept (terminal: HostedTerminal): void {
    if (terminal.idle) {
      clearTimeout(terminal.idle)
      terminal.idle = null
    }
    this.keep(terminal, terminal.scrubber?.flush() ?? '')
  }

  /**
   * Keeps output for the server with the size of the terminal, in pieces of bounded size, the oldest output dropped
   * beyond the history.
   * @param terminal The terminal.
   * @param data The output, its values hidden.
   */
  private keep (terminal: HostedTerminal, data: string): void {
    let offset = 0
    while (offset < data.length) {
      const last = terminal.pending.at(-1)
      if (last?.cols === terminal.cols && last.rows === terminal.rows && last.data.length < SEGMENT_CHARACTERS) {
        const piece = data.slice(offset, offset + SEGMENT_CHARACTERS - last.data.length)
        last.data += piece
        offset += piece.length
      } else {
        const piece = data.slice(offset, offset + SEGMENT_CHARACTERS)
        terminal.pending.push({ data: piece, cols: terminal.cols, rows: terminal.rows })
        offset += piece.length
      }
    }
    terminal.pendingLength += data.length
    while (terminal.pendingLength > terminal.history && terminal.pending.length) {
      const first = terminal.pending[0]
      const excess = terminal.pendingLength - terminal.history
      if (first.data.length <= excess) {
        terminal.pending.shift()
        terminal.pendingLength -= first.data.length
      } else {
        first.data = first.data.slice(excess)
        terminal.pendingLength -= excess
      }
    }
  }

  /**
   * Moves the output kept for a terminal to the messages for the server.
   * @param id The terminal.
   */
  private release (id: number): void {
    const terminal = this._terminals.get(id)
    if (!terminal?.pending.length) {
      return
    }
    for (const segment of terminal.pending) {
      this._queue.push({ type: 'output', id, ...segment })
    }
    terminal.pending = []
    terminal.pendingLength = 0
  }

  /**
   * Queues an event for the server after the output of its terminal kept so far, and sends it.
   * @param event The event.
   */
  private enqueue (event: PtyHostEvent): void {
    this.release(event.id)
    this._queue.push(event)
    this.pump()
  }

  /**
   * Sends the queued events unless a message is being sent, the output kept for every terminal queued once the
   * queue is empty, each message holding a bounded amount of output, then the events that follow.
   */
  private pump (): void {
    if (this._sending) {
      return
    }
    if (!this._queue.length) {
      for (const id of this._terminals.keys()) {
        this.release(id)
      }
    }
    let count = 0
    let characters = 0
    for (const event of this._queue) {
      const size = event.type === 'output' ? event.data.length : 0
      if (count && characters + size > MESSAGE_CHARACTERS) {
        break
      }
      count += 1
      characters += size
    }
    if (!count) {
      return
    }
    const events = this._queue.splice(0, count)
    this._sending = true
    this._send({ events }, () => {
      this._sending = false
      this.pump()
    })
  }
}

/**
 * Sends a signal to processes and their descendants, ignoring a process already gone, waiting for the listing of
 * their descendants until a deadline at most.
 * @param pids The processes.
 * @param signal The signal.
 * @param deadline When to stop waiting, in milliseconds since the epoch.
 * @returns A promise resolved once the signals are sent, could not be, or the deadline passed.
 */
async function killTrees (pids: number[], signal: string, deadline: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.all(pids.map(async pid => new Promise<void>(resolve => {
      treeKill(pid, signal, () => resolve())
    }))),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, Math.max(0, deadline - Date.now()))
    })
  ])
  clearTimeout(timer)
}

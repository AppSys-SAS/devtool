import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { IPty, IPtyForkOptions } from '@lydell/node-pty'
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
const LISTING_TIMEOUT_MS = 1_000
const PROC_START_FIELD = 19
const LOOKUP_LIMIT_MS = 10_000

const execFileAsync = promisify(execFile)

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
  id: number
  pty: IPty
  /** Whether its process exited, the terminal kept until its last port lookups end. */
  ended: boolean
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
  /** The characters of output queued for the server and not sent yet. */
  queued: number
  /** The characters of output held at most, kept and queued, while the server reads it slower than it comes. */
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

  /** Whether the host is stopping, starting no command anymore. */
  private _stopping = false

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
   * Stops every terminal: its process group, and its descendants that left that group, found before any of them
   * stops, each told once; then kills those still running after a while, a descendant only when it is still the
   * process found before, started at exactly the same time.
   * @returns A promise resolved once every process ended or was killed.
   */
  async shutdown (): Promise<void> {
    this._stopping = true
    const roots = [...this._terminals.values()].filter(terminal => !terminal.ended && terminal.pty.pid > 0).map(terminal => terminal.pty.pid)
    if (!roots.length) {
      return
    }
    const groups = roots.map(pid => -pid)
    const strays = descendants(roots, await listProcesses(Date.now() + LISTING_TIMEOUT_MS)).filter(entry => !roots.includes(entry.group))
    const starts = await Promise.all(strays.map(startOf))
    const targets = [...groups, ...strays.map(entry => entry.pid)]
    const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS
    signalAll(targets, 'SIGTERM')
    while (targets.some(isAlive) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 50)
      })
    }
    if (!targets.some(isAlive)) {
      return
    }
    const listed = strays.length ? await listProcesses(Date.now() + LISTING_TIMEOUT_MS) : []
    const survivors: number[] = []
    for (const [index, entry] of strays.entries()) {
      const current = listed.find(candidate => candidate.pid === entry.pid)
      if (starts[index] !== null && current && (await startOf(current)) === starts[index]) {
        survivors.push(entry.pid)
      }
    }
    signalAll([...groups.filter(isAlive), ...survivors], 'SIGKILL')
  }

  /**
   * Starts a command with the first shell that can, telling the server its process or why none could, none started
   * once the host is stopping.
   * @param request The command.
   */
  private spawn (request: PtySpawnRequest): void {
    const errors: string[] = []
    if (this._stopping) {
      this.enqueue({ type: 'failed', id: request.id, errors: ['the terminal host is stopping'] })
      return
    }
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
      id: request.id,
      pty,
      ended: false,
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
      queued: 0,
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
      terminal.ended = true
      this.look(request.id, terminal)
      this.watchPorts(request.id, terminal, '\n')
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
    this.watchPorts(id, terminal, data)
  }

  /**
   * Watches output of a terminal for a port reported in use, telling the server who holds it, the lookup given up
   * after a while.
   * @param id The terminal.
   * @param terminal The terminal.
   * @param data The output.
   */
  private watchPorts (id: number, terminal: HostedTerminal, data: string): void {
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
   * Keeps output for the server with the size of the terminal, in pieces of bounded size, the oldest output not sent
   * yet dropped beyond the history, queued output first.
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
    this.dropQueued(terminal, terminal.pendingLength + terminal.queued - terminal.history)
    while (terminal.pendingLength + terminal.queued > terminal.history && terminal.pending.length) {
      const first = terminal.pending[0]
      const excess = terminal.pendingLength + terminal.queued - terminal.history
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
   * Drops the oldest output of a terminal queued for the server and not sent yet, the events around it kept in order.
   * @param terminal The terminal.
   * @param excess The characters to drop at most.
   */
  private dropQueued (terminal: HostedTerminal, excess: number): void {
    let index = 0
    while (excess > 0 && terminal.queued > 0 && index < this._queue.length) {
      const event = this._queue[index]
      if (event.type !== 'output' || event.id !== terminal.id) {
        index += 1
      } else if (event.data.length <= excess) {
        this._queue.splice(index, 1)
        terminal.queued -= event.data.length
        excess -= event.data.length
      } else {
        event.data = event.data.slice(excess)
        terminal.queued -= excess
        excess = 0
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
    terminal.queued += terminal.pendingLength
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
    for (const event of events) {
      if (event.type === 'output') {
        const terminal = this._terminals.get(event.id)
        if (terminal) {
          terminal.queued -= event.data.length
        }
      }
    }
    this._sending = true
    this._send({ events }, () => {
      this._sending = false
      this.pump()
    })
  }
}

/** A process of the system, told apart from a later one given the same number by when it started. */
interface ListedProcess {
  pid: number
  parent: number
  group: number
  /** When it started, as the listing shows it. */
  started: string
}

/**
 * Lists the processes of the system with their parent, their group and when they started.
 * @param deadline When to stop waiting for the listing, in milliseconds since the epoch.
 * @returns The processes, none when the system could not list them in time.
 */
async function listProcesses (deadline: number): Promise<ListedProcess[]> {
  let listing: string
  try {
    const { stdout } = await execFileAsync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,lstart='], {
      env: { ...process.env, LC_ALL: 'C' },
      timeout: Math.max(1, deadline - Date.now()),
      killSignal: 'SIGKILL'
    })
    listing = stdout
  } catch {
    return []
  }
  const processes: ListedProcess[] = []
  for (const row of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(row)
    if (match) {
      processes.push({ pid: Number(match[1]), parent: Number(match[2]), group: Number(match[3]), started: match[4] })
    }
  }
  return processes
}

/**
 * Gives when a listed process started, exactly as the system keeps it: in clock ticks since boot on Linux, where the
 * listed start time can shift by a second between listings, as listed elsewhere.
 * @param entry The process.
 * @returns When it started, null when it cannot be read.
 */
async function startOf (entry: ListedProcess): Promise<string | null> {
  if (process.platform !== 'linux') {
    return entry.started || null
  }
  try {
    const stat = await readFile(`/proc/${entry.pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[PROC_START_FIELD] ?? null
  } catch {
    return null
  }
}

/**
 * Finds the descendants of processes in a listing of the system.
 * @param roots The processes.
 * @param processes The listing.
 * @returns The processes and their descendants found in the listing.
 */
function descendants (roots: number[], processes: ListedProcess[]): ListedProcess[] {
  const children = new Map<number, number[]>()
  for (const entry of processes) {
    children.set(entry.parent, [...(children.get(entry.parent) ?? []), entry.pid])
  }
  const found = new Set(roots)
  for (const pid of found) {
    for (const child of children.get(pid) ?? []) {
      found.add(child)
    }
  }
  return processes.filter(entry => found.has(entry.pid))
}

/**
 * Sends a signal to processes, ignoring those already gone or not allowed.
 * @param pids The processes.
 * @param name The signal.
 */
function signalAll (pids: number[], name: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, name)
    } catch {
      continue
    }
  }
}

/**
 * Tells whether a process still exists.
 * @param pid The process.
 * @returns Whether it exists.
 */
function isAlive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

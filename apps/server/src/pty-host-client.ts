import { type ChildProcess, fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { logger, type PortConflict } from '@appsys-sas/devtool-shared'
import type { PtyHostEvent, PtyHostMessage, PtyHostRequest, PtySpawnRequest } from './pty-host-protocol.js'

/** What a terminal of the pty host tells its command. */
export interface HostedPtyListeners {
  /** Output, its values hidden, with the size of the terminal it was written for. */
  output: (data: string, cols: number, rows: number) => void
  /** The output asks the question of the declared answer at this index. */
  answer: (index: number) => void
  portConflict: (conflict: PortConflict) => void
  /** The process ended with its exit code, null when the pty host stopped first. */
  exit: (exitCode: number | null) => void
}

/** A command started in a terminal of the pty host. */
export interface HostedPty {
  /**
   * Waits for the command to start.
   * @returns The process, null when no shell could start it.
   */
  readonly started: Promise<number | null>
  /** Why no shell could start the command. */
  readonly errors: string[]
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  /** Hides values read by the server in the output that follows. */
  remember: (entries: [string, string][]) => void
  kill: (signal: string) => void
}

/** A terminal of the pty host and the command following it. */
interface HostedEntry {
  listeners: HostedPtyListeners
  /** Settles the start of the command, null once settled. */
  settle: ((pid: number | null) => void) | null
  errors: string[]
}

/**
 * Locates the program of the pty host next to this module: built, else its source run as this process is.
 * @returns The program and the options of Node running it.
 */
function hostProgram (): { file: string, execArgv: string[] } {
  const built = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pty-host-process.js')
  if (existsSync(built)) {
    return { file: built, execArgv: [] }
  }
  return { file: built.replace(/\.js$/, '.ts'), execArgv: process.execArgv }
}

/**
 * Starts the commands of the server in the terminals of the pty host, a process of its own started on the first
 * command and again on the first command after it stopped, its commands then told they ended.
 */
export class PtyHostClient {
  private _child: ChildProcess | null = null

  private _nextId = 1

  private readonly _terminals = new Map<number, HostedEntry>()

  /**
   * Starts a command in a terminal of the pty host.
   * @param request The command.
   * @param listeners Called with what the terminal tells, from the start of the command on.
   * @returns The command, its start settled once the pty host answers.
   */
  spawn (request: Omit<PtySpawnRequest, 'type' | 'id'>, listeners: HostedPtyListeners): HostedPty {
    const id = this._nextId++
    const entry: HostedEntry = { listeners, settle: null, errors: [] }
    const started = new Promise<number | null>(resolve => {
      entry.settle = resolve
    })
    this._terminals.set(id, entry)
    try {
      this.send({ ...request, type: 'spawn', id })
    } catch (error) {
      this._terminals.delete(id)
      entry.errors.push(`The terminal host could not start: ${error instanceof Error ? error.message : String(error)}`)
      entry.settle?.(null)
      entry.settle = null
    }
    return {
      started,
      errors: entry.errors,
      write: data => this.send({ type: 'write', id, data }),
      resize: (cols, rows) => this.send({ type: 'resize', id, cols, rows }),
      remember: entries => this.send({ type: 'remember', id, entries }),
      kill: signal => this.send({ type: 'kill', id, signal })
    }
  }

  /**
   * Sends a request to the pty host, starting it when it does not run.
   * @param request The request.
   */
  private send (request: PtyHostRequest): void {
    if (!this._terminals.has(request.id)) {
      return
    }
    this.child().send(request)
  }

  /**
   * Gives the process of the pty host, started when it does not run.
   * @returns The process.
   */
  private child (): ChildProcess {
    if (this._child) {
      return this._child
    }
    const program = hostProgram()
    const child = fork(program.file, [], { execArgv: program.execArgv, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
    child.on('message', message => {
      for (const event of (message as PtyHostMessage).events) {
        this.dispatch(event)
      }
    })
    child.on('error', error => {
      logger.error('Terminals', 'Host', error.message)
      if (child.pid === undefined) {
        this.stopped(child, null, null)
      }
    })
    child.on('exit', (code, signal) => this.stopped(child, code, signal))
    this._child = child
    return child
  }

  /**
   * Hands an event of the pty host to the command of its terminal.
   * @param event The event.
   */
  private dispatch (event: PtyHostEvent): void {
    const entry = this._terminals.get(event.id)
    if (!entry) {
      return
    }
    switch (event.type) {
      case 'spawned':
        entry.settle?.(event.pid)
        entry.settle = null
        return
      case 'failed':
        entry.errors.push(...event.errors)
        this._terminals.delete(event.id)
        entry.settle?.(null)
        entry.settle = null
        return
      case 'output':
        entry.listeners.output(event.data, event.cols, event.rows)
        return
      case 'answer':
        entry.listeners.answer(event.index)
        return
      case 'portConflict':
        entry.listeners.portConflict(event.conflict)
        return
      case 'exit':
        this._terminals.delete(event.id)
        entry.listeners.exit(event.exitCode)
    }
  }

  /**
   * Tells the commands of a pty host that stopped that they ended, the next command starting another one.
   * @param child The process of the pty host.
   * @param code Its exit code.
   * @param signal The signal that stopped it.
   */
  private stopped (child: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (this._child !== child) {
      return
    }
    this._child = null
    logger.error('Terminals', 'Host', `Stopped (${signal ?? `code ${code}`}), its commands ended`)
    const entries = [...this._terminals.values()]
    this._terminals.clear()
    for (const entry of entries) {
      if (entry.settle) {
        entry.errors.push(`The terminal host stopped (${signal ?? `code ${code}`})`)
        entry.settle(null)
        entry.settle = null
      } else {
        entry.listeners.exit(null)
      }
    }
  }
}

/** The pty host of the server. */
export const ptyHost = new PtyHostClient()

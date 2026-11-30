import { spawn as spawnDetached } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { spawn as spawnPty, type IPty } from '@lydell/node-pty'
import xtermHeadless, { type Terminal as ScreenTerminal } from '@xterm/headless'
import treeKill from 'tree-kill'
import type { CommandArg, CommandInputValue, PortConflict, PortConflictAction, StreamOutputLine, StreamUpdatePayload } from '@appsys-sas/devtool-shared'
import { expandCommandArgs, logger, missingCommandInputs, replaceVariables } from '@appsys-sas/devtool-shared'
import type { WebSocket } from 'ws'
import { AnswerMatcher, type CommandAutomation, CommandSecrets } from './command-automation.js'
import { killPortOwners, PortConflictWatcher } from './ports.js'
import type { CommandStreamCreatePayload } from './types.js'
import type { DevtoolServer } from './server.js'

/** What the server adds to a command it starts itself, never asked for by an interface. */
export interface CommandStreamHooks {
  /** The automation of the command, its value blocks read when it starts. */
  automation?: CommandAutomation | null
  /** Called each time the process ends, with its exit code, -1 when it was stopped. */
  onExit?: (exitCode: number) => void
}

/** What a stream tells its listeners: each piece of output, each change of state, and its closing. */
export interface CommandStreamEvents {
  output: [StreamOutputLine]
  update: []
  close: []
}

const MAX_OUTPUT = 2048
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])
const STOP_TIMEOUT_MS = 10_000
const SCRUB_IDLE_MS = 50
const ANSI_RESET = '\u001b[0m'
const ANSI_INFO_PREFIX = '\u001b[38;5;195m\u001b[48;5;27m'

/**
 * Wraps a piece of output the devtool writes itself in the colors of its information, line by line, so that no line
 * break carries its background color onto the line it opens.
 * @param content The text.
 * @returns The text in the colors of the information, its line breaks left uncolored.
 */
export function infoContent (content: string): string {
  return content.split(/(\r?\n)/).map(part => (part === '' || /^\r?\n$/.test(part) ? part : `${ANSI_INFO_PREFIX}${part}${ANSI_RESET}`)).join('')
}

function randomSlug (): string {
  const now = Date.now()
  return `${Math.random().toString(36).slice(2)}${now.toString(36)}`
}

function shellEscapePosix (arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`
}

function normalizeKillSignal (killSignal: string | null | undefined): string | null {
  if (typeof killSignal !== 'string') {
    return null
  }

  const normalized = killSignal.trim().toUpperCase()
  if (!normalized.length) {
    return null
  }

  if (normalized.startsWith('SIG')) {
    return normalized
  }

  return `SIG${normalized}`
}

function normalizeShell (shell: string | null | undefined): string | null {
  if (typeof shell !== 'string') {
    return null
  }

  const normalized = shell.trim()
  if (!normalized.length) {
    return null
  }

  return normalized
}

function getShellCandidates (preferredShell: string | null = null): string[] {
  const candidates = [preferredShell, process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(
    (item): item is string => Boolean(item?.length)
  )

  const seen = new Set<string>()
  const unique: string[] = []
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue
    }
    seen.add(candidate)
    unique.push(candidate)
  }

  return unique
}

function canAttemptShell (shell: string): boolean {
  if (!shell.includes(path.sep)) {
    return true
  }

  return existsSync(shell)
}

function getShellArgs (shell: string, command: string): string[] {
  if (!command.length) {
    return []
  }

  const flag = shell.includes('zsh') || shell.includes('bash') ? '-lic' : '-lc'
  return [flag, command]
}

/**
 * Compares the arguments of two commands.
 * @param left The arguments of the first command, null when there is no command.
 * @param right The arguments of the second command.
 * @returns True when both commands exist with the same arguments.
 */
function areArgsEqual (left: CommandArg[] | null, right: string[]): boolean {
  if (left?.length !== right.length) {
    return false
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false
    }
  }

  return true
}

export class DevtoolCommandStream {
  private readonly server: DevtoolServer

  public readonly creationDate: number

  public readonly slug: string

  public projectSlug: string | null

  public directorySlug: string | null

  public primary: boolean

  public name: string

  /** Identifies the stream for the interface that started it. */
  public tag: string | null

  /** The agent that started the stream, null when a person did. */
  public origin: string | null

  public readonly events = new EventEmitter<CommandStreamEvents>()

  /** How many pieces of output were dropped from the start of `output`. */
  private _outputStart = 0

  /** The screen of the terminal as a person would see it, rendered once first asked for. */
  private _screen: ScreenTerminal | null = null

  private automation: CommandAutomation | null

  public args: string[]

  /** The command of the directory in the configuration the stream runs, null for any other command. */
  public command: string | null

  /** The arguments of the command of the configuration, its inputs not yet replaced; null for any other command. */
  private _template: CommandArg[] | null

  /** The values typed for the inputs of the template, in order. */
  private _inputs: CommandInputValue[]

  /** The values of the variables `%{ADT:<NAME>}` of its arguments, by name. */
  private _values: Record<string, string>

  /** Called each time the process ends, with its exit code, -1 when it was stopped. */
  private _onExit: ((exitCode: number) => void) | null = null

  public cwd: string

  public env: Record<string, string>

  public shell: string | null

  public killSignal: string | null

  public notifications: boolean

  public runningDate: number | null

  public runningArgs: string[] | null

  public stoppedDate: number | null

  public exitCode: number | null

  public portConflict: PortConflict | null

  public output: StreamOutputLine[]

  private portWatcher: PortConflictWatcher | null

  private proc: IPty | null

  private exited: Promise<void> | null

  private readonly defaultEnv: Record<string, string>

  private cols: number

  private rows: number

  /**
   * Creates a stopped command, its environment holding what every command of the devtool receives.
   * @param server The server running the command.
   */
  private constructor (server: DevtoolServer) {
    this.server = server
    this.creationDate = Date.now()
    this.slug = randomSlug()
    this.projectSlug = null
    this.directorySlug = null
    this.primary = false
    this.name = 'N/A'
    this.tag = null
    this.origin = null
    this.automation = null
    this.args = []
    this.command = null
    this._template = null
    this._inputs = []
    this._values = {}
    this.cwd = process.cwd()
    this.env = {}
    this.shell = null
    this.killSignal = null
    this.notifications = false
    this.runningDate = null
    this.runningArgs = null
    this.stoppedDate = null
    this.exitCode = null
    this.portConflict = null
    this.output = []
    this.portWatcher = null
    this.proc = null
    this.exited = null
    this.defaultEnv = {
      APPSYS_DEVTOOL: 'true',
      APPSYS_DEVTOOL_CACHE_DIR: server.config.adt.cacheDir,
      FORCE_COLOR: '3',
      TERM: 'xterm-256color'
    }
    this.cols = 120
    this.rows = 30
  }

  /**
   * Creates a command and starts it, in a terminal or detached.
   * @param server The server running the command.
   * @param data The command.
   * @param detached Whether it runs outside of any terminal.
   * @param hooks What the server adds to a command it starts itself.
   * @returns The command.
   */
  static async create (server: DevtoolServer, data: CommandStreamCreatePayload, detached = false, hooks: CommandStreamHooks = {}): Promise<DevtoolCommandStream> {
    const instance = new DevtoolCommandStream(server)
    instance._onExit = hooks.onExit ?? null
    instance.create(data)
    if (hooks.automation) {
      instance.automation = hooks.automation
    }

    if (detached) {
      instance.startDetached()
      return instance
    }

    await instance.sendUpdate()
    if (data.options?.redirect) {
      await instance.sendToWsConnections('streamRedirect', { streamSlug: instance.slug })
    }
    await instance.start({ withUpdate: false })

    return instance
  }

  /**
   * Describes the command of the stream; a command of the configuration brings its own arguments,
   * its inputs replaced by the values typed, environment and automation, and the restore of a
   * missing project or directory runs in the parent of its folder.
   * @param data The command asked for by the interface.
   * @throws When a choice the command needs has no valid value.
   */
  create ({
    projectSlug,
    directorySlug,
    primary = false,
    args,
    env = null,
    shell = null,
    killSignal = null,
    name = null,
    notifications = false,
    options = {}
  }: CommandStreamCreatePayload): void {
    let cwd = process.cwd()

    if (typeof options.cwd === 'string') {
      cwd = options.cwd
    } else if (projectSlug && this.server.config.projects[projectSlug]) {
      const project = this.server.config.projects[projectSlug]
      if (directorySlug && project.directories[directorySlug]) {
        cwd = project.directories[directorySlug].path
      } else {
        cwd = project.path
      }
    }

    const command = projectSlug && directorySlug && typeof options.command === 'string' ? this.server.config.projects[projectSlug]?.directories[directorySlug]?.extras[options.command] : undefined
    const restoredProject = projectSlug && options.restore === true ? this.server.config.projects[projectSlug] : undefined
    const missingFolder = directorySlug ? restoredProject?.directories[directorySlug] : restoredProject
    const restoreArgs = missingFolder?.missing && missingFolder.restore ? missingFolder.restore.args.map(arg => arg.replaceAll('%{ADT:PATH}', missingFolder.path)) : null
    if (restoreArgs && missingFolder) {
      cwd = path.dirname(missingFolder.path)
    }

    const inputs = (Array.isArray(options.inputs) ? options.inputs : []).map((value: unknown) => (typeof value === 'string' || typeof value === 'boolean' ? value : ''))
    const missing = command && !restoreArgs ? missingCommandInputs(command.args, inputs) : []
    if (missing.length) {
      throw new Error(`${command?.slug}: no value for ${missing.join(', ')}`)
    }

    this.projectSlug = projectSlug ?? null
    this.directorySlug = directorySlug ?? null
    this.primary = primary
    this.command = restoreArgs ? null : (command?.slug ?? null)
    this._template = restoreArgs ? null : (command?.args ?? null)
    this._inputs = inputs
    this._values = Object.fromEntries(Object.entries(options.values ?? {}).filter(([, value]) => typeof value === 'string'))
    this.args = restoreArgs ?? (this._template ? expandCommandArgs(this._template, inputs) : args)
    this.name = name ?? this.args.join(' ')
    this.tag = typeof options.tag === 'string' ? options.tag : null
    this.origin = typeof options.origin === 'string' ? options.origin : null
    this.automation = command && projectSlug && directorySlug ? this.server.commandAutomation(projectSlug, directorySlug, command.slug) : null
    this.cwd = cwd
    this.env = command?.env ?? env ?? {}
    this.shell = normalizeShell(shell) ?? this.resolveShellFromConfig() ?? normalizeShell(this.server.config.adt.shell)
    this.killSignal = normalizeKillSignal(killSignal) ?? this.resolveKillSignalFromConfig()
    this.notifications = notifications
    this.runningDate = Date.now()

    logger.info('Command', `${this.projectSlug ?? 'global'}/${this.directorySlug ?? '-'}`, this.args.join(' '))
  }

  /**
   * Starts, stops, restarts or closes the command.
   * @param update The update.
   * @param update.action What to do.
   * @param update.options.args The arguments to start with, ignored for a command of the
   * configuration, which keeps its own.
   */
  async update ({
    action,
    options = {}
  }: {
    action: 'start' | 'stop' | 'restart' | 'close'
    options?: {
      args?: string[]
    }
  }): Promise<void> {
    logger.info('Command', `${this.projectSlug ?? 'global'}/${this.directorySlug ?? '-'}`, `${action}: ${this.args.join(' ')}`)

    if (action === 'start') {
      await this.start({ args: options.args ?? this.args })
      return
    }

    if (action === 'stop') {
      await this.stop()
      return
    }

    if (action === 'restart') {
      await this.restart()
      return
    }

    if (action === 'close') {
      await this.close()
    }
  }

  /**
   * Whether the process of the command is running.
   * @returns True while it runs.
   */
  get running (): boolean {
    return this.proc !== null
  }

  /**
   * Gives the position in the whole output of the first piece still kept in `output`.
   * @returns How many pieces were dropped before it.
   */
  get outputStart (): number {
    return this._outputStart
  }

  /**
   * Gives the size of the terminal.
   * @returns Its columns and rows.
   */
  get size (): { cols: number, rows: number } {
    return { cols: this.cols, rows: this.rows }
  }

  /**
   * Renders the visible screen of the terminal, the output kept so far replayed the first time.
   * @returns The lines of the screen, trailing spaces removed.
   */
  async screen (): Promise<string> {
    if (!this._screen) {
      this._screen = new xtermHeadless.Terminal({ cols: this.cols, rows: this.rows, allowProposedApi: true })
      for (const line of this.output) {
        this._screen.write(line.content)
      }
    }
    const screen = this._screen
    await new Promise<void>(resolve => {
      screen.write('', resolve)
    })

    const buffer = screen.buffer.active
    const lines: string[] = []
    for (let row = 0; row < screen.rows; row += 1) {
      lines.push(buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? '')
    }
    return lines.join('\n').trimEnd()
  }

  writeInput (data: string): void {
    if (!this.proc) {
      return
    }
    this.proc.write(data)
  }

  /**
   * Resizes the terminal, and its rendered screen when there is one.
   * @param cols The number of columns.
   * @param rows The number of rows.
   */
  resize (cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
      return
    }

    this.cols = cols
    this.rows = rows
    this._screen?.resize(cols, rows)

    if (!this.proc) {
      return
    }

    this.proc.resize(cols, rows)
  }

  /**
   * Sends the state of the stream to one interface, or to every interface and its listeners.
   * @param wsInstance The connection of the interface, every connection when null.
   */
  async sendUpdate (wsInstance: WebSocket | null = null): Promise<void> {
    const payload: StreamUpdatePayload = {
      slug: this.slug,
      projectSlug: this.projectSlug,
      directorySlug: this.directorySlug,
      primary: this.primary,
      name: this.name,
      tag: this.tag,
      origin: this.origin,
      command: this.command,
      args: this.args,
      env: this.env,
      shell: this.shell,
      killSignal: this.killSignal,
      cwd: this.cwd,
      notifications: this.notifications,
      creationDate: this.creationDate,
      runningDate: this.runningDate,
      runningArgs: this.runningArgs,
      stoppedDate: this.stoppedDate,
      exitCode: this.exitCode,
      portConflict: this.portConflict
    }

    await this.sendToWsConnections('streamUpdate', payload, wsInstance)
    if (!wsInstance) {
      this.events.emit('update')
    }
  }

  /**
   * Forgets the output kept so far, for every interface and agent: the interfaces are told to clear their terminal,
   * a reload no longer shows it, and the screen rendered for agents starts again from the output that follows.
   */
  async clearOutput (): Promise<void> {
    this._outputStart += this.output.length
    this.output = []
    this._screen?.dispose()
    this._screen = null
    await this.sendToWsConnections('streamCleared', { slug: this.slug })
  }

  async sendOutput (output: StreamOutputLine | null = null, wsInstance: WebSocket | null = null): Promise<void> {
    await this.sendToWsConnections(
      'streamOutput',
      {
        slug: this.slug,
        output: output ? [output] : this.output,
        initial: wsInstance !== null
      },
      wsInstance
    )
  }

  /**
   * Replaces the variables of arguments whose value blocks are read: `%{ADT:CWD}` by the folder of
   * the command, the others by the values it was started with, their text never read as value blocks.
   * @param args The arguments.
   * @returns The arguments to run.
   */
  private replaceVariables (args: string[]): string[] {
    return args.map(arg => replaceVariables(arg, { ...this._values, CWD: this.cwd }))
  }

  /**
   * Starts the command outside of any terminal, leaving it running on its own.
   * @throws When no shell can start it.
   */
  private startDetached (): void {
    const finalArgs = this.replaceVariables(expandCommandArgs(this._template ?? this.args, this._inputs))
    const env = { ...process.env, ...this.defaultEnv, ...this.env }
    let child = null as ReturnType<typeof spawnDetached> | null
    const spawnErrors: string[] = []
    const preferredShell = normalizeShell(this.shell)

    if (!child) {
      if (process.platform === 'win32') {
        throw new Error(
          `Unable to spawn detached command: ${finalArgs.join(' ')}${spawnErrors.length ? ` | attempts: ${spawnErrors.join(' || ')}` : ''}`
        )
      }

      const command = finalArgs.map(shellEscapePosix).join(' ')
      for (const shell of getShellCandidates(preferredShell)) {
        if (!canAttemptShell(shell)) {
          spawnErrors.push(`shell ${shell}: not found`)
          continue
        }

        try {
          child = spawnDetached(shell, getShellArgs(shell, command), {
            cwd: this.cwd,
            env,
            detached: true,
            stdio: 'ignore'
          })
          break
        } catch (error) {
          spawnErrors.push(`shell ${shell}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (!child) {
        throw new Error(
          `Unable to spawn detached command in shells: ${finalArgs.join(' ')}${
            spawnErrors.length ? ` | attempts: ${spawnErrors.join(' || ')}` : ''
          }`
        )
      }
    }

    child.on('error', error => {
      logger.warn('CommandDetached', this.slug, error.message)
    })

    child.unref()
  }

  /**
   * Starts the process in a terminal and follows its output and exit, the values read hidden from its output
   * even when split across chunks. The value blocks of the configuration are read in its own arguments only,
   * never in the values typed for its inputs.
   * @param options What to start.
   * @param options.withUpdate Whether the new state is sent to the interfaces once started.
   * @param options.args The arguments of the command, ignored for a command of the configuration.
   * @param options.notifications Whether the interfaces notify the end of the process.
   */
  private async start ({
    withUpdate = true,
    args = this.args,
    notifications = this.notifications
  }: {
    withUpdate?: boolean
    args?: string[]
    notifications?: boolean
  } = {}): Promise<void> {
    const template = this._template ?? args
    const finalArgs = this.replaceVariables(expandCommandArgs(template, this._inputs))
    if (this.proc) {
      throw new Error('Command already running')
    }

    const secrets = new CommandSecrets({
      account: this.automation?.opAccount ?? null,
      folder: this.cwd,
      runShell: command => this.runInShell(command),
      readAuth: async value => this.server.authSession.value(value)
    })
    let resolvedArgs = finalArgs
    let resolvedEnv = this.env
    if (this.automation) {
      if (this.automation.unless && (await this.alreadyDone(this.automation.unless))) {
        await this.sendUpdate()
        return
      }

      try {
        const resolvedTemplate: CommandArg[] = []
        for (const arg of template) {
          resolvedTemplate.push(typeof arg === 'string' ? await secrets.resolve(arg) : arg)
        }
        resolvedArgs = this.replaceVariables(expandCommandArgs(resolvedTemplate, this._inputs))
        resolvedEnv = {}
        for (const [key, value] of Object.entries(this.env)) {
          resolvedEnv[key] = await secrets.resolve(value)
        }
      } catch (error) {
        secrets.close()
        await this.handleStartFailure(error)
        await this.sendUpdate()
        return
      }
    }

    await this.addOutput('info', finalArgs.length ? `Execute Command: ${finalArgs.join(' ')}\n` : 'Execute Shell\n')
    // await this.addOutput("info", this.cwd);

    const spawnOptions = {
      cwd: this.cwd,
      env: { ...process.env, ...this.defaultEnv, ...resolvedEnv },
      cols: this.cols,
      rows: this.rows,
      name: 'xterm-256color'
    } as const

    const spawnErrors: string[] = []
    const preferredShell = normalizeShell(this.shell)

    if (!this.proc) {
      if (process.platform === 'win32') {
        secrets.close()
        await this.handleStartFailure(
          new Error(
            `Unable to start command: ${finalArgs.join(' ')}${spawnErrors.length ? ` | attempts: ${spawnErrors.join(' || ')}` : ''}`
          )
        )
        await this.sendUpdate()
        return
      }

      const command = resolvedArgs.map(shellEscapePosix).join(' ')
      for (const shell of getShellCandidates(preferredShell)) {
        if (!canAttemptShell(shell)) {
          spawnErrors.push(`shell ${shell}: not found`)
          continue
        }

        try {
          this.proc = spawnPty(shell, getShellArgs(shell, command), spawnOptions)
          // await this.addOutput("info", `${preferredShell ? "Using shell" : "Using shell"}: ${shell}`);
          break
        } catch (fallbackError) {
          spawnErrors.push(`shell ${shell}: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`)
        }
      }

      if (!this.proc) {
        secrets.close()
        await this.handleStartFailure(
          new Error(
            `Unable to start command: ${finalArgs.join(' ')}${spawnErrors.length ? ` | attempts: ${spawnErrors.join(' || ')}` : ''}`
          )
        )
        await this.sendUpdate()
        return
      }
    }

    this.runningDate = Date.now()
    this.notifications = notifications
    this.runningArgs = finalArgs
    this.stoppedDate = null
    this.exitCode = null
    this.portConflict = null

    const answers = new AnswerMatcher(this.automation?.answers ?? [])
    const portWatcher = new PortConflictWatcher(this.expectedPorts())
    this.portWatcher = portWatcher
    const proc = this.proc
    const scrubber = secrets.scrubber()
    let idle: NodeJS.Timeout | null = null
    const showKept = (): void => {
      if (idle) {
        clearTimeout(idle)
        idle = null
      }
      const kept = scrubber.flush()
      if (kept) {
        void this.addOutput('stdout', kept)
      }
    }
    proc.onData(data => {
      const answer = answers.feed(data)
      if (answer !== null) {
        void this.typeAnswer(proc, secrets, answer)
      }
      if (idle) {
        clearTimeout(idle)
        idle = null
      }
      const shown = scrubber.feed(data)
      if (shown) {
        void this.addOutput('stdout', shown)
      }
      if (scrubber.pending) {
        idle = setTimeout(showKept, SCRUB_IDLE_MS)
      }
      void this.watchPorts(portWatcher, data)
    })

    this.exited = new Promise<void>(resolve => {
      proc.onExit(({ exitCode }) => {
        showKept()
        secrets.close()
        const killed = this.stoppedDate !== null
        this.exitCode = exitCode
        if (killed) {
          this.exitCode = 0
          void this.addOutput('info', 'Process killed')
        } else if (exitCode) {
          void this.addOutput('info', `Process exited with code ${exitCode}`)
        } else {
          void this.addOutput('info', 'Process exited successfully')
        }

        this.stoppedDate = Date.now()
        this.proc = null
        this.exited = null
        this.runningArgs = null

        void this.sendUpdate()
        this._onExit?.(killed ? -1 : exitCode)
        resolve()
      })
    })

    if (withUpdate) {
      await this.sendUpdate()
    }
  }

  /**
   * Runs the command whose success makes the command needless, in the same shell, and when it
   * succeeds, shows its output and marks the command as done without starting it.
   * @param unless The arguments of the check.
   * @returns True when the check succeeded.
   */
  private async alreadyDone (unless: string[]): Promise<boolean> {
    const result = await this.execInShell(this.replaceVariables(unless).map(shellEscapePosix).join(' '))
    if (result.code !== 0) {
      return false
    }

    this.runningDate = Date.now()
    await this.addOutput('stdout', `${result.stdout}${result.stderr}`.replace(/\r?\n/g, '\r\n'))
    await this.addOutput('info', `Skipped: ${unless.join(' ')} succeeded\n`)
    this.exitCode = 0
    this.stoppedDate = Date.now()
    this.runningArgs = null
    return true
  }

  /**
   * Stops the processes holding the port the command could not use, or forgets the conflict.
   * @param action What to do: stop them, stop them and run the command again, or leave them.
   */
  async resolvePortConflict (action: PortConflictAction): Promise<void> {
    const conflict = this.portConflict
    this.portConflict = null
    if (!conflict || action === 'dismiss') {
      await this.sendUpdate()
      return
    }

    const errors = await killPortOwners(conflict.owners)
    const pids = conflict.owners.map(owner => owner.pid).join(', ')
    await this.addOutput('info', errors.length ? `Port ${conflict.port} not freed: ${errors.join(', ')}` : `Port ${conflict.port} freed: stopped pid ${pids}`)
    await this.sendUpdate()
    if (action === 'killAndRestart' && !errors.length) {
      await this.update({ action: this.proc ? 'restart' : 'start' })
    }
  }

  /**
   * Gives the ports of this machine the services of the directory of the command send requests to.
   * @returns The ports, none when the command belongs to no directory.
   */
  private expectedPorts (): number[] {
    const directory = this.projectSlug && this.directorySlug ? this.server.config.projects[this.projectSlug]?.directories[this.directorySlug] : undefined
    const localTargets = Object.values(directory?.loadBalancer ?? {})
      .flatMap(rule => rule.targets.map(target => new URL(target)))
      .filter(url => LOCAL_HOSTNAMES.has(url.hostname) && url.port)
    return [...new Set(localTargets.map(url => Number(url.port)))]
  }

  /**
   * Reports the port a run of the command could not use once its output tells so.
   * @param watcher Follows the output of the run.
   * @param data Output of the run.
   */
  private async watchPorts (watcher: PortConflictWatcher, data: string): Promise<void> {
    const conflict = await watcher.feed(data)
    if (conflict && this.portWatcher === watcher) {
      this.portConflict = conflict
      await this.sendUpdate()
    }
  }

  /**
   * Runs a shell command in the shell, folder and environment of the command, without terminal.
   * @param command The shell command.
   * @returns Its exit code, null when it could not run, and its outputs.
   */
  private execInShell (command: string): Promise<{ code: number | null, stdout: string, stderr: string }> {
    const shell = getShellCandidates(normalizeShell(this.shell)).find(canAttemptShell)
    if (!shell) {
      return Promise.resolve({ code: null, stdout: '', stderr: 'No shell found' })
    }

    return new Promise(resolve => {
      const child = spawnDetached(shell, getShellArgs(shell, command), { cwd: this.cwd, env: { ...process.env, ...this.defaultEnv, ...this.env } })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
      child.on('error', error => resolve({ code: null, stdout, stderr: error.message }))
      child.on('close', code => resolve({ code, stdout, stderr }))
    })
  }

  /**
   * Runs a shell command in the shell of the command and gives its standard output.
   * @param command The shell command.
   * @returns Its standard output.
   */
  private async runInShell (command: string): Promise<string> {
    const result = await this.execInShell(command)
    if (result.code !== 0) {
      const reason = result.stderr.trim().split('\n').at(-1)
      throw new Error(`$(${command}) failed${reason ? `: ${reason}` : ` with code ${result.code}`}`)
    }
    return result.stdout
  }

  /**
   * Types an answer into a running command once its value blocks are read, showing why when they
   * cannot be.
   * @param proc The process of the command.
   * @param secrets Reads the value blocks.
   * @param answer The answer.
   */
  private async typeAnswer (proc: IPty, secrets: CommandSecrets, answer: string): Promise<void> {
    try {
      const value = await secrets.resolve(answer)
      if (this.proc === proc) {
        proc.write(`${value}\r`)
      }
    } catch (error) {
      await this.addOutput('info', `${error instanceof Error ? error.message : String(error)}\n`)
    }
  }

  /**
   * Marks the command as failed before it could start, showing why.
   * @param error Why it could not start.
   */
  private async handleStartFailure (error: unknown): Promise<void> {
    this.exitCode = 127
    this.runningArgs = null
    this.runningDate = Date.now()
    this.stoppedDate = Date.now()
    this.proc = null

    const message = error instanceof Error ? error.message : 'Unable to start process'
    await this.addOutput('stderr', `${message}\r\n`)
    await this.addOutput('info', 'Process failed to start')
  }

  private resolveKillSignalFromConfig (): string | null {
    if (!this.projectSlug || !this.directorySlug) {
      return null
    }

    const project = this.server.config.projects[this.projectSlug]
    if (!project) {
      return null
    }

    const directory = project.directories[this.directorySlug]
    if (!directory) {
      return null
    }

    if (this.primary && areArgsEqual(directory.args, this.args)) {
      return normalizeKillSignal(directory.killSignal)
    }

    const extras = Object.values(directory.extras)
    for (const extra of extras) {
      if (extra.name === this.name && areArgsEqual(extra.args, this.args)) {
        return normalizeKillSignal(extra.killSignal)
      }
    }

    for (const extra of extras) {
      if (areArgsEqual(extra.args, this.args)) {
        return normalizeKillSignal(extra.killSignal)
      }
    }

    for (const extra of extras) {
      if (extra.name === this.name) {
        return normalizeKillSignal(extra.killSignal)
      }
    }

    return null
  }

  private resolveShellFromConfig (): string | null {
    if (!this.projectSlug || !this.directorySlug) {
      return null
    }

    const project = this.server.config.projects[this.projectSlug]
    if (!project) {
      return null
    }

    const directory = project.directories[this.directorySlug]
    if (!directory) {
      return null
    }

    if (this.primary && areArgsEqual(directory.args, this.args)) {
      return normalizeShell(directory.shell)
    }

    const extras = Object.values(directory.extras)
    for (const extra of extras) {
      if (extra.name === this.name && areArgsEqual(extra.args, this.args)) {
        return normalizeShell(extra.shell)
      }
    }

    for (const extra of extras) {
      if (areArgsEqual(extra.args, this.args)) {
        return normalizeShell(extra.shell)
      }
    }

    for (const extra of extras) {
      if (extra.name === this.name) {
        return normalizeShell(extra.shell)
      }
    }

    return normalizeShell(directory.shell)
  }

  /**
   * Stops the process and waits for it to exit, killing it when it outlives the stop timeout.
   */
  private async stop (): Promise<void> {
    if (!this.proc || !this.exited) {
      return
    }

    const signal = normalizeKillSignal(this.killSignal) ?? this.resolveKillSignalFromConfig() ?? 'SIGTERM'
    this.killSignal = signal

    await this.addOutput('info', `Killing the process (${signal})...`)
    this.stoppedDate = Date.now()
    const exited = this.exited
    await this.killTree(this.proc.pid, signal)

    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(true), STOP_TIMEOUT_MS)
      })
    ])
    clearTimeout(timer)

    if (timedOut && this.proc) {
      await this.addOutput('info', `Still running after ${STOP_TIMEOUT_MS / 1000}s, killing the process (SIGKILL)...`)
      await this.killTree(this.proc.pid, 'SIGKILL')
      await exited
    }
  }

  /**
   * Sends a signal to a process and its descendants, falling back to the process alone.
   * @param pid The process.
   * @param signal The signal.
   */
  private async killTree (pid: number, signal: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      treeKill(pid, signal, error => {
        if (error) {
          reject(error)
          return
        }
        resolve()
      })
    }).catch(async (error: unknown) => {
      await this.addOutput('stderr', error instanceof Error ? error.message : 'Unable to kill process')
      this.proc?.kill(signal)
    })
  }

  /**
   * Stops the process, waits for it to exit, then starts it again with the same arguments.
   */
  private async restart (): Promise<void> {
    const args = this.runningArgs ?? this.args
    await this.stop()
    await this.addOutput('info', 'Restarting process...')
    await this.start({ args })
  }

  /**
   * Removes the stopped stream from the server and the interfaces, and tells its listeners.
   * @throws When the process still runs.
   */
  private async close (): Promise<void> {
    if (this.proc) {
      throw new Error('Process not stopped')
    }
    this.server.removeCommandStream(this.slug)
    await this.sendToWsConnections('streamRemove', { slug: this.slug })
    this.events.emit('close')
    this.events.removeAllListeners()
    this._screen?.dispose()
    this._screen = null
  }

  /**
   * Keeps a piece of output, sends it to the interfaces and the listeners and renders it on the
   * screen, dropping the oldest pieces beyond the limit.
   * @param type The kind of output.
   * @param content The text, information wrapped in its colors.
   */
  private async addOutput (type: StreamOutputLine['type'], content: string): Promise<void> {
    if (type === 'info') {
      content = infoContent(content)
    }

    const output: StreamOutputLine = {
      date: Date.now(),
      type,
      content
    }

    this.output.push(output)
    this._screen?.write(content)
    this.events.emit('output', output)
    await this.sendOutput(output)

    while (this.output.length > MAX_OUTPUT) {
      this.output.shift()
      this._outputStart += 1
    }
  }

  private async sendToWsConnections (type: string, data: unknown, wsInstance: WebSocket | null = null): Promise<void> {
    await this.server.http.sendToWsConnections(type, data, wsInstance)
  }
}

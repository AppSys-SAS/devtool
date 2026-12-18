import { spawn as spawnDetached } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import path from 'node:path'
import xtermHeadless, { type Terminal as ScreenTerminal } from '@xterm/headless'
import treeKill from 'tree-kill'
import type { CommandArg, CommandInputValue, DirectoryExtra, GitRepositorySetting, PortConflict, PortConflictAction, ProjectRestore, StreamOutdated, StreamOutputLine, StreamUpdatePayload } from '@appsys-sas/devtool-shared'
import { commandInputs, expandCommandArgs, logger, missingCommandInputs, replaceVariables } from '@appsys-sas/devtool-shared'
import type { WebSocket } from 'ws'
import { automationValues, type CommandAutomation, CommandSecrets } from './command-automation.js'
import { killPortOwners } from './ports.js'
import { type HostedPty, ptyHost } from './pty-host-client.js'
import { TerminalViewers } from './terminal-viewers.js'
import type { CommandStreamCreatePayload } from './types.js'
import type { DevtoolServer } from './server.js'
import { realPathOf } from './utils.js'

/** What the server adds to a command it starts itself, never asked for by an interface. */
export interface CommandStreamHooks {
  /** The automation of the command, its value blocks read when it starts. */
  automation?: CommandAutomation | null
  /** Called each time the process ends, with its exit code, -1 when it was stopped. */
  onExit?: (exitCode: number) => void
  /** Called each time the command is skipped, the `unless` check of its automation succeeding. */
  onSkip?: () => void
}

/** What a stream tells its listeners: each piece of output, each change of state, and its closing. */
export interface CommandStreamEvents {
  output: [StreamOutputLine]
  update: []
  close: []
}

const PIECE_OVERHEAD = 64
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])
const STOP_TIMEOUT_MS = 10_000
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

/**
 * Gives what a stream takes from a command of the configuration, to tell once the configuration gives it other values.
 * @param command The command.
 * @param automation What the server does on its own around the command, null when it declares nothing.
 * @returns Its arguments, environment and automation, its patterns by text and flags, as one text.
 */
function takenValues (command: DirectoryExtra, automation: CommandAutomation | null): string {
  return JSON.stringify({ args: command.args, env: command.env, automation: automationValues(automation) })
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

/**
 * Finds a repository of `adt.git.repositories` whose folder is missing, with the command bringing it back.
 * @param repositories The repositories of the configuration.
 * @param folder The folder naming the repository.
 * @returns The folder, whether it is missing and its restore, undefined when the configuration names no such repository.
 */
function missingRepository (repositories: readonly GitRepositorySetting[], folder: string): { path: string, missing: boolean, restore: ProjectRestore | null } | undefined {
  const entry = repositories.find(repository => repository.path === folder)
  return entry && { path: entry.path, missing: !existsSync(entry.path), restore: entry.restore }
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

  /** The bytes `output` is counted for against the history of the terminals. */
  private _outputLength = 0

  /** Sends the output to the interfaces showing the terminal. */
  private readonly _viewers: TerminalViewers

  /** The screen of the terminal as a person would see it, rendered once first asked for. */
  private _screen: ScreenTerminal | null = null

  /** The size the output written to the screen last was written for. */
  private _screenSize = { cols: 0, rows: 0 }

  /** The characters written to the screen since it was read last. */
  private _screenUnread = 0

  /** The screens being read and how many reads each, disposed by their last read once forgotten meanwhile. */
  private readonly _screensRead = new Map<ScreenTerminal, number>()

  private automation: CommandAutomation | null

  public args: string[]

  /** The command of the directory in the configuration the stream runs, null for any other command. */
  public command: string | null

  /** The arguments of the command of the configuration, its inputs not yet replaced; null for any other command. */
  private _template: CommandArg[] | null

  /** The values typed for the inputs of the template, in order. */
  private _inputs: CommandInputValue[]

  /** The arguments, environment and automation of the command of the configuration the stream took, null for any other command. */
  private _taken: string | null = null

  /** How the interfaces were last told the configuration changed the command since it was taken. */
  private _toldOutdated: StreamOutdated | null = null

  /** The values of the variables `%{ADT:<NAME>}` of its arguments, by name. */
  private _values: Record<string, string>

  /** Called each time the process ends, with its exit code, -1 when it was stopped. */
  private _onExit: ((exitCode: number) => void) | null = null

  /** Called each time the command is skipped, the `unless` check of its automation succeeding. */
  private _onSkip: (() => void) | null = null

  public cwd: string

  /** The real path of the folder its process was last started in, links followed then, null before any start. */
  public launchedIn: string | null = null

  public env: Record<string, string>

  public shell: string | null

  public killSignal: string | null

  public notifications: boolean

  public runningDate: number | null

  public runningArgs: string[] | null

  public stoppedDate: number | null

  /** Whether a stop of the running process was asked, its end then told as killed. */
  private _stopAsked = false

  public exitCode: number | null

  public portConflict: PortConflict | null

  public output: StreamOutputLine[]

  private proc: HostedPty | null

  /** The starts in progress, during which the stream cannot be closed. */
  private _starting = 0

  /** Whether a launch is being prepared, from reading what it needs until its process is given. */
  private _launching = false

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
    this._viewers = new TerminalViewers(this.slug, () => ({ start: this._outputStart, lines: this.output, shown: this.server.config.adt.terminals.scrollback + this.rows }), (viewer, type, data) => {
      void this.sendToWsConnections(type, data, viewer as WebSocket)
    })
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
   * @param register Keeps a terminal among the streams of the server before it is announced and started, so that the
   * messages of the interfaces reach it from the start.
   * @returns The command.
   */
  static async create (server: DevtoolServer, data: CommandStreamCreatePayload, detached = false, hooks: CommandStreamHooks = {}, register: (stream: DevtoolCommandStream) => void = () => undefined): Promise<DevtoolCommandStream> {
    const instance = new DevtoolCommandStream(server)
    instance._onExit = hooks.onExit ?? null
    instance._onSkip = hooks.onSkip ?? null
    instance.create(data)
    if (hooks.automation) {
      instance.automation = hooks.automation
    }

    if (detached) {
      instance.startDetached()
      return instance
    }

    instance._starting += 1
    try {
      register(instance)
      await instance.sendUpdate()
      if (data.options?.redirect) {
        await instance.sendToWsConnections('streamRedirect', { streamSlug: instance.slug })
      }
      await instance.start({ withUpdate: false })
    } finally {
      instance._starting -= 1
    }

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
    const missingFolder = typeof options.restoreRepository === 'string'
      ? missingRepository(this.server.config.adt.git.repositories, options.restoreRepository)
      : directorySlug ? restoredProject?.directories[directorySlug] : restoredProject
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
    this._taken = command && !restoreArgs ? takenValues(command, this.automation) : null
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
      if (!this.proc && !this._launching) {
        this.takeConfiguredCommand()
      }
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
   * Gives the command of the configuration the stream runs, as the configuration read last declares it.
   * @returns The command, undefined for any other command or one the configuration no longer declares.
   */
  private configuredCommand (): DirectoryExtra | undefined {
    if (this._taken === null || !this.command || !this.projectSlug || !this.directorySlug) {
      return undefined
    }
    return this.server.config.projects[this.projectSlug]?.directories[this.directorySlug]?.extras[this.command]
  }

  /**
   * Gives what the configuration read last gives the command of the configuration the stream runs.
   * @param command The command, as the configuration read last declares it.
   * @returns Its arguments, environment and automation, as one text.
   */
  private configuredValues (command: DirectoryExtra): string {
    return takenValues(command, this.server.commandAutomation(this.projectSlug!, this.directorySlug!, command.slug))
  }

  /**
   * Tells how the configuration read last changed the command of the configuration the stream runs since it was
   * taken: other arguments, environment or automation, or other inputs, which the values typed no longer fit.
   * @returns `values` when the next start or restart takes the new values, `inputs` when the command must be started
   * again from its project, null when nothing changed.
   */
  get outdated (): StreamOutdated | null {
    const command = this.configuredCommand()
    if (!command || this.configuredValues(command) === this._taken) {
      return null
    }
    return JSON.stringify(commandInputs(command.args)) === JSON.stringify(commandInputs(this._template ?? [])) ? 'values' : 'inputs'
  }

  /**
   * Takes the arguments, environment and automation the configuration read last gives the command of the
   * configuration the stream runs, the values typed for its inputs kept. A command whose inputs changed keeps what it
   * took, telling its terminal to start it again from its project, as the values typed fit its former inputs only.
   */
  private takeConfiguredCommand (): void {
    const command = this.configuredCommand()
    const outdated = this.outdated
    if (!command || outdated === null) {
      return
    }
    if (outdated === 'inputs') {
      this.addOutput('info', 'The inputs of the command changed in the configuration: start it again from its project to take its new values.')
      return
    }
    this._template = command.args
    this._taken = this.configuredValues(command)
    this.args = expandCommandArgs(command.args, this._inputs)
    this.env = command.env
    this.automation = this.server.commandAutomation(this.projectSlug!, this.directorySlug!, command.slug)
  }

  /**
   * Tells the interfaces how the configuration changed the command since it was taken, once that changes.
   */
  async configChanged (): Promise<void> {
    if (this.outdated !== this._toldOutdated) {
      await this.sendUpdate()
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
   * Renders the visible screen of the terminal, the output kept so far replayed the first time, each piece at the
   * size it was written for.
   * @returns The lines of the screen, trailing spaces removed.
   */
  async screen (): Promise<string> {
    if (!this._screen) {
      this._screen = new xtermHeadless.Terminal({ cols: this.cols, rows: this.rows, allowProposedApi: true })
      this._screenSize = { cols: this.cols, rows: this.rows }
      for (const line of this.output) {
        this.writeScreen(line, false)
      }
    }
    this._screenUnread = 0
    const screen = this._screen
    this._screensRead.set(screen, (this._screensRead.get(screen) ?? 0) + 1)
    await new Promise<void>(resolve => {
      screen.write('', resolve)
    })
    const reads = (this._screensRead.get(screen) ?? 1) - 1
    if (reads) {
      this._screensRead.set(screen, reads)
    } else {
      this._screensRead.delete(screen)
    }
    if (this._screen === screen && (screen.cols !== this.cols || screen.rows !== this.rows)) {
      screen.resize(this.cols, this.rows)
      this._screenSize = { cols: this.cols, rows: this.rows }
    }

    const buffer = screen.buffer.active
    const lines: string[] = []
    for (let row = 0; row < screen.rows; row += 1) {
      lines.push(buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? '')
    }
    if (this._screen !== screen && !this._screensRead.has(screen)) {
      screen.dispose()
    }
    return lines.join('\n').trimEnd()
  }

  /**
   * Forgets the screen rendered for agents, disposed at once unless a read of it is in progress, which disposes it.
   */
  private dropScreen (): void {
    const screen = this._screen
    this._screen = null
    this._screenUnread = 0
    if (screen && !this._screensRead.has(screen)) {
      screen.dispose()
    }
  }

  /**
   * Writes a piece of output to the screen rendered for agents, at the size it was written for, dropping the screen
   * once more output than the history went unread, to be rendered again on the next read.
   * @param line The piece.
   * @param unread Whether the piece counts as output left unread, false while the output kept is replayed.
   */
  private writeScreen (line: StreamOutputLine, unread = true): void {
    const screen = this._screen
    if (!screen) {
      return
    }
    this._screenUnread += unread ? line.content.length : 0
    if (this._screenUnread > this.server.config.adt.terminals.history) {
      this.dropScreen()
      return
    }
    if (line.cols !== this._screenSize.cols || line.rows !== this._screenSize.rows) {
      const { cols, rows } = line
      this._screenSize = { cols, rows }
      screen.write('', () => screen.resize(cols, rows))
    }
    screen.write(line.content)
  }

  /**
   * Types text into the running command.
   * @param data The text.
   */
  writeInput (data: string): void {
    if (!this.proc) {
      return
    }
    this.proc.write(data)
  }

  /**
   * Resizes the terminal; its rendered screen follows with the output written for the new size, or when read.
   * @param cols The number of columns.
   * @param rows The number of rows.
   */
  resize (cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
      return
    }

    this.cols = cols
    this.rows = rows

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
    const outdated = this.outdated
    if (!wsInstance) {
      this._toldOutdated = outdated
    }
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
      outdated,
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
    this._outputLength = 0
    this.dropScreen()
    this._viewers.cleared()
    await this.sendToWsConnections('streamCleared', { slug: this.slug })
  }

  /**
   * Starts sending the output to an interface showing the terminal, from the output kept.
   * @param ws The connection of the interface.
   */
  subscribe (ws: WebSocket): void {
    this._viewers.subscribe(ws)
  }

  /**
   * Stops sending the output to an interface, such as one no longer showing the terminal or whose connection closed.
   * @param ws The connection of the interface.
   */
  unsubscribe (ws: WebSocket): void {
    this._viewers.unsubscribe(ws)
  }

  /**
   * Takes the acknowledgement of output an interface has shown, sending it what follows.
   * @param ws The connection of the interface.
   * @param subscription The subscription the output was sent for.
   * @param characters The characters shown.
   */
  acknowledge (ws: WebSocket, subscription: number, characters: number): void {
    this._viewers.acknowledge(ws, subscription, characters)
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
    const refusal = this.server.startRefusal(this.cwd)
    if (refusal) {
      throw new Error(refusal)
    }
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
   * Starts the process, the stream refusing to close until the start is over.
   * @param options What to start.
   */
  private async start (options: Parameters<DevtoolCommandStream['launch']>[0] = {}): Promise<void> {
    this._starting += 1
    try {
      await this.launch(options)
    } finally {
      this._starting -= 1
    }
  }

  /**
   * Starts the process in a terminal, one launch at a time: a launch asked while another one is being prepared does
   * nothing but tell the terminal.
   * @param options What to start.
   * @param options.withUpdate Whether the new state is sent to the interfaces once started.
   * @param options.args The arguments of the command, ignored for a command of the configuration.
   * @param options.notifications Whether the interfaces notify the end of the process.
   * @throws When the process already runs.
   */
  private async launch ({
    withUpdate = true,
    args = this.args,
    notifications = this.notifications
  }: {
    withUpdate?: boolean
    args?: string[]
    notifications?: boolean
  } = {}): Promise<void> {
    if (this.proc) {
      throw new Error('Command already running')
    }
    if (this._launching) {
      this.addOutput('info', 'The command is already starting.')
      return
    }
    this._launching = true
    try {
      await this.prepareAndSpawn({ withUpdate, args, notifications })
    } finally {
      this._launching = false
    }
  }

  /**
   * Reads what the command needs, then starts its process in a terminal and follows its output and exit, with the
   * arguments, inputs, environment and automation the stream holds when it begins, the values read hidden from its
   * output even when split across chunks. The value blocks of the configuration are read in its own arguments only,
   * never in the values typed for its inputs.
   * @param options What to start.
   * @param options.withUpdate Whether the new state is sent to the interfaces once started.
   * @param options.args The arguments of the command, ignored for a command of the configuration.
   * @param options.notifications Whether the interfaces notify the end of the process.
   */
  private async prepareAndSpawn ({ withUpdate, args, notifications }: { withUpdate: boolean, args: string[], notifications: boolean }): Promise<void> {
    const template = this._template ?? args
    const { env, automation, _inputs: inputs } = this
    const finalArgs = this.replaceVariables(expandCommandArgs(template, inputs))
    if (this.refuseStart()) {
      await this.sendUpdate()
      return
    }

    const secrets = new CommandSecrets({
      account: automation?.opAccount ?? null,
      folder: this.cwd,
      runShell: command => this.runInShell(command),
      readAuth: async value => this.server.authSession.value(value)
    })
    let resolvedArgs = finalArgs
    let resolvedEnv = env
    if (automation) {
      if (automation.unless && (await this.alreadyDone(automation.unless))) {
        secrets.close()
        this._onSkip?.()
        await this.sendUpdate()
        return
      }

      try {
        const resolvedTemplate: CommandArg[] = []
        for (const arg of template) {
          resolvedTemplate.push(typeof arg === 'string' ? await secrets.resolve(arg) : arg)
        }
        resolvedArgs = this.replaceVariables(expandCommandArgs(resolvedTemplate, inputs))
        resolvedEnv = {}
        for (const [key, value] of Object.entries(env)) {
          resolvedEnv[key] = await secrets.resolve(value)
        }
      } catch (error) {
        secrets.close()
        this.handleStartFailure(error)
        await this.sendUpdate()
        return
      }
    }
    if (this.refuseStart()) {
      secrets.close()
      await this.sendUpdate()
      return
    }
    this.launchedIn = realPathOf(this.cwd)

    this.addOutput('info', finalArgs.length ? `Execute Command: ${finalArgs.join(' ')}\n` : 'Execute Shell\n')
    // await this.addOutput("info", this.cwd);

    const spawnErrors: string[] = []
    if (process.platform === 'win32') {
      secrets.close()
      this.handleStartFailure(new Error(`Unable to start command: ${finalArgs.join(' ')}`))
      await this.sendUpdate()
      return
    }

    const command = resolvedArgs.map(shellEscapePosix).join(' ')
    const attempts: { file: string, args: string[] }[] = []
    for (const shell of getShellCandidates(normalizeShell(this.shell))) {
      if (canAttemptShell(shell)) {
        attempts.push({ file: shell, args: getShellArgs(shell, command) })
      } else {
        spawnErrors.push(`shell ${shell}: not found`)
      }
    }

    this.runningDate = Date.now()
    this.notifications = notifications
    this.runningArgs = finalArgs
    this.stoppedDate = null
    this._stopAsked = false
    this.exitCode = null
    this.portConflict = null

    const answers = automation?.answers ?? []
    let exited = (): void => undefined
    this.exited = new Promise<void>(resolve => {
      exited = resolve
    })
    const proc: HostedPty = ptyHost.spawn(
      {
        attempts,
        cwd: this.cwd,
        env: { ...process.env, ...this.defaultEnv, ...resolvedEnv } as Record<string, string>,
        cols: this.cols,
        rows: this.rows,
        secrets: secrets.entries(),
        answers: answers.map(answer => ({ source: answer.pattern.source, flags: answer.pattern.flags })),
        ports: this.expectedPorts(),
        serverPid: process.pid,
        history: this.server.config.adt.terminals.history
      },
      {
        output: (data, cols, rows) => {
          this.addOutput('stdout', data, { cols, rows })
        },
        answer: index => {
          void this.typeAnswer(proc, secrets, answers[index].value)
        },
        portConflict: conflict => {
          if (this.proc === proc) {
            this.portConflict = conflict
            void this.sendUpdate()
          }
        },
        exit: exitCode => {
          secrets.close()
          const killed = this._stopAsked
          this._stopAsked = false
          this.exitCode = exitCode ?? 1
          if (exitCode === null) {
            this.addOutput('info', 'Process lost: the terminal host stopped')
          } else if (killed) {
            this.exitCode = 0
            this.addOutput('info', 'Process killed')
          } else if (exitCode) {
            this.addOutput('info', `Process exited with code ${exitCode}`)
          } else {
            this.addOutput('info', 'Process exited successfully')
          }

          this.stoppedDate = Date.now()
          this.proc = null
          this.exited = null
          this.runningArgs = null

          void this.sendUpdate()
          this._onExit?.(killed ? -1 : (exitCode ?? 1))
          exited()
        }
      }
    )
    this.proc = proc

    if ((await proc.started) === null) {
      secrets.close()
      this.proc = null
      this.exited = null
      exited()
      const errors = [...spawnErrors, ...proc.errors]
      this.handleStartFailure(new Error(`Unable to start command: ${finalArgs.join(' ')}${errors.length ? ` | attempts: ${errors.join(' || ')}` : ''}`))
      await this.sendUpdate()
      return
    }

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
    this.addOutput('stdout', `${result.stdout}${result.stderr}`.replace(/\r?\n/g, '\r\n'))
    this.addOutput('info', `Skipped: ${unless.join(' ')} succeeded\n`)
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
    this.addOutput('info', errors.length ? `Port ${conflict.port} not freed: ${errors.join(', ')}` : `Port ${conflict.port} freed: stopped pid ${pids}`)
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
   * Types an answer into a running command once its value blocks are read, the values read hidden in the output
   * before the answer is typed, showing why when they cannot be read.
   * @param proc The process of the command.
   * @param secrets Reads the value blocks.
   * @param answer The answer.
   */
  private async typeAnswer (proc: HostedPty, secrets: CommandSecrets, answer: string): Promise<void> {
    try {
      const value = await secrets.resolve(answer)
      if (this.proc === proc) {
        proc.remember(secrets.entries())
        proc.write(`${value}\r`)
      }
    } catch (error) {
      this.addOutput('info', `${error instanceof Error ? error.message : String(error)}\n`)
    }
  }

  /**
   * Marks the command as failed when no command may start in its folder, showing why.
   * @returns True when it may not start.
   */
  private refuseStart (): boolean {
    const refusal = this.server.startRefusal(this.cwd)
    if (refusal) {
      this.handleStartFailure(new Error(refusal))
    }
    return refusal !== null
  }

  /**
   * Marks the command as failed before it could start, showing why, and tells its end to whoever follows it.
   * @param error Why it could not start.
   */
  private handleStartFailure (error: unknown): void {
    this.exitCode = 127
    this.runningArgs = null
    this.runningDate = Date.now()
    this.stoppedDate = Date.now()
    this.proc = null

    const message = error instanceof Error ? error.message : 'Unable to start process'
    this.addOutput('stderr', `${message}\r\n`)
    this.addOutput('info', 'Process failed to start')
    this._onExit?.(this.exitCode)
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
   * Stops the process and waits for it to exit, killing it when it outlives the stop timeout; the command stays
   * running until the process has exited, and a stop asked again meanwhile only waits for that exit.
   */
  private async stop (): Promise<void> {
    const proc = this.proc
    if (!proc || this.exited === null) {
      return
    }
    const pid = await proc.started
    if (pid === null || this.exited === null) {
      return
    }
    const exited = this.exited
    if (this._stopAsked) {
      await exited
      return
    }

    const signal = normalizeKillSignal(this.killSignal) ?? this.resolveKillSignalFromConfig() ?? 'SIGTERM'
    this.killSignal = signal

    this.addOutput('info', `Killing the process (${signal})...`)
    this._stopAsked = true
    await this.killTree(proc, pid, signal)

    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(true), STOP_TIMEOUT_MS)
      })
    ])
    clearTimeout(timer)

    if (timedOut && this.proc === proc) {
      this.addOutput('info', `Still running after ${STOP_TIMEOUT_MS / 1000}s, killing the process (SIGKILL)...`)
      await this.killTree(proc, pid, 'SIGKILL')
      await exited
    }
  }

  /**
   * Sends a signal to a process and its descendants, falling back to the process alone.
   * @param proc The terminal running the process.
   * @param pid The process.
   * @param signal The signal.
   */
  private async killTree (proc: HostedPty, pid: number, signal: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      treeKill(pid, signal, error => {
        if (error) {
          reject(error)
          return
        }
        resolve()
      })
    }).catch((error: unknown) => {
      this.addOutput('stderr', error instanceof Error ? error.message : 'Unable to kill process')
      proc.kill(signal)
    })
  }

  /**
   * Stops the process, waits for it to exit, then starts it again, the stream refusing to close meanwhile: a command
   * of the configuration with the values the configuration read last gives it, any other with the same arguments.
   * Nothing is stopped while a launch is being prepared, the terminal told.
   */
  private async restart (): Promise<void> {
    if (this._launching) {
      this.addOutput('info', 'The command is already starting.')
      return
    }
    const args = this.runningArgs ?? this.args
    this._starting += 1
    try {
      await this.stop()
      if (!this.proc) {
        this.takeConfiguredCommand()
      }
      this.addOutput('info', 'Restarting process...')
      await this.start({ args })
    } finally {
      this._starting -= 1
    }
  }

  /**
   * Removes the stopped stream from the server and the interfaces, and tells its listeners.
   * @throws When the process still runs or is being started.
   */
  private async close (): Promise<void> {
    if (this.proc) {
      throw new Error('Process not stopped')
    }
    if (this._starting) {
      throw new Error('Process starting')
    }
    this.server.removeCommandStream(this.slug)
    await this.sendToWsConnections('streamRemove', { slug: this.slug })
    this.events.emit('close')
    this.events.removeAllListeners()
    this.dropScreen()
  }

  /**
   * Keeps a piece of output, sends it to the interfaces showing the terminal and the listeners and renders it on the
   * screen, dropping the oldest pieces beyond the history of the terminals.
   * @param type The kind of output.
   * @param content The text, information wrapped in its colors.
   * @param size The size of the terminal the output was written for, its current size by default.
   * @param size.cols The columns.
   * @param size.rows The rows.
   */
  private addOutput (type: StreamOutputLine['type'], content: string, size: { cols: number, rows: number } = { cols: this.cols, rows: this.rows }): void {
    if (type === 'info') {
      content = infoContent(content)
    }

    const output: StreamOutputLine = {
      date: Date.now(),
      type,
      content,
      cols: size.cols,
      rows: size.rows
    }

    this.output.push(output)
    this._outputLength += content.length + PIECE_OVERHEAD
    while (this._outputLength > this.server.config.adt.terminals.history && this.output.length > 1) {
      const dropped = this.output.shift()
      this._outputLength -= (dropped?.content.length ?? 0) + PIECE_OVERHEAD
      this._outputStart += 1
    }
    this.writeScreen(output)
    this.events.emit('output', output)
    this._viewers.added(output, this.server.http.openConnections())
  }

  private async sendToWsConnections (type: string, data: unknown, wsInstance: WebSocket | null = null): Promise<void> {
    await this.server.http.sendToWsConnections(type, data, wsInstance)
  }
}

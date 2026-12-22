import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import type { BootstrapStatus, BootstrapTaskPayload, CommandArg, CommandInputValue } from '@appsys-sas/devtool-shared'
import { defaultCommandInputs, expandCommandArgs, logger, missingCommandInputs, replaceVariables, stripAnsi } from '@appsys-sas/devtool-shared'
import { Cron } from 'croner'
import { type AuthReader, automationValues, type CommandAutomation, CommandSecrets } from './command-automation.js'
import type { CommandStreamHooks, DevtoolCommandStream } from './command-stream.js'
import { devtoolEnvironment, execInShell, readFromShell, shellEscapePosix, type ShellPlace } from './shell-command.js'
import type { CommandStreamCreatePayload } from './types.js'

/** How long a check may run, its value blocks read included. */
const CHECK_TIMEOUT_MS = 120_000
/** The exit codes of a shell for a program it cannot run or does not find. */
const NOT_RUN_EXIT_CODES = [126, 127]
/** What a shell adds to the number of the signal ending its command to give its exit code. */
const SIGNAL_EXIT_BASE = 128

/** What an entry of the bootstrap runs: a command of the configuration or a command line of its own. */
export interface BootstrapCommand {
  /** The command of the configuration, null for a command line. */
  target: BootstrapTaskPayload['command']
  args: CommandArg[]
  env: Record<string, string>
  cwd: string
  shell: string | null
  killSignal: string | null
  notifications: boolean
  automation: CommandAutomation | null
}

/** An entry of the bootstrap: an action to run when its check fails. */
export interface BootstrapEntry {
  slug: string
  name: string
  action: BootstrapCommand
  /** Tells with exit code 0 that nothing is to be done. */
  check: BootstrapCommand
  /** Whether it is checked when the server starts. */
  startup: boolean
  /** When it is checked while the server runs, null for never. */
  cron: string | null
  /** Whether the developer is asked before the action runs. */
  confirm: boolean
  /** Whether the action runs in a dialog rather than in a terminal. */
  prompt: boolean
}

/** What the bootstrap needs from the server. */
export interface BootstrapHost {
  /** Sends where the entries stand to every interface. */
  publish: (tasks: BootstrapTaskPayload[]) => Promise<void>
  /** Starts a command in a terminal. */
  run: (data: CommandStreamCreatePayload, hooks: CommandStreamHooks) => Promise<DevtoolCommandStream>
  /** Gives the terminals of the server. */
  streams: () => readonly DevtoolCommandStream[]
  readAuth: AuthReader
}

/** What a check says: whether its action is needed, null when it could not tell, and why. */
interface CheckVerdict {
  needed: boolean | null
  reason: string
}

/** Where an entry stands. */
interface BootstrapTask {
  entry: BootstrapEntry
  status: BootstrapStatus
  /** Why its action is needed or could not start, empty when neither is known. */
  reason: string
  /** What the last check that could tell found missing, empty when nothing. */
  missing: string
  /** Why its last check could not tell, null when it could. */
  failure: string | null
  /** Whether its action just failed or was stopped, no check having ended since. */
  failed: boolean
  /** Whether its action ended, no check having told since that nothing is to be done. */
  attempted: boolean
  /** When its check last ended, null before it does. */
  checkedAt: number | null
  /** Whether the developer put it off until its next check. */
  postponed: boolean
  /** Whether the developer asked for the action being run. */
  asked: boolean
  /** Identifies the action shown in a dialog. */
  tag: string | null
  /** Stops the check in progress, null when none is. */
  check: AbortController | null
  /** Stops following the terminal of the action, null when none is followed. */
  unfollow: (() => void) | null
}

/**
 * Describes an entry, to tell whether the configuration changed it.
 * @param entry The entry.
 * @returns Its settings, as one text.
 */
function entryValues (entry: BootstrapEntry): string {
  return JSON.stringify([entry, automationValues(entry.action.automation), automationValues(entry.check.automation)])
}

/**
 * Describes the check of an entry, to tell whether the configuration changed it.
 * @param entry The entry.
 * @returns Its settings, as one text.
 */
function checkValues ({ check }: BootstrapEntry): string {
  return JSON.stringify([check, automationValues(check.automation)])
}

/**
 * Describes what an action runs, to tell whether a terminal started for it still does.
 * @param action The action.
 * @returns The command of the configuration it names, else its command line, folder and environment, as one text.
 */
function actionValues ({ target, args, cwd, env }: BootstrapCommand): string {
  return JSON.stringify(target ?? { args, cwd, env })
}

/**
 * Tells whether a terminal is the one of an action.
 * @param stream The terminal.
 * @param action The action.
 * @returns True for a terminal of the command of the configuration the action names, else of the same command line, in
 * the same folder with the same environment.
 */
function runsAction (stream: DevtoolCommandStream, { target, args, cwd, env }: BootstrapCommand): boolean {
  if (target) {
    return stream.projectSlug === target.projectSlug && stream.directorySlug === target.directorySlug && stream.command === target.slug
  }
  return stream.projectSlug === null && stream.command === null && isDeepStrictEqual([stream.args, stream.cwd, stream.env], [args, cwd, env])
}

/**
 * Tells whether an exit code says that a check could not run to its end, rather than its answer.
 * @param code The exit code.
 * @returns True for a program not found or not executable, or ended by a signal.
 */
function couldNotRun (code: number): boolean {
  return NOT_RUN_EXIT_CODES.includes(code) || Object.values(os.constants.signals).includes(code - SIGNAL_EXIT_BASE)
}

/**
 * Checks what a machine needs when the server starts or on a schedule, proposes the actions whose check fails to the
 * developer, or runs them at once, and checks again once they end.
 */
export class DevtoolBootstrap {
  private _tasks = new Map<string, BootstrapTask>()

  private _jobs: Cron[] = []

  private _cacheDir = ''

  private _started = false

  /** The entries sent last to the interfaces, as one text. */
  private _published = JSON.stringify([])

  /**
   * @param _host What the bootstrap needs from the server.
   */
  constructor (private readonly _host: BootstrapHost) {}

  /**
   * Takes the entries of the configuration and schedules their checks. An entry kept keeps where it stands, checked
   * again when it changed since its check; one that is new is checked at once when it is checked at startup and the
   * server already started; one that is gone is forgotten.
   * @param entries The entries.
   * @param cacheDir The cache folder of the devtool.
   */
  configure (entries: readonly BootstrapEntry[], cacheDir: string): void {
    this._cacheDir = cacheDir
    const checks: (() => Promise<void>)[] = []
    for (const job of this._jobs) {
      job.stop()
    }
    this._jobs = []
    const previous = this._tasks
    this._tasks = new Map()
    for (const entry of entries) {
      const kept = previous.get(entry.slug)
      previous.delete(entry.slug)
      const changed = kept !== undefined && entryValues(kept.entry) !== entryValues(entry)
      const task: BootstrapTask = kept ?? { entry, status: 'unchecked', reason: '', missing: '', failure: null, failed: false, attempted: false, checkedAt: null, postponed: false, asked: false, tag: null, check: null, unfollow: null }
      if (checkValues(task.entry) !== checkValues(entry)) {
        this.forgetAnswer(task)
      }
      task.entry = entry
      this._tasks.set(entry.slug, task)
      if (entry.cron) {
        this._jobs.push(new Cron(entry.cron, { protect: true }, async () => this._started || !entry.startup ? this.trigger(task) : undefined))
      }
      if (this._started && !kept && entry.startup) {
        checks.push(async () => this.trigger(task))
      } else if (changed && (task.check || !['unchecked', 'running'].includes(task.status))) {
        checks.push(async () => this.check(task, { launch: !['todo', 'running'].includes(task.status) }))
      }
    }
    for (const task of previous.values()) {
      this.stopCheck(task)
      task.unfollow?.()
    }
    this.publish()
    for (const check of checks) {
      void check()
    }
  }

  /**
   * Forgets what the check of an entry answered, once the configuration gives it another check.
   * @param task The entry.
   */
  private forgetAnswer (task: BootstrapTask): void {
    task.missing = ''
    if (task.status === 'todo') {
      task.reason = 'Its check changed'
      task.failure = null
    }
  }

  /**
   * Checks the entries checked when the server starts, a check in progress done again unless it follows an action.
   */
  start (): void {
    this._started = true
    for (const task of this._tasks.values()) {
      if (task.entry.startup && task.status !== 'running') {
        this.stopCheck(task)
        void this.trigger(task)
      }
    }
  }

  /**
   * Follows a terminal whenever it runs the action of an entry without the bootstrap having started it, the entry then
   * checked again once it ends.
   * @param stream The terminal.
   */
  watch (stream: DevtoolCommandStream): void {
    stream.events.on('update', () => {
      if (!stream.active) {
        return
      }
      for (const task of this._tasks.values()) {
        if (task.status !== 'running' && runsAction(stream, task.entry.action)) {
          task.asked = false
          this.follow(task, stream, task.entry.action)
        }
      }
    })
  }

  /**
   * Gives where every entry stands.
   * @returns The entries, in the order of the configuration.
   */
  state (): BootstrapTaskPayload[] {
    return [...this._tasks.values()].map(({ entry, status, reason, failure, check, checkedAt, postponed, asked, tag }) => ({
      slug: entry.slug,
      name: entry.name,
      command: entry.action.target,
      status,
      reason,
      failure,
      checking: check !== null,
      checkedAt,
      postponed,
      attended: status === 'running' && (asked || tag !== null),
      tag
    }))
  }

  /**
   * Runs the action of an entry for the developer, whatever its check said, unless it already runs for the entry.
   * @param slug The entry.
   * @param inputs The values typed for the inputs of its command, in order.
   */
  async run (slug: string, inputs: CommandInputValue[]): Promise<void> {
    const task = this._tasks.get(slug)
    if (!task || task.status === 'running') {
      return
    }
    task.asked = true
    await this.launch(task, inputs)
  }

  /**
   * Checks every entry at once, for a developer looking at their state: those found to do are not proposed, and those
   * needing no confirmation are run as at any other check.
   */
  checkAll (): void {
    for (const task of this._tasks.values()) {
      void this.trigger(task, true)
    }
  }

  /**
   * Puts entries to do off until their next check.
   * @param slugs The entries.
   */
  postpone (slugs: readonly string[]): void {
    for (const slug of slugs) {
      const task = this._tasks.get(slug)
      if (task?.status === 'todo') {
        this.stopCheck(task)
        task.postponed = true
      }
    }
    this.publish()
  }

  /**
   * Proposes again the entries put off.
   */
  proposeAll (): void {
    for (const task of this._tasks.values()) {
      task.postponed = false
    }
    this.publish()
  }

  /**
   * Checks an entry on its own, unless it is already being checked or run; an action already running in a terminal is
   * followed to its end instead. An action needing no confirmation that did not fix its check is not run again.
   * @param task The entry.
   * @param quiet Whether an entry not proposed yet is only marked to do.
   */
  private async trigger (task: BootstrapTask, quiet = false): Promise<void> {
    if (task.check || task.status === 'running') {
      return
    }
    const running = this.runningStream(task.entry.action)
    if (running) {
      task.asked = false
      this.follow(task, running, task.entry.action)
      return
    }
    await this.check(task, { launch: task.status !== 'todo', quiet })
  }

  /**
   * Finds a terminal already running or starting an action.
   * @param action The action.
   * @returns The terminal, undefined when none runs it.
   */
  private runningStream (action: BootstrapCommand): DevtoolCommandStream | undefined {
    return this._host.streams().find(stream => stream.active && runsAction(stream, action))
  }

  /**
   * Runs the check of an entry, replacing the one in progress, then runs or proposes its action when needed. An action
   * started meanwhile is followed instead, whatever the check said. A check that cannot tell proposes nothing, but an entry to do stays to do, why it could not tell kept beside its
   * reason, and one whose action just failed or was stopped is to do. An action that ended is run again on its own only
   * once a check told that nothing was to be done.
   * @param task The entry.
   * @param options What follows.
   * @param options.launch Whether an action needing no confirmation may run at once.
   * @param options.quiet Whether an entry not proposed yet is only marked to do.
   */
  private async check (task: BootstrapTask, { launch, quiet = false }: { launch: boolean, quiet?: boolean }): Promise<void> {
    this.stopCheck(task)
    const controller = new AbortController()
    task.check = controller
    this.publish()
    const { entry } = task
    const verdict = await this.readVerdict(entry.check, AbortSignal.any([controller.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]))
    if (task.check !== controller) {
      return
    }
    task.check = null
    const running = this.runningStream(entry.action)
    if (running) {
      task.asked = false
      this.follow(task, running, entry.action)
      return
    }
    const { failed } = task
    task.failed = false
    task.checkedAt = Date.now()
    task.failure = verdict.needed === null ? verdict.reason : null
    if (verdict.needed !== null) {
      task.missing = verdict.needed ? verdict.reason : ''
      task.attempted &&= verdict.needed
    }
    if (verdict.needed) {
      const inputs = defaultCommandInputs(entry.action.args)
      if (launch && !task.attempted && !entry.confirm && !missingCommandInputs(entry.action.args, inputs).length) {
        task.asked = false
        await this.launch(task, inputs)
        return
      }
      this.propose(task, verdict.reason, quiet && (task.status !== 'todo' || task.postponed))
      return
    }
    if (verdict.needed === null) {
      logger.warn('Bootstrap', entry.slug, `Not checked: ${verdict.reason}`)
      if (failed) {
        this.propose(task, task.missing || 'Its action did not succeed')
        return
      }
    }
    if (verdict.needed === false || task.status !== 'todo') {
      task.status = verdict.needed === false ? 'done' : 'unknown'
      task.reason = ''
      task.tag = null
    }
    this.publish()
  }

  /**
   * Stops the check of an entry in progress, its answer then ignored.
   * @param task The entry.
   */
  private stopCheck (task: BootstrapTask): void {
    const { check } = task
    task.check = null
    check?.abort()
  }

  /**
   * Marks an entry to do.
   * @param task The entry.
   * @param reason Why its action is needed.
   * @param postponed Whether it is put off rather than proposed to the developer.
   */
  private propose (task: BootstrapTask, reason: string, postponed = false): void {
    task.status = 'todo'
    task.reason = reason
    task.postponed = postponed
    task.tag = null
    this.publish()
  }

  /**
   * Runs a check without terminal, the values its value blocks read hidden from its answer.
   * @param check The check.
   * @param signal Stops it once aborted, whatever it waits for.
   * @returns What it says, never rejecting.
   */
  private async readVerdict (check: BootstrapCommand, signal: AbortSignal): Promise<CheckVerdict> {
    const place: ShellPlace = { cwd: check.cwd, env: { ...devtoolEnvironment(this._cacheDir), ...check.env }, shell: check.shell }
    const secrets = new CommandSecrets({
      account: check.automation?.opAccount ?? null,
      folder: check.cwd,
      runShell: async command => readFromShell(command, place, signal),
      readAuth: this._host.readAuth
    })
    const run = async (): Promise<CheckVerdict> => {
      const args: CommandArg[] = []
      for (const arg of check.args) {
        args.push(typeof arg === 'string' ? await secrets.resolve(arg, signal) : arg)
      }
      const env = { ...place.env }
      for (const [key, value] of Object.entries(check.env)) {
        env[key] = await secrets.resolve(value, signal)
      }
      const line = expandCommandArgs(args, defaultCommandInputs(check.args)).map(arg => shellEscapePosix(replaceVariables(arg, { CWD: check.cwd }))).join(' ')
      const { code, stdout, stderr } = await execInShell(`${line} 2>&1`, { ...place, env }, signal)
      if (code === null) {
        return { needed: null, reason: stderr.trim() || 'Ended by a signal' }
      }
      const reason = stripAnsi(secrets.scrub(stdout)).split(/[\r\n]+/).map(text => text.trim()).filter(Boolean).at(-1) ?? `Exit code ${code}`
      return { needed: couldNotRun(code) ? null : code !== 0, reason }
    }
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true })
    })
    try {
      return await Promise.race([run(), stopped])
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { needed: null, reason: signal.aborted ? `no answer within ${CHECK_TIMEOUT_MS / 1000} seconds` : secrets.scrub(message) }
    } finally {
      secrets.close()
    }
  }

  /**
   * Runs the action of an entry, or follows it when a terminal already runs it, proposed again with the reason when it
   * cannot start.
   * @param task The entry.
   * @param inputs The values of the inputs of its command, in order.
   */
  private async launch (task: BootstrapTask, inputs: CommandInputValue[]): Promise<void> {
    const { entry } = task
    const { target, args, env, cwd, shell, killSignal, notifications, automation } = entry.action
    const running = this.runningStream(entry.action)
    if (running) {
      this.follow(task, running, entry.action)
      return
    }
    this.stopCheck(task)
    task.status = 'running'
    task.failure = null
    task.tag = entry.prompt ? randomUUID() : null
    this.publish()
    try {
      const stream = await this._host.run(
        {
          projectSlug: target?.projectSlug ?? null,
          directorySlug: target?.directorySlug ?? null,
          args: expandCommandArgs(args, inputs),
          env,
          shell,
          killSignal,
          name: entry.name,
          notifications,
          options: { inputs, redirect: task.asked && !entry.prompt, ...(target ? { command: target.slug } : { cwd }), ...(task.tag ? { tag: task.tag } : {}) }
        },
        { automation: target ? null : automation }
      )
      if (this._tasks.get(entry.slug) === task) {
        this.follow(task, stream, entry.action)
      }
    } catch (error) {
      this.propose(task, error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * Follows the terminal running the action of an entry until it is closed, or starts again after its end once the entry
   * has another action, in place of the one followed before: the entry is checked again each time the action ends.
   * @param task The entry.
   * @param stream The terminal.
   * @param action The action it runs.
   */
  private follow (task: BootstrapTask, stream: DevtoolCommandStream, action: BootstrapCommand): void {
    task.unfollow?.()
    if (stream.tag !== task.tag) {
      task.tag = null
    }
    let active: boolean | null = null
    const updated = (): void => {
      if (stream.active === active) {
        return
      }
      if (active === false && actionValues(action) !== actionValues(task.entry.action)) {
        unfollow()
        return
      }
      active = stream.active
      if (active) {
        this.stopCheck(task)
        task.status = 'running'
        task.failure = null
        this.publish()
      } else {
        task.asked = false
        task.attempted = true
        task.failed = stream.exitCode !== 0 || stream.stopped
        void this.check(task, { launch: false })
      }
    }
    const unfollow = (): void => {
      stream.events.off('update', updated)
      stream.events.off('close', unfollow)
      if (task.unfollow === unfollow) {
        task.unfollow = null
      }
    }
    task.unfollow = unfollow
    stream.events.on('update', updated)
    stream.events.on('close', unfollow)
    updated()
  }

  /**
   * Sends where the entries stand to the interfaces when it changed.
   */
  private publish (): void {
    const tasks = this.state()
    const published = JSON.stringify(tasks)
    if (published === this._published) {
      return
    }
    this._published = published
    this._host.publish(tasks).catch((error: unknown) => {
      logger.warn('Bootstrap', 'interfaces', `Not told: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
}

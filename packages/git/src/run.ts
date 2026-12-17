import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** How long a git command reading a repository may run. */
export const GIT_TIMEOUT_MS = 5000
/** How long a git command reading the whole history or the whole working tree of a repository may run. */
export const GIT_SCAN_TIMEOUT_MS = 30_000
/** The most bytes a git command may write before it is stopped. */
export const MAX_OUTPUT_BYTES = 32 * 1024 * 1024
/** How long a git command changing a repository may run, hooks and network included. */
export const GIT_ACTION_TIMEOUT_MS = 15 * 60 * 1000
/** The most characters of the output of a git command changing a repository that are kept, its end kept. */
export const GIT_ACTION_OUTPUT_CHARS = 256 * 1024
/** How long a git command asked to stop may clean up, its lock files included, before it is killed. */
export const GIT_ACTION_STOP_GRACE_MS = 5000
/** How long the outputs of a git command that exited may stay open, held by a process it left, before it ends. */
export const GIT_ACTION_EXIT_GRACE_MS = 2000

/** The process groups of the git commands changing a repository that are still running. */
const actionGroups = new Set<number>()
/** The variables git reads that carry configuration, kept as git keeps them in another repository. */
const CONFIG_VARIABLES = new Set(['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT'])

/** How git runs. */
export interface GitRunOptions {
  /** How long git may run, a few seconds by default. */
  timeout?: number
  /** What git reads on its standard input, nothing by default. */
  input?: string
}

let foreignVariables: Promise<Set<string>> | null = null
let installedVersion: Promise<number[]> | null = null

/**
 * Tells whether the git installed is at least a version, the version read once.
 * @param major The major number of the version.
 * @param minor The minor number of the version.
 * @returns Whether it is.
 * @throws When git cannot be run or does not answer in time.
 */
export async function gitAtLeast (major: number, minor: number): Promise<boolean> {
  installedVersion ??= execFileAsync('git', ['--version'], { timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' }).then(
    ({ stdout }) => (/(\d+)\.(\d+)/.exec(stdout) ?? []).slice(1).map(Number),
    (error: unknown) => {
      installedVersion = null
      throw error
    }
  )
  const [installedMajor = 0, installedMinor = 0] = await installedVersion
  return installedMajor > major || (installedMajor === major && installedMinor >= minor)
}

/**
 * Gives the environment git runs in: the one of the process in the C locale, without the variables pointing
 * git at another repository, as git itself names them.
 * @returns The variables.
 */
export async function gitEnvironment (): Promise<NodeJS.ProcessEnv> {
  foreignVariables ??= execFileAsync('git', ['rev-parse', '--local-env-vars'], { timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' }).then(
    ({ stdout }) => new Set(stdout.split('\n').filter(name => name !== '' && !CONFIG_VARIABLES.has(name))),
    (error: unknown) => {
      foreignVariables = null
      throw error
    }
  )
  const foreign = await foreignVariables
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !foreign.has(name))), GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
}

/**
 * Runs git in a folder, a run that does not end in time or writes too much being stopped.
 * @param folder The folder.
 * @param args The arguments of git.
 * @param options How long it may run and what it reads.
 * @returns The bytes git wrote.
 * @throws When git cannot be run, refuses, does not end in time or writes more than {@link MAX_OUTPUT_BYTES}.
 */
export async function gitBytes (folder: string, args: string[], options: GitRunOptions = {}): Promise<Buffer> {
  const run = execFileAsync('git', ['-C', folder, ...args], { env: await gitEnvironment(), timeout: options.timeout ?? GIT_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTES, encoding: 'buffer' })
  run.child.stdin?.on('error', () => undefined)
  run.child.stdin?.end(options.input ?? '')
  try {
    return (await run).stdout
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new Error(`git ${args.find(arg => !arg.startsWith('-')) ?? ''} wrote more than ${MAX_OUTPUT_BYTES / 1024 / 1024} MB`, { cause: error })
    }
    throw error
  }
}

/**
 * Runs git in a folder, a run that does not end in time or writes too much being stopped.
 * @param folder The folder.
 * @param args The arguments of git.
 * @param options How long it may run and what it reads.
 * @returns What git wrote, as UTF-8 text.
 * @throws When git cannot be run, refuses, does not end in time or writes more than {@link MAX_OUTPUT_BYTES}.
 */
export async function git (folder: string, args: string[], options: GitRunOptions = {}): Promise<string> {
  return (await gitBytes(folder, args, options)).toString('utf8')
}

/**
 * Tells whether git ran and refused, as it does outside a repository or for a missing reference, rather than not
 * running at all or being stopped.
 * @param error The failure of the run.
 * @returns True when git exited with a code of its own.
 */
export function isGitRefusal (error: unknown): boolean {
  const failure = error as { code?: unknown, killed?: boolean }
  return typeof failure.code === 'number' && !failure.killed
}

/** How a git command changing a repository ended. */
export interface GitActionOutcome {
  /** Whether it exited with 0, `stopped` when it was stopped or did not end in time. */
  status: 'succeeded' | 'failed' | 'stopped'
  /** What it wrote on its outputs, in order, each line as a terminal would last show it, its end kept. */
  output: string
}

/**
 * Sends a signal to a process group, ignoring one already gone.
 * @param group The process group.
 * @param signal The signal.
 */
function signalGroup (group: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-group, signal)
  } catch {
    actionGroups.delete(group)
  }
}

process.once('exit', () => {
  for (const group of actionGroups) {
    signalGroup(group, 'SIGKILL')
  }
})

/**
 * Keeps what a terminal would last show of each line, a carriage return overwriting the line it is on.
 * @param text The text written.
 * @returns The lines.
 */
function terminalLines (text: string): string {
  return text.split('\n').map(line => line.split('\r').filter(part => part !== '').at(-1) ?? '').join('\n')
}

/**
 * Runs a git command changing a repository in a session of its own, without a terminal or an editor to ask anything
 * in, its arguments never read by a shell, its outputs kept in the order written through one pipe. When the signal
 * aborts, when it does not end in time, it and every process it starts are asked to stop, then killed after
 * {@link GIT_ACTION_STOP_GRACE_MS}; they are killed at once
 * when the current process exits. It ends once its outputs close, or {@link GIT_ACTION_EXIT_GRACE_MS} after git
 * exited when a process it left keeps them open.
 * @param folder The folder it runs in.
 * @param args The arguments of git.
 * @param signal Stops it once aborted.
 * @param timeout How long it may run.
 * @returns How it ended and what it wrote.
 */
export async function runGitAction (folder: string, args: string[], signal: AbortSignal, timeout = GIT_ACTION_TIMEOUT_MS): Promise<GitActionOutcome> {
  const env = { ...(await gitEnvironment()), GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' }
  return new Promise(resolve => {
    let output = ''
    let stopped: string | null = null
    let ended = false
    let killTimer: NodeJS.Timeout | undefined
    let exitTimer: NodeJS.Timeout | undefined
    const append = (chunk: Buffer): void => {
      output = `${output}${chunk.toString('utf8')}`.slice(-GIT_ACTION_OUTPUT_CHARS)
    }
    const child = spawn('/bin/sh', ['-c', 'exec git "$@" 2>&1', 'git', '-C', folder, ...args], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const group = child.pid
    if (group !== undefined) {
      actionGroups.add(group)
    }
    const stop = (reason: string): void => {
      if (stopped !== null || ended) {
        return
      }
      stopped = reason
      if (group !== undefined) {
        signalGroup(group, 'SIGTERM')
        killTimer = setTimeout(() => signalGroup(group, 'SIGKILL'), GIT_ACTION_STOP_GRACE_MS)
      }
    }
    const onAbort = (): void => stop('Stopped.')
    const limit = timeout >= 60000 ? `${Math.round(timeout / 60000)} minutes` : `${Math.round(timeout / 1000)} seconds`
    const timer = setTimeout(() => stop(`Stopped: it did not end within ${limit}.`), timeout)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) {
      onAbort()
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const finish = (status: GitActionOutcome['status'], note: string | null): void => {
      if (ended) {
        return
      }
      ended = true
      clearTimeout(timer)
      clearTimeout(exitTimer)
      signal.removeEventListener('abort', onAbort)
      if (group !== undefined) {
        actionGroups.delete(group)
      }
      resolve({ status, output: terminalLines(`${output}${note ? `${output.endsWith('\n') || output === '' ? '' : '\n'}${note}\n` : ''}`).trimEnd() })
    }
    const outcome = (code: number | null): void => {
      if (stopped !== null) {
        finish('stopped', stopped)
      } else {
        finish(code === 0 ? 'succeeded' : 'failed', null)
      }
    }
    child.once('error', error => finish('failed', `git could not run: ${error.message}`))
    child.once('exit', code => {
      exitTimer = setTimeout(() => {
        outcome(code)
        child.stdout.destroy()
        child.stderr.destroy()
      }, GIT_ACTION_EXIT_GRACE_MS)
    })
    child.once('close', code => {
      if (!ended) {
        clearTimeout(killTimer)
      }
      outcome(code)
    })
  })
}

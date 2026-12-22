import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

/** How long the outputs of a stoppable command may stay open once its shell exited, a process it left holding them. */
const EXIT_GRACE_MS = 500

/** Where a shell command runs. */
export interface ShellPlace {
  /** Its folder. */
  cwd: string
  /** Its environment, added to the one of the current process. */
  env: Record<string, string>
  /** The shell preferred, null for the one of the current process. */
  shell: string | null
}

/** How a shell command ended. */
export interface ShellResult {
  /** Its exit code, null when it could not run or was stopped. */
  code: number | null
  stdout: string
  /** Its error output, or why it could not run. */
  stderr: string
}

/** The process groups of the stoppable commands still running. */
const runningGroups = new Set<number>()

/**
 * Kills a process group, ignoring one already gone.
 * @param group The process group.
 */
function killGroup (group: number): void {
  try {
    process.kill(-group, 'SIGKILL')
  } catch {
    runningGroups.delete(group)
  }
}

process.once('exit', () => {
  for (const group of runningGroups) {
    killGroup(group)
  }
})

/**
 * Gives what the environment of every command of the devtool holds.
 * @param cacheDir The cache folder of the devtool.
 * @returns The environment variables.
 */
export function devtoolEnvironment (cacheDir: string): Record<string, string> {
  return {
    APPSYS_DEVTOOL: 'true',
    APPSYS_DEVTOOL_CACHE_DIR: cacheDir,
    FORCE_COLOR: '3',
    TERM: 'xterm-256color'
  }
}

/**
 * Quotes an argument for a POSIX shell.
 * @param arg The argument.
 * @returns The argument, read as one word.
 */
export function shellEscapePosix (arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`
}

/**
 * Reads the name of a shell.
 * @param shell The raw name.
 * @returns The name without blanks around it, null when there is none.
 */
export function normalizeShell (shell: string | null | undefined): string | null {
  return typeof shell === 'string' ? shell.trim() || null : null
}

/**
 * Lists the shells to try for a command, the preferred one first.
 * @param preferredShell The shell preferred, null for none.
 * @returns The shells, each one once.
 */
export function getShellCandidates (preferredShell: string | null = null): string[] {
  const candidates = [preferredShell, process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh']
  return [...new Set(candidates.filter((item): item is string => Boolean(item?.length)))]
}

/**
 * Tells whether a shell can be tried: one given by its path must exist.
 * @param shell The shell.
 * @returns True when it can be tried.
 */
export function canAttemptShell (shell: string): boolean {
  return !shell.includes(path.sep) || existsSync(shell)
}

/**
 * Tells whether commands run in a shell as they would in an interactive one, its startup files read.
 * @param shell The shell.
 * @returns True for zsh and bash.
 */
function runsInteractive (shell: string): boolean {
  return shell.includes('zsh') || shell.includes('bash')
}

/**
 * Gives the arguments of a shell running a command.
 * @param shell The shell.
 * @param command The command, empty for the shell alone.
 * @returns The arguments.
 */
export function getShellArgs (shell: string, command: string): string[] {
  if (!command.length) {
    return []
  }
  return [runsInteractive(shell) ? '-lic' : '-lc', command]
}

/**
 * Runs a shell command without terminal nor input. One given a signal runs in a process group of its own, killed whole
 * when the signal aborts or the current process exits, and ends shortly after its shell even when a process it left
 * holds its outputs open.
 * @param command The shell command.
 * @param place Where it runs.
 * @param signal Stops it once aborted.
 * @returns How it ended.
 */
export function execInShell (command: string, place: ShellPlace, signal?: AbortSignal): Promise<ShellResult> {
  const shell = getShellCandidates(normalizeShell(place.shell)).find(canAttemptShell)
  if (!shell || signal?.aborted) {
    return Promise.resolve({ code: null, stdout: '', stderr: shell ? 'Stopped' : 'No shell found' })
  }

  return new Promise(resolve => {
    const line = signal && runsInteractive(shell) ? `set +m; ${command}` : command
    const child = spawn(shell, getShellArgs(shell, line), { cwd: place.cwd, env: { ...process.env, ...place.env }, detached: signal !== undefined, stdio: ['ignore', 'pipe', 'pipe'] })
    const group = signal ? child.pid : undefined
    let graceTimer: NodeJS.Timeout | undefined
    let stdout = ''
    let stderr = ''
    const end = (code: number | null): void => {
      clearTimeout(graceTimer)
      signal?.removeEventListener('abort', stop)
      if (group !== undefined) {
        runningGroups.delete(group)
      }
      resolve({ code, stdout, stderr })
    }
    const stop = (): void => {
      if (group !== undefined) {
        killGroup(group)
      }
      end(null)
    }
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', error => {
      stderr = error.message
      end(null)
    })
    child.on('close', end)
    if (group !== undefined) {
      runningGroups.add(group)
      signal?.addEventListener('abort', stop, { once: true })
      child.on('exit', code => {
        graceTimer = setTimeout(() => {
          child.stdout.destroy()
          child.stderr.destroy()
          end(code)
        }, EXIT_GRACE_MS)
      })
    }
  })
}

/**
 * Runs a shell command without terminal and gives its standard output.
 * @param command The shell command.
 * @param place Where it runs.
 * @param signal Stops it once aborted.
 * @returns Its standard output.
 * @throws When it fails.
 */
export async function readFromShell (command: string, place: ShellPlace, signal?: AbortSignal): Promise<string> {
  const result = await execInShell(command, place, signal)
  if (result.code !== 0) {
    const reason = result.stderr.trim().split('\n').at(-1)
    throw new Error(`$(${command}) failed${reason ? `: ${reason}` : ` with code ${result.code}`}`)
  }
  return result.stdout
}

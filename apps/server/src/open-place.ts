import { spawn } from 'node:child_process'
import path from 'node:path'
import type { GitOpenTarget as OpenTarget } from '@appsys-sas/devtool-shared'

/** How long a program opening a place may take to answer, in milliseconds. */
const OPEN_TIMEOUT_MS = 15_000

/** A program to run to open a place, and whether its exit tells how the opening went. */
interface OpenCommand {
  command: string
  args: string[]
  cwd: string
  /** Whether the program ends once the place is open, its exit code then telling whether it worked. */
  waits: boolean
}

/**
 * Gives the program opening a file of a checkout in a place, as the system offers it; the path being absolute, no
 * program reads it as an option.
 * @param target The place.
 * @param file The absolute path of the file.
 * @param folder The absolute path of the checkout.
 * @param platform The system, `process.platform` by default.
 * @returns The program, its arguments, the folder it runs in and whether it is waited for.
 * @throws {Error} When the system offers no way to open the place.
 */
export function openCommand (target: OpenTarget, file: string, folder: string, platform: NodeJS.Platform = process.platform): OpenCommand {
  if (platform === 'darwin') {
    switch (target) {
      case 'reveal':
        return { command: 'open', args: ['-R', file], cwd: folder, waits: true }
      case 'terminal':
        return { command: 'open', args: ['-a', 'Terminal', folder], cwd: folder, waits: true }
      case 'editor':
        return { command: 'open', args: ['-b', 'com.microsoft.VSCode', file], cwd: folder, waits: true }
    }
  }
  if (platform === 'linux') {
    switch (target) {
      case 'reveal':
        return { command: 'xdg-open', args: [path.dirname(file)], cwd: folder, waits: true }
      case 'terminal':
        return { command: 'x-terminal-emulator', args: [], cwd: folder, waits: false }
      case 'editor':
        return { command: 'code', args: [file], cwd: folder, waits: true }
    }
  }
  throw new Error(`opening a file in ${target === 'reveal' ? 'the file manager' : target === 'terminal' ? 'a terminal' : 'VS Code'} is not offered on ${platform}`)
}

/**
 * Opens a file of a checkout in a place: runs the program of the system without a shell, and waits for it to end when
 * its exit tells how the opening went, else only for it to start.
 * @param target The place.
 * @param file The absolute path of the file.
 * @param folder The absolute path of the checkout.
 * @param platform The system, `process.platform` by default.
 * @returns Once the place is open, or the program started.
 * @throws {Error} When the system offers no way to open the place, the program is missing, fails or does not answer
 * in time.
 */
export async function openPlace (target: OpenTarget, file: string, folder: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const { command, args, cwd, waits } = openCommand(target, file, folder, platform)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { cwd, detached: !waits, stdio: ['ignore', 'ignore', waits ? 'pipe' : 'ignore'] })
    let told = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      told = `${told}${chunk.toString()}`.slice(-2000)
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${command} did not answer in time`))
    }, OPEN_TIMEOUT_MS)
    child.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      reject(new Error(error.code === 'ENOENT' ? `${command} is not installed` : `${command} could not start: ${error.message}`))
    })
    if (!waits) {
      child.once('spawn', () => {
        clearTimeout(timer)
        child.unref()
        resolve()
      })
      return
    }
    child.once('close', code => {
      clearTimeout(timer)
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(told.trim() || `${command} ended with code ${code ?? 'none'}`))
      }
    })
  })
}

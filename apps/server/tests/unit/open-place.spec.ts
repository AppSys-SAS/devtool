import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openCommand, openPlace } from '../../src/open-place.js'

let folder: string
let before: string | undefined

/**
 * Puts a fake program first on the path, writing its arguments and folder to a log, then ending with a code and a message.
 * @param name The name of the program.
 * @param code The code it ends with.
 * @param message What it writes on its error output.
 */
async function fake (name: string, code = 0, message = ''): Promise<void> {
  const file = path.join(folder, 'bin', name)
  await fs.writeFile(file, `#!/bin/sh\nprintf '%s|%s\\n' "$(pwd -P)" "$*" >> "${path.join(folder, 'log')}"\nprintf '%s' '${message}' >&2\nexit ${code}\n`)
  await fs.chmod(file, 0o755)
}

/**
 * Reads what the fake programs logged, waiting for a line when one is expected from a program not waited for.
 * @param lines How many lines to wait for.
 * @returns The lines.
 */
async function logged (lines = 1): Promise<string[]> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const text = await fs.readFile(path.join(folder, 'log'), 'utf8').catch(() => '')
    if (text.split('\n').filter(Boolean).length >= lines) {
      return text.split('\n').filter(Boolean)
    }
    await new Promise(resolve => {
      setTimeout(resolve, 20)
    })
  }
  return []
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'open-place-spec-')))
  await fs.mkdir(path.join(folder, 'bin'))
  await fs.mkdir(path.join(folder, 'checkout', 'src'), { recursive: true })
  before = process.env.PATH
  process.env.PATH = path.join(folder, 'bin')
})

afterEach(async () => {
  process.env.PATH = before
  await fs.rm(folder, { recursive: true, force: true })
})

describe('openCommand', () => {
  it('gives the program of each system for each place, without a shell, and refuses another system', () => {
    expect(openCommand('reveal', '/repo/src/a.ts', '/repo', 'darwin')).toEqual({ command: 'open', args: ['-R', '/repo/src/a.ts'], cwd: '/repo', waits: true })
    expect(openCommand('terminal', '/repo/src/a.ts', '/repo', 'darwin')).toEqual({ command: 'open', args: ['-a', 'Terminal', '/repo'], cwd: '/repo', waits: true })
    expect(openCommand('editor', '/repo/src/a.ts', '/repo', 'darwin')).toEqual({ command: 'open', args: ['-b', 'com.microsoft.VSCode', '/repo/src/a.ts'], cwd: '/repo', waits: true })
    expect(openCommand('reveal', '/repo/src/a.ts', '/repo', 'linux')).toEqual({ command: 'xdg-open', args: ['/repo/src'], cwd: '/repo', waits: true })
    expect(openCommand('terminal', '/repo/src/a.ts', '/repo', 'linux')).toEqual({ command: 'x-terminal-emulator', args: [], cwd: '/repo', waits: false })
    expect(openCommand('editor', '/repo/src/a.ts', '/repo', 'linux')).toEqual({ command: 'code', args: ['/repo/src/a.ts'], cwd: '/repo', waits: true })
    expect(() => openCommand('editor', 'C:\\repo\\a.ts', 'C:\\repo', 'win32')).toThrow(/not offered on win32/)
  })
})

describe('openPlace', () => {
  it('runs the program in the checkout, telling when it is missing or fails, and starts a terminal without waiting for it', async () => {
    const checkout = path.join(folder, 'checkout')
    const file = path.join(checkout, 'src', 'a b.ts')
    await fake('code')
    await openPlace('editor', file, checkout, 'linux')
    expect(await logged()).toEqual([`${checkout}|${file}`])

    await fake('xdg-open', 3, 'no handler')
    await expect(openPlace('reveal', file, checkout, 'linux')).rejects.toThrow(/no handler/)

    await fs.rm(path.join(folder, 'bin', 'code'))
    await expect(openPlace('editor', file, checkout, 'linux')).rejects.toThrow(/code is not installed/)

    await fake('x-terminal-emulator')
    await openPlace('terminal', file, checkout, 'linux')
    expect(await logged(3)).toContain(`${checkout}|`)
  })
})

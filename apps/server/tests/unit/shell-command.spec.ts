import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execInShell, readFromShell, type ShellPlace } from '../../src/shell-command.js'

let folder: string

/**
 * Gives the place the commands of the tests run in.
 * @param shell - The shell.
 * @returns The place.
 */
function place (shell = '/bin/sh'): ShellPlace {
  return { cwd: folder, env: { GREETING: 'hello' }, shell }
}

/**
 * Tells whether a process still runs.
 * @param pid - The process.
 * @returns True while it runs.
 */
function alive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Reads the process number a command wrote in a file, once written.
 * @param name - The file.
 * @returns The process number.
 */
async function pidIn (name: string): Promise<number> {
  return vi.waitFor(async () => {
    const pid = Number(await fs.readFile(path.join(folder, name), 'utf8'))
    expect(pid).toBeGreaterThan(0)
    return pid
  }, { timeout: 10_000 })
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'shell-command-')))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('a shell command without terminal', () => {
  it('runs in its folder and environment, giving its exit code and both outputs', async () => {
    const result = await execInShell('echo "$GREETING from $(pwd)"; echo oops >&2; exit 3', place())
    expect(result).toEqual({ code: 3, stdout: `hello from ${folder}\n`, stderr: 'oops\n' })
  })

  it.each([['given a signal', AbortSignal.timeout(60_000)], ['without signal', undefined]])('gives a command reading its input nothing to read, %s', async (_, signal) => {
    expect(await execInShell('read answer || { echo "no answer"; exit 5; }', place(), signal)).toMatchObject({ code: 5, stdout: 'no answer\n' })
  })

  it('tells why reading its output failed', async () => {
    await expect(readFromShell('echo value', place())).resolves.toBe('value\n')
    await expect(readFromShell('echo first >&2; echo last >&2; exit 2', place())).rejects.toThrow('failed: last')
  })

  it.each(['/bin/sh', '/bin/bash'])('is killed with everything it started when its signal aborts, in %s', async shell => {
    const controller = new AbortController()
    const result = execInShell('sleep 60 & echo $! > child; echo $$ > shell; wait', place(shell), controller.signal)
    const pids = [await pidIn('child'), await pidIn('shell')]
    controller.abort()
    expect((await result).code).toBeNull()
    await vi.waitFor(() => expect(pids.filter(alive)).toEqual([]))
  })

  it.each([['open', ''], ['closed', '>/dev/null 2>&1']])('ends with its shell, stopping a process it left with its output %s', async (_, redirection) => {
    const result = await execInShell(`sleep 60 ${redirection} & echo $! > child; echo done; exit 4`, place(), new AbortController().signal)
    expect(result).toMatchObject({ code: 4, stdout: 'done\n' })
    const pid = await pidIn('child')
    await vi.waitFor(() => expect(alive(pid)).toBe(false))
  }, 10_000)

  it('does not start once its signal is aborted', async () => {
    expect((await execInShell('touch started', place(), AbortSignal.abort())).code).toBeNull()
    expect(await fs.readdir(folder)).toEqual([])
  })
})

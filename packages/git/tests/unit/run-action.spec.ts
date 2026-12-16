import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGitAction } from '../../src/run.js'

let folder: string
let repository: string

/**
 * Runs git in the repository of the test, without the configuration of the machine.
 * @param args The arguments of git.
 * @returns What git wrote.
 */
function git (...args: string[]): string {
  return execFileSync('git', args, { cwd: repository, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/**
 * Installs a pre-commit hook in the repository of the test.
 * @param script The body of the hook, run by sh.
 */
async function hook (script: string): Promise<void> {
  const file = path.join(repository, '.git', 'hooks', 'pre-commit')
  await fs.writeFile(file, `#!/bin/sh\n${script}\n`)
  await fs.chmod(file, 0o755)
}

/**
 * Tells whether a process is alive.
 * @param pid The process.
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
 * Reads the process a hook wrote in `sleeper.pid` once it is there.
 * @returns The process.
 */
async function sleeper (): Promise<number> {
  const file = path.join(folder, 'sleeper.pid')
  await vi.waitFor(async () => fs.access(file), { timeout: 5000 })
  return Number((await fs.readFile(file, 'utf8')).trim())
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'git-action-spec-')))
  const config = path.join(folder, 'gitconfig')
  await fs.writeFile(config, '[user]\n\tname = Test\n\temail = test@example.dev\n[commit]\n\tgpgsign = false\n')
  vi.stubEnv('GIT_CONFIG_GLOBAL', config)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  repository = path.join(folder, 'repository')
  await fs.mkdir(repository)
  git('init', '-q', '-b', 'main')
  await fs.writeFile(path.join(repository, 'a.txt'), 'one\n')
  git('add', '.')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('a git command changing a repository', () => {
  it('runs without a shell, its outputs kept in order, each line as a terminal last shows it', async () => {
    await hook('printf "checking 1\\rchecking 2\\n" >&2\necho "hook done"')
    const outcome = await runGitAction(repository, ['commit', '-m', 'feat: $(touch injected) `x`'], new AbortController().signal)

    expect(outcome.status).toBe('succeeded')
    expect(outcome.output).toMatch(/^checking 2\nhook done\n\[main \(root-commit\) [0-9a-f]+\] feat: \$\(touch injected\) `x`/)
    expect(git('log', '-1', '--format=%s').trim()).toBe('feat: $(touch injected) `x`')
    await expect(fs.access(path.join(repository, 'injected'))).rejects.toThrow()
  })

  it('keeps its outputs in the order written, even when the process reads them late', async () => {
    const writes = 'sleep 0.3; echo 1; echo 2 >&2; echo 3; echo 4 >&2'
    const busy = setTimeout(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500), 100)
    const outcome = await runGitAction(repository, ['-c', `alias.both=!${writes}`, 'both'], new AbortController().signal)
    clearTimeout(busy)

    expect(outcome).toEqual({ status: 'succeeded', output: '1\n2\n3\n4' })
  })

  it('tells that git refused, with its message', async () => {
    const outcome = await runGitAction(repository, ['switch', 'missing'], new AbortController().signal)
    expect(outcome).toEqual({ status: 'failed', output: expect.stringContaining('missing') as unknown })
  })

  it('runs where nothing can be asked: no terminal is reachable', async () => {
    await hook('( : < /dev/tty ) 2>/dev/null && echo "terminal reachable" || echo "no terminal"')
    const outcome = await runGitAction(repository, ['commit', '-m', 'first'], new AbortController().signal)
    expect(outcome.output).toContain('no terminal')
  })

  it('stops, once aborted, git and every process it started', async () => {
    await hook(`sleep 30 &\necho $! > "${path.join(folder, 'sleeper.pid')}"\nwait`)
    const controller = new AbortController()
    const running = runGitAction(repository, ['commit', '-m', 'first'], controller.signal)
    const pid = await sleeper()
    expect(alive(pid)).toBe(true)

    controller.abort()
    expect(await running).toEqual({ status: 'stopped', output: 'Stopped.' })
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5000 })
    expect(() => git('rev-parse', '--verify', '-q', 'HEAD')).toThrow()
  })

  it('asks git to stop before killing it, leaving the repository without the lock of its index', async () => {
    await hook(`sleep 30 &\necho $! > "${path.join(folder, 'sleeper.pid')}"\nwait`)
    const controller = new AbortController()
    const running = runGitAction(repository, ['commit', '-a', '-m', 'first'], controller.signal)
    await sleeper()
    await expect(fs.access(path.join(repository, '.git', 'index.lock'))).resolves.toBeUndefined()

    controller.abort()
    expect((await running).status).toBe('stopped')
    await expect(fs.access(path.join(repository, '.git', 'index.lock'))).rejects.toThrow()
  })

  it('kills what does not stop once asked, after a grace', async () => {
    await hook(`trap '' TERM\nsleep 30 &\necho $! > "${path.join(folder, 'sleeper.pid')}"\nwait`)
    const controller = new AbortController()
    const running = runGitAction(repository, ['commit', '-m', 'first'], controller.signal)
    const pid = await sleeper()

    controller.abort()
    expect((await running).status).toBe('stopped')
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10000 })
  }, 15000)

  it('ends once git exited even when a process it left in a session of its own keeps its outputs open', async () => {
    const pidFile = path.join(folder, 'sleeper.pid')
    await hook(`python3 -c 'import os, sys, time; os.setsid(); open(sys.argv[1], "w").write(str(os.getpid())); time.sleep(30)' "${pidFile}" &`)
    const started = Date.now()
    const outcome = await runGitAction(repository, ['commit', '-m', 'first'], new AbortController().signal)
    expect(outcome.status).toBe('succeeded')
    expect(Date.now() - started).toBeLessThan(10000)
    process.kill(await sleeper(), 'SIGKILL')
  }, 15000)

  it('stops a command that does not end in time, with every process it started', async () => {
    await hook(`sleep 30 &\necho $! > "${path.join(folder, 'sleeper.pid')}"\nwait`)
    const outcome = await runGitAction(repository, ['commit', '-m', 'first'], new AbortController().signal, 2000)
    expect(outcome).toEqual({ status: 'stopped', output: 'Stopped: it did not end within 2 seconds.' })
    const pid = await sleeper()
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5000 })
  })
})

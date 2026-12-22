import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BootstrapTaskPayload, logger } from '@appsys-sas/devtool-shared'
import { type BootstrapCommand, type BootstrapEntry, DevtoolBootstrap } from '../../src/bootstrap.js'
import type { CommandStreamEvents, CommandStreamHooks, DevtoolCommandStream } from '../../src/command-stream.js'
import type { CommandStreamCreatePayload } from '../../src/types.js'

/** A terminal whose process the tests start and end. */
class FakeStream {
  events = new EventEmitter<CommandStreamEvents>()

  active = true

  exitCode: number | null = null

  stopped = false

  tag: string | null = null

  /**
   * @param projectSlug - The section of its command.
   * @param directorySlug - The project of its command.
   * @param command - Its command in the configuration, null for a command line.
   * @param args - Its arguments.
   * @param cwd - Its folder.
   * @param env - Its environment.
   */
  constructor (readonly projectSlug: string | null = null, readonly directorySlug: string | null = null, readonly command: string | null = null, readonly args: string[] = [], readonly cwd = '', readonly env: Record<string, string> = {}) {}

  /**
   * Ends the process.
   * @param exitCode - Its exit code.
   * @param stopped - Whether it was stopped on demand.
   */
  end (exitCode = 0, stopped = false): void {
    this.active = false
    this.exitCode = exitCode
    this.stopped = stopped
    this.events.emit('update')
  }

  /**
   * Starts the process again in the same terminal.
   */
  restart (): void {
    this.active = true
    this.exitCode = null
    this.events.emit('update')
  }
}

const TARGET = { projectSlug: 'acme', directorySlug: 'api', slug: 'setup' }

const readAuth = vi.fn<(value: string) => Promise<string>>()

let folder: string
let streams: FakeStream[]
let runs: { data: CommandStreamCreatePayload, hooks: CommandStreamHooks }[]
let published: BootstrapTaskPayload[][]
let refusal: Error | null
let bootstrap: DevtoolBootstrap

/**
 * Builds a command line of the bootstrap.
 * @param script - The script a shell runs.
 * @param settings - Its other settings.
 * @returns The command.
 */
function line (script: string, settings: Partial<BootstrapCommand> = {}): BootstrapCommand {
  return { target: null, args: ['sh', '-c', script], env: {}, cwd: folder, shell: '/bin/sh', killSignal: null, notifications: false, automation: null, ...settings }
}

/**
 * Builds an entry checked at startup, needed until the file named after it exists, each check adding a line to `checks`.
 * @param slug - Its slug.
 * @param settings - Its other settings.
 * @returns The entry.
 */
function entry (slug: string, settings: Partial<BootstrapEntry> = {}): BootstrapEntry {
  return {
    slug,
    name: slug.toUpperCase(),
    action: line('true'),
    check: line(`echo ${slug} >> checks; test -f ${slug} || { echo "${slug} is missing"; exit 1; }`),
    startup: true,
    cron: null,
    confirm: true,
    prompt: false,
    ...settings
  }
}

/**
 * Counts the checks run so far.
 * @returns How many.
 */
async function checks (): Promise<number> {
  const text = await fs.readFile(path.join(folder, 'checks'), 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).length
}

/**
 * Lists the entries proposed to the developer, and those they wait for, marked.
 * @returns Their slugs.
 */
function shown (): string[] {
  return bootstrap.state()
    .filter(task => (task.status === 'todo' && !task.postponed) || task.attended)
    .map(task => task.attended ? `${task.slug} running` : task.slug)
}

/**
 * Lists where every entry stands.
 * @returns Their statuses, by slug.
 */
function statuses (): Record<string, string> {
  return Object.fromEntries(bootstrap.state().map(task => [task.slug, task.postponed ? `${task.status} later` : task.status]))
}

/**
 * Waits for the entries shown.
 * @param slugs - The entries expected.
 */
async function waitShown (...slugs: string[]): Promise<void> {
  await vi.waitFor(() => expect(shown()).toEqual(slugs), { timeout: 5000 })
}

/**
 * Waits for the number of checks run and lets the last one be read.
 * @param count - The number expected.
 */
async function waitChecks (count: number): Promise<void> {
  await vi.waitFor(async () => expect(await checks()).toBe(count), { timeout: 5000 })
  await delay(150)
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'bootstrap-spec-'))
  streams = []
  runs = []
  published = []
  refusal = null
  readAuth.mockReset().mockResolvedValue('')
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  bootstrap = new DevtoolBootstrap({
    publish: async tasks => {
      published.push(tasks)
    },
    run: async (data, hooks) => {
      runs.push({ data, hooks })
      if (refusal) {
        throw refusal
      }
      const stream = new FakeStream(data.projectSlug, data.directorySlug, data.options?.command ?? null, data.args, data.options?.cwd, data.env ?? {})
      stream.tag = data.options?.tag ?? null
      streams.push(stream)
      bootstrap.watch(stream as unknown as DevtoolCommandStream)
      return stream as unknown as DevtoolCommandStream
    },
    streams: () => streams as unknown as DevtoolCommandStream[],
    readAuth
  })
})

afterEach(async () => {
  bootstrap.configure([], folder)
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('the checks of the bootstrap', () => {
  it('proposes the entries whose check fails when the server starts, in order, with what the check wrote last', async () => {
    await fs.writeFile(path.join(folder, 'ready'), '')
    bootstrap.configure([entry('tools'), entry('ready'), entry('scheduled', { startup: false }), entry('silent', { check: line('exit 7') })], folder)
    expect(statuses()).toEqual({ tools: 'unchecked', ready: 'unchecked', scheduled: 'unchecked', silent: 'unchecked' })
    const before = Date.now()

    bootstrap.start()

    await waitShown('tools', 'silent')
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'todo', ready: 'done', scheduled: 'unchecked', silent: 'todo' }))
    const [tools, ready, scheduled, silent] = bootstrap.state()
    expect(tools).toEqual({ slug: 'tools', name: 'TOOLS', command: null, status: 'todo', reason: 'tools is missing', failure: null, checking: false, checkedAt: tools.checkedAt, postponed: false, attended: false, tag: null })
    expect(tools.checkedAt).toBeGreaterThanOrEqual(before)
    expect(ready.reason).toBe('')
    expect(ready.checkedAt).toBeGreaterThanOrEqual(before)
    expect(scheduled.checkedAt).toBeNull()
    expect(silent.reason).toBe('Exit code 7')
    expect(published.at(-1)).toEqual(bootstrap.state())
  })

  it('checks every entry again on demand, telling what is to do without proposing it', async () => {
    bootstrap.configure([entry('tools', { startup: false }), entry('token')], folder)
    bootstrap.start()
    await waitShown('token')

    bootstrap.checkAll()

    expect(bootstrap.state().map(task => task.checking)).toEqual([true, true])
    await waitChecks(3)
    expect(statuses()).toEqual({ tools: 'todo later', token: 'todo' })
    bootstrap.postpone(['token'])
    bootstrap.checkAll()
    await waitChecks(5)
    expect(statuses()).toEqual({ tools: 'todo later', token: 'todo later' })

    bootstrap.proposeAll()
    expect(shown()).toEqual(['tools', 'token'])
  })

  it('leaves an entry put off as it is when its next check cannot tell', async () => {
    bootstrap.configure([entry('tools', { check: line('echo x >> checks; test -f broken && exit 127; echo missing; exit 1') })], folder)
    bootstrap.start()
    await waitShown('tools')
    bootstrap.postpone(['tools'])
    await fs.writeFile(path.join(folder, 'broken'), '')
    bootstrap.checkAll()
    await waitChecks(2)
    expect(bootstrap.state()).toMatchObject([{ status: 'todo', postponed: true, reason: 'missing', failure: 'Exit code 127' }])
    await fs.rm(path.join(folder, 'broken'))
    bootstrap.checkAll()
    await waitChecks(3)
    expect(bootstrap.state()).toMatchObject([{ status: 'todo', reason: 'missing', failure: null }])
  })

  it('reads the reason in the output of the check alone, its colors left out', async () => {
    const check = line('printf "\\033[31mToken expired\\033[0m\\n\\n" >&2; exit 1')
    bootstrap.configure([entry('token', { check })], folder)
    bootstrap.start()
    await waitShown('token')
    expect(bootstrap.state()[0].reason).toBe('Token expired')
  })

  it.each([['is not found', 'no-such-program-here'], ['cannot be run', './checks'], ['is ended by a signal', 'kill -TERM $$']])('proposes nothing when the check %s, and tells why', async (_, script) => {
    await fs.writeFile(path.join(folder, 'checks'), '')
    bootstrap.configure([entry('tools', { check: line(script) })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledWith('Bootstrap', 'tools', expect.stringContaining('Not checked')))
    expect(shown()).toEqual([])
    expect(bootstrap.state()).toMatchObject([{ status: 'unknown', reason: '', failure: expect.stringMatching(/\S/) as string }])
  })

  it('gives the check its environment, the values it reads never shown', async () => {
    const check = line('echo "token $TOKEN refused in $(pwd)"; exit 1', { env: { TOKEN: '{{ $(printf secret-value) }}' }, automation: { opAccount: null, unless: null, answers: [] } })
    bootstrap.configure([entry('token', { check })], folder)
    bootstrap.start()
    await waitShown('token')
    expect(bootstrap.state()[0].reason).toContain('refused in')
    expect(bootstrap.state()[0].reason).not.toContain('secret-value')
  })

  it('checks on its schedule', async () => {
    bootstrap.configure([entry('tools', { startup: false, cron: '* * * * * *' })], folder)
    bootstrap.start()
    await waitShown('tools')
  })

  it('puts entries off until their next check', async () => {
    bootstrap.configure([entry('tools', { cron: '* * * * * *' }), entry('token')], folder)
    bootstrap.start()
    await waitShown('tools', 'token')
    bootstrap.postpone(['tools', 'token', 'unknown'])
    expect(shown()).toEqual([])
    await waitShown('tools')
  })
})

describe('the actions of the bootstrap', () => {
  it('runs the action asked for once, however many times it is asked, and forgets the entry once its check succeeds', async () => {
    bootstrap.configure([entry('tools', { action: line('true', { env: { CHANNEL: 'stable' } }) })], folder)
    bootstrap.start()
    await waitShown('tools')

    await Promise.all([bootstrap.run('tools', []), bootstrap.run('tools', [])])

    expect(runs).toHaveLength(1)
    expect(runs[0].data).toMatchObject({ projectSlug: null, args: ['sh', '-c', 'true'], env: { CHANNEL: 'stable' }, name: 'TOOLS', options: { cwd: folder, redirect: true } })
    expect(shown()).toEqual(['tools running'])
    await fs.writeFile(path.join(folder, 'tools'), '')
    streams[0].end()
    await waitShown()
  })

  it('proposes the entry again when its action did not fix the check', async () => {
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await waitShown('tools')
    await bootstrap.run('tools', [])
    streams[0].end(1)
    await waitShown('tools')
  })

  it.each([['failed', 1, false], ['was stopped', 0, true]])('keeps an entry to do when its action %s and its check cannot tell', async (_, exitCode, stopped) => {
    bootstrap.configure([entry('tools', { check: line('test -f broken && exit 127; echo missing; exit 1') })], folder)
    bootstrap.start()
    await waitShown('tools')
    await fs.writeFile(path.join(folder, 'broken'), '')
    await bootstrap.run('tools', [])
    streams[0].end(exitCode, stopped)
    await waitShown('tools')
    expect(bootstrap.state()[0].reason).toBe('missing')
  })

  it('proposes an entry whose check never told anything when its action fails or cannot start, for that reason alone', async () => {
    bootstrap.configure([entry('tools', { check: line('exit 127') })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'unknown' }))
    await bootstrap.run('tools', [])
    streams[0].end(1)
    await waitShown('tools')
    expect(bootstrap.state()).toMatchObject([{ reason: 'Its action did not succeed', failure: 'Exit code 127' }])
    refusal = new Error('The worktree is being removed')
    await bootstrap.run('tools', [])
    expect(bootstrap.state()).toMatchObject([{ slug: 'tools', status: 'todo', postponed: false, tag: null, reason: 'The worktree is being removed', failure: null }])
    refusal = null
    await bootstrap.run('tools', [])
    streams[1].end(1)
    await waitShown('tools')
    expect(bootstrap.state()).toMatchObject([{ reason: 'Its action did not succeed', failure: 'Exit code 127' }])
  })

  it('runs a command of the configuration with the values typed, in a dialog when asked to', async () => {
    const args = ['./setup', { name: 'channel', kind: 'text' as const, choices: [], display: 'buttons' as const, optional: false, default: null }]
    bootstrap.configure([entry('tools', { action: line('', { target: TARGET, args }), prompt: true })], folder)
    bootstrap.start()
    await waitShown('tools')

    await bootstrap.run('tools', ['stable'])

    expect(runs[0].data).toMatchObject({ projectSlug: 'acme', directorySlug: 'api', args: ['./setup', 'stable'], options: { command: 'setup', inputs: ['stable'], redirect: false } })
    expect(bootstrap.state()[0]).toMatchObject({ command: TARGET, status: 'running', attended: true, tag: runs[0].data.options?.tag })
    expect(bootstrap.state()[0].tag).toBeTruthy()

    streams[0].end(1)
    streams.push(new FakeStream('acme', 'api', 'setup'))
    await vi.waitFor(() => expect(bootstrap.state()).toMatchObject([{ status: 'running', checking: false, attended: false, tag: null }]))
  })

  it('runs at once an action needing no confirmation, never twice in a row, proposing it when it fixed nothing', async () => {
    bootstrap.configure([entry('tools', { confirm: false })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(runs).toHaveLength(1))
    expect(shown()).toEqual([])
    expect(runs[0].data.options?.redirect).toBe(false)
    streams[0].end()
    await waitShown('tools')
    expect(runs).toHaveLength(1)
  })

  it('does not run again on its schedule an action needing no confirmation that fixed nothing, put off or not', async () => {
    bootstrap.configure([entry('tools', { confirm: false, cron: '* * * * * *' })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(runs).toHaveLength(1))
    streams[0].end()
    await waitShown('tools')
    bootstrap.postpone(['tools'])
    const done = await checks()
    await vi.waitFor(async () => expect(await checks()).toBeGreaterThanOrEqual(done + 2), { timeout: 5000 })
    await delay(150)
    expect(runs).toHaveLength(1)
  })

  it('proposes rather than runs again an action that succeeded when its check could not tell then, until a check succeeds', async () => {
    const check = line('test -f broken && exit 127; test -f ready && exit 0; echo missing; exit 1')
    bootstrap.configure([entry('tools', { confirm: false, check })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    await fs.writeFile(path.join(folder, 'broken'), '')
    streams[0].end()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'unknown' }))
    await fs.rm(path.join(folder, 'broken'))
    bootstrap.checkAll()
    await vi.waitFor(() => expect(bootstrap.state()).toMatchObject([{ status: 'todo', reason: 'missing' }]))
    expect(runs).toHaveLength(1)

    await fs.writeFile(path.join(folder, 'ready'), '')
    bootstrap.checkAll()
    await vi.waitFor(() => expect(bootstrap.state()[0].status).toBe('done'))
    await fs.rm(path.join(folder, 'ready'))
    bootstrap.checkAll()
    await vi.waitFor(() => expect(runs).toHaveLength(2))
  })

  it('follows a command started by hand, its entry to do or done, checked again once it ends', async () => {
    const stream = new FakeStream('acme', 'api', 'setup')
    stream.active = false
    bootstrap.watch(stream as unknown as DevtoolCommandStream)
    bootstrap.configure([entry('tools', { action: line('', { target: TARGET, args: ['./setup'] }) }), entry('other')], folder)
    bootstrap.start()
    await waitShown('tools', 'other')
    stream.restart()
    expect(shown()).toEqual(['other'])
    await fs.writeFile(path.join(folder, 'tools'), '')
    stream.end()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'done', other: 'todo' }))
    stream.restart()
    expect(statuses()).toEqual({ tools: 'running', other: 'todo' })
    await fs.rm(path.join(folder, 'tools'))
    stream.end()
    await waitShown('tools', 'other')
    expect(runs).toEqual([])
  })

  it('no longer waits for an action the developer asked for once it ended, its terminal started again later', async () => {
    bootstrap.configure([entry('tools', { action: line('', { target: TARGET, args: ['./setup'] }) })], folder)
    bootstrap.start()
    await waitShown('tools')
    await bootstrap.run('tools', [])
    expect(shown()).toEqual(['tools running'])
    streams[0].end(1)
    await waitShown('tools')
    streams[0].restart()
    expect(statuses()).toEqual({ tools: 'running' })
    expect(shown()).toEqual([])
  })

  it.each([['a command of the configuration', { target: TARGET }, { target: { ...TARGET, slug: 'install' } }], ['a command line', { args: ['./setup'] }, { args: ['./install'] }]])('follows a replaced action to its end only, its terminal started again later left alone, for %s', async (_, first: Partial<BootstrapCommand>, second: Partial<BootstrapCommand>) => {
    bootstrap.configure([entry('tools', { action: line('', first) })], folder)
    bootstrap.start()
    await waitShown('tools')
    await bootstrap.run('tools', [])
    streams[0].end(1)
    await waitShown('tools')
    bootstrap.configure([entry('tools', { action: line('', { ...first, notifications: true }) })], folder)
    streams[0].restart()
    expect(statuses()).toEqual({ tools: 'running' })
    bootstrap.configure([entry('tools', { action: line('', second) })], folder)
    expect(statuses()).toEqual({ tools: 'running' })
    streams[0].end(1)
    await waitShown('tools')
    streams[0].restart()
    expect(statuses()).toEqual({ tools: 'todo' })
    expect(streams[0].events.listenerCount('update')).toBe(1)
  })

  it.each([true, false])('follows a command started by hand during the check rather than proposing or starting it, confirm: %s', async confirm => {
    const check = line('while ! test -f go; do sleep 0.05; done; echo missing; exit 1')
    bootstrap.configure([entry('tools', { confirm, check, action: line('', { target: TARGET, args: ['./setup'] }) })], folder)
    bootstrap.start()
    streams.push(new FakeStream('acme', 'api', 'setup'))
    await fs.writeFile(path.join(folder, 'go'), '')
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'running' }))
    expect(runs).toEqual([])
    streams[0].end()
    await waitShown('tools')
  })

  it('runs an action on demand even when nothing is to be done', async () => {
    await fs.writeFile(path.join(folder, 'tools'), '')
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'done' }))
    await bootstrap.run('tools', [])
    expect(runs).toHaveLength(1)
    expect(shown()).toEqual(['tools running'])
    streams[0].end()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'done' }))
  })

  it('proposes an action needing no confirmation when someone has to choose its inputs', async () => {
    const args = ['./setup', { name: 'channel', kind: 'choice' as const, choices: [{ value: 'stable', label: 'stable' }], display: 'buttons' as const, optional: false, default: null }]
    bootstrap.configure([entry('tools', { confirm: false, action: line('', { target: TARGET, args }) })], folder)
    bootstrap.start()
    await waitShown('tools')
    expect(runs).toEqual([])
  })

  it('waits for the end of a command already started by hand rather than checking or starting it', async () => {
    const stream = new FakeStream('acme', 'api', 'setup')
    streams.push(stream)
    bootstrap.configure([entry('tools', { action: line('', { target: TARGET, args: ['./setup'] }) })], folder)
    bootstrap.start()
    await delay(150)
    expect(await checks()).toBe(0)
    expect(shown()).toEqual([])

    stream.end()
    await waitShown('tools')

    stream.restart()
    expect(statuses()).toEqual({ tools: 'running' })
    expect(shown()).toEqual([])
    await fs.writeFile(path.join(folder, 'tools'), '')
    stream.end()
    await waitChecks(2)
    expect(shown()).toEqual([])
    expect(runs).toEqual([])
  })
})

describe('a change of the configuration', () => {
  it('checks the entries that appear and forgets those that are gone, the others keeping where they stand', async () => {
    bootstrap.configure([entry('tools'), entry('token')], folder)
    bootstrap.start()
    await waitShown('tools', 'token')

    bootstrap.configure([entry('token'), entry('hooks')], folder)

    expect(shown()).toEqual(['token'])
    await waitShown('token', 'hooks')
    expect(await checks()).toBe(3)
  })

  it('checks again an entry to do whose check changed', async () => {
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await waitShown('tools')
    bootstrap.configure([entry('tools', { check: line('true') })], folder)
    await waitShown()
  })

  it('forgets what the check of an entry to do answered once it changed, the new one telling nothing', async () => {
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await waitShown('tools')
    bootstrap.configure([entry('tools', { check: line('exit 127') })], folder)
    await vi.waitFor(() => expect(bootstrap.state()).toMatchObject([{ status: 'todo', reason: 'Its check changed', failure: 'Exit code 127' }]))
    await bootstrap.run('tools', [])
    streams[0].end(1)
    await waitShown('tools')
    expect(bootstrap.state()[0].reason).toBe('Its action did not succeed')
  })

  it('keeps to do an entry whose action was stopped when it changes during the check that follows, never run again on its own', async () => {
    const check = line('test -f broken || { echo missing; exit 1; }; echo tools >> checks; while ! test -f go; do sleep 0.05; done; exit 127')
    bootstrap.configure([entry('tools', { confirm: false, check })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    await fs.writeFile(path.join(folder, 'broken'), '')
    streams[0].end(0, true)
    await waitChecks(1)
    bootstrap.configure([entry('tools', { confirm: false, check, name: 'Renamed' })], folder)
    await waitChecks(2)
    await fs.writeFile(path.join(folder, 'go'), '')
    await waitShown('tools')
    expect(bootstrap.state()).toMatchObject([{ status: 'todo', reason: 'missing', failure: 'Exit code 127' }])
    await fs.rm(path.join(folder, 'broken'))
    bootstrap.checkAll()
    await vi.waitFor(() => expect(bootstrap.state()).toMatchObject([{ status: 'todo', checking: false, failure: null }]))
    expect(runs).toHaveLength(1)
  })

  it('stops the schedule and the check of an entry that is gone', async () => {
    bootstrap.configure([entry('slow', { check: line('echo $$ > pid; sleep 60') }), entry('tools', { startup: false, cron: '* * * * * *' })], folder)
    bootstrap.start()
    const pid = await vi.waitFor(async () => Number(await fs.readFile(path.join(folder, 'pid'), 'utf8')) || Promise.reject(new Error('not started')), { timeout: 5000 })

    bootstrap.configure([], folder)

    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
    const done = await checks()
    await delay(1200)
    expect(await checks()).toBe(done)
    expect(shown()).toEqual([])
  })

  it('checks again an entry with nothing to do whose check changed', async () => {
    await fs.writeFile(path.join(folder, 'tools'), '')
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'done' }))
    bootstrap.configure([entry('tools', { check: line('echo "too old"; exit 1') })], folder)
    await waitShown('tools')
  })

  it('reads no other value of a check stopped while it waits for one', async () => {
    let answer: (value: string) => void = () => undefined
    readAuth.mockImplementation(async () => new Promise<string>(resolve => {
      answer = resolve
    }))
    const check = line('true', { env: { USER_NAME: '{{ auth://username }} {{ auth://email }}', TOKEN: '{{ auth://token }}' } })
    bootstrap.configure([entry('tools', { check })], folder)
    bootstrap.start()
    await vi.waitFor(() => expect(readAuth).toHaveBeenCalled())
    bootstrap.configure([], folder)
    answer('ada')
    await delay(50)
    expect(readAuth.mock.calls).toEqual([['username']])
  })

  it('follows the command line of an entry removed then brought back while it runs rather than running it twice', async () => {
    const entries = [entry('tools', { confirm: false, action: line('', { args: ['./setup'] }) })]
    bootstrap.configure(entries, folder)
    bootstrap.start()
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    bootstrap.configure([], folder)
    bootstrap.configure(entries, folder)
    expect(statuses()).toEqual({ tools: 'running' })
    await fs.writeFile(path.join(folder, 'tools'), '')
    streams[0].end()
    await vi.waitFor(() => expect(statuses()).toEqual({ tools: 'done' }))
    expect(runs).toHaveLength(1)

    streams[0].restart()
    bootstrap.configure([entry('elsewhere', { confirm: false, action: line('', { args: ['./setup'], env: { CHANNEL: 'beta' } }) })], folder)
    await vi.waitFor(() => expect(runs).toHaveLength(2))
  })

  it('leaves alone the terminal of an entry that is gone', async () => {
    bootstrap.configure([entry('tools')], folder)
    bootstrap.start()
    await waitShown('tools')
    await bootstrap.run('tools', [])
    bootstrap.configure([], folder)
    streams[0].end(1)
    await waitChecks(1)
    expect(shown()).toEqual([])
    expect(streams[0].events.listenerCount('update')).toBe(1)
  })
})

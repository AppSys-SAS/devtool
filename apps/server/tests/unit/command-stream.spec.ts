import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import xtermHeadless from '@xterm/headless'
import { describe, expect, it, vi } from 'vitest'
import type { StreamUpdatePayload } from '@appsys-sas/devtool-shared'
import type { CommandAutomation } from '../../src/command-automation.js'
import { type CommandStreamHooks, DevtoolCommandStream, infoContent } from '../../src/command-stream.js'
import { ptyHost } from '../../src/pty-host-client.js'

/** A stopped terminal whose output is written without running a command. */
interface WrittenStream {
  stream: DevtoolCommandStream
  write: (content: string) => void
}

/**
 * Builds a stopped terminal keeping a given history, its output written by hand.
 * @param history The characters of output kept.
 * @returns The terminal and a way to write its output.
 */
function writtenStream (history: number): WrittenStream {
  const server = {
    config: { adt: { cacheDir: '/tmp', terminals: { history, scrollback: 0 } } },
    http: { openConnections: () => [], sendToWsConnections: async () => undefined },
    removeCommandStream: () => undefined,
    startRefusal: () => null
  }
  const stream = new (DevtoolCommandStream as unknown as new (owner: unknown) => DevtoolCommandStream)(server)
  const output = stream as unknown as { addOutput: (type: 'stdout', content: string) => void }
  return { stream, write: content => output.addOutput('stdout', content) }
}

describe('DevtoolCommandStream start', () => {
  it('starts no process in a folder where the server lets no command start, telling why, in a terminal or detached', async () => {
    const refusal = 'Not started: the worktree /work/feature is being removed'
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: {} },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: vi.fn<(folder: string) => string | null>(() => refusal)
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown, detached?: boolean, hooks?: { onExit?: (exitCode: number) => void }) => Promise<DevtoolCommandStream>
    const data = { projectSlug: null, args: ['node', '-e', ''], options: { cwd: '/work/feature/apps' } }

    const onExit = vi.fn<(exitCode: number) => void>()
    const stream = await create(server, data, false, { onExit })
    expect(stream.running).toBe(false)
    expect(stream.exitCode).toBe(127)
    expect(onExit.mock.calls).toEqual([[127]])
    expect(JSON.stringify(stream.output)).toContain(refusal)
    expect(server.startRefusal).toHaveBeenCalledWith('/work/feature/apps')
    await expect(create(server, data, true)).rejects.toThrow(refusal)

    server.startRefusal.mockReset().mockReturnValueOnce(null).mockReturnValue(refusal)
    const late = await create(server, data)
    expect(server.startRefusal).toHaveBeenCalledTimes(2)
    expect(late.running).toBe(false)
    expect(late.exitCode).toBe(127)
    expect(late.launchedIn).toBeNull()
  })

  it('keeps the real folder its process starts in, the links leading to it followed then', async () => {
    const real = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'command-stream-launch-')))
    const link = `${real}-link`
    await fs.symlink(real, link)
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: {} },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: () => null
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const spawn = vi.spyOn(ptyHost, 'spawn').mockReturnValue({ started: Promise.resolve(4242), errors: [], write: () => undefined, resize: () => undefined, remember: () => undefined, kill: () => undefined })
    try {
      const stream = await create(server, { projectSlug: null, args: ['true'], options: { cwd: link } })
      expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: link }), expect.anything())
      expect(stream.launchedIn).toBe(real)
    } finally {
      spawn.mockRestore()
      await fs.rm(link, { force: true })
      await fs.rm(real, { recursive: true, force: true })
    }
  })

  it('tells a process stopped on demand from one that ended on its own, until the command is asked to start again', async () => {
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: {} },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: (): string | null => null
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    let exit = (_exitCode: number): void => undefined
    const spawn = vi.spyOn(ptyHost, 'spawn').mockImplementation((_request, listeners) => {
      exit = listeners.exit
      return { started: Promise.resolve(4242), errors: [], write: () => undefined, resize: () => undefined, remember: () => undefined, kill: () => undefined }
    })
    try {
      const stream = await create(server, { projectSlug: null, args: ['true'], options: { cwd: os.tmpdir() } })
      const internals = stream as unknown as { killTree: () => Promise<void> }
      internals.killTree = async () => exit(143)
      exit(0)
      expect(stream).toMatchObject({ running: false, stopped: false, exitCode: 0 })
      await stream.update({ action: 'start' })
      await stream.update({ action: 'stop' })
      expect(stream).toMatchObject({ running: false, stopped: true, exitCode: 0 })
      server.startRefusal = () => 'Not started: the worktree is being removed'
      await stream.update({ action: 'start' })
      expect(stream).toMatchObject({ running: false, stopped: false, exitCode: 127 })
    } finally {
      spawn.mockRestore()
    }
  })
})

describe('DevtoolCommandStream configuration changes', () => {
  /**
   * Builds the section `main` whose project `web` declares the command `dev`.
   * @param env - The environment of the command.
   * @returns The sections.
   */
  function projectsWith (env: Record<string, string>): Record<string, unknown> {
    return { main: { directories: { web: { path: os.tmpdir(), extras: { dev: { slug: 'dev', args: ['node', '-e', ''], env } } } } } }
  }

  it('tells once the configuration gives its command other values than those it took, and takes them on its next start', async () => {
    const sent: StreamUpdatePayload[] = []
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: projectsWith({ API: 'one' }) },
      http: {
        openConnections: () => [],
        sendToWsConnections: async (type: string, data: unknown) => {
          if (type === 'streamUpdate') {
            sent.push(data as StreamUpdatePayload)
          }
        }
      },
      removeCommandStream: () => undefined,
      startRefusal: vi.fn<() => string | null>(() => 'Not started'),
      commandAutomation: () => null
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const stream = await create(server, { projectSlug: 'main', directorySlug: 'web', args: [], options: { command: 'dev' } })
    expect(stream.outdated).toBeNull()
    const told = sent.length
    await stream.configChanged()
    expect(sent).toHaveLength(told)

    server.config.projects = projectsWith({ API: 'two' })
    await stream.configChanged()
    expect(sent.at(-1)).toMatchObject({ outdated: 'values', env: { API: 'one' } })
    await stream.configChanged()
    expect(sent).toHaveLength(told + 1)

    server.startRefusal.mockReturnValue(null)
    const spawn = vi.spyOn(ptyHost, 'spawn').mockReturnValue({ started: Promise.resolve(4242), errors: [], write: () => undefined, resize: () => undefined, remember: () => undefined, kill: () => undefined })
    try {
      await stream.update({ action: 'start' })
      expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ env: expect.objectContaining({ API: 'two' }) as unknown }), expect.anything())
      expect(stream.outdated).toBeNull()
      expect(sent.at(-1)).toMatchObject({ outdated: null, env: { API: 'two' } })
    } finally {
      spawn.mockRestore()
    }

    server.config.projects = {}
    expect(stream.outdated).toBeNull()
  })

  it('tells once the configuration gives its command another automation, its patterns compared with their flags, and takes it on its next start', async () => {
    const answer = (pattern: RegExp, value: string): CommandAutomation => ({ unless: null, opAccount: null, answers: [{ pattern, value }] })
    let automation = answer(/Name\?/, 'one')
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: projectsWith({ API: 'one' }) },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: () => 'Not started',
      commandAutomation: () => automation
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const stream = await create(server, { projectSlug: 'main', directorySlug: 'web', args: [], options: { command: 'dev' } })
    automation = answer(/Name\?/, 'one')
    expect(stream.outdated).toBeNull()
    automation = answer(/Name\?/i, 'one')
    expect(stream.outdated).toBe('values')
    automation = answer(/Name\?/, 'two')
    expect(stream.outdated).toBe('values')

    await stream.update({ action: 'start' })
    expect(stream.outdated).toBeNull()
    expect((stream as unknown as { automation: CommandAutomation }).automation).toBe(automation)
  })

  it('keeps what it took once the inputs of its command changed, telling its terminal to start it again from its project', async () => {
    const choice = (choices: string[]): Record<string, unknown> => ({ name: 'mode', kind: 'choice', choices: choices.map(value => ({ value, label: value })), display: 'buttons', optional: false, default: null })
    const projectsOf = (args: unknown[], env: Record<string, string>): Record<string, unknown> => ({ main: { directories: { web: { path: os.tmpdir(), extras: { dev: { slug: 'dev', args, env } } } } } })
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: projectsOf(['run', choice(['fast', 'slow'])], { API: 'one' }) },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: () => 'Not started',
      commandAutomation: () => null
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const stream = await create(server, { projectSlug: 'main', directorySlug: 'web', args: [], options: { command: 'dev', inputs: ['slow'] } })
    expect(stream.args).toEqual(['run', 'slow'])

    server.config.projects = projectsOf(['run', choice(['fast'])], { API: 'two' })
    expect(stream.outdated).toBe('inputs')
    await stream.update({ action: 'start' })
    expect(stream.outdated).toBe('inputs')
    expect(stream.env).toEqual({ API: 'one' })
    expect(JSON.stringify(stream.output)).toContain('The inputs of the command changed in the configuration: start it again from its project to take its new values.')

    server.config.projects = projectsOf(['go', choice(['fast', 'slow'])], { API: 'two' })
    await stream.update({ action: 'start' })
    expect(stream.outdated).toBeNull()
    expect(stream.args).toEqual(['go', 'slow'])
    expect(stream.env).toEqual({ API: 'two' })
  })

  it('starts nothing more while a start is being prepared, that start keeping the values it began with', async () => {
    const automation: CommandAutomation = { unless: ['check'], opAccount: null, answers: [] }
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: projectsWith({ API: 'one' }) },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: vi.fn<() => string | null>(() => 'Not started'),
      commandAutomation: () => automation
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const stream = await create(server, { projectSlug: 'main', directorySlug: 'web', args: [], options: { command: 'dev' } })
    server.startRefusal.mockReturnValue(null)
    let checked = (_done: boolean): void => undefined
    const check = vi.spyOn(stream as unknown as { alreadyDone: (unless: string[]) => Promise<boolean> }, 'alreadyDone').mockReturnValue(new Promise<boolean>(resolve => {
      checked = resolve
    }))
    const spawn = vi.spyOn(ptyHost, 'spawn').mockReturnValue({ started: Promise.resolve(4242), errors: [], write: () => undefined, resize: () => undefined, remember: () => undefined, kill: () => undefined })
    try {
      const first = stream.update({ action: 'start' })
      await vi.waitFor(() => expect(check).toHaveBeenCalled())
      server.config.projects = projectsWith({ API: 'two' })
      await stream.update({ action: 'start' })
      await stream.update({ action: 'restart' })
      expect(stream.env).toEqual({ API: 'one' })
      expect(JSON.stringify(stream.output).match(/The command is already starting\./g)).toHaveLength(2)

      checked(false)
      await first
      expect(spawn).toHaveBeenCalledTimes(1)
      expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ env: expect.objectContaining({ API: 'one' }) as unknown }), expect.anything())
      expect(stream.running).toBe(true)
      expect(stream.outdated).toBe('values')
    } finally {
      spawn.mockRestore()
    }
  })

  it('never tells a command started outside the configuration to take other values', async () => {
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: projectsWith({ API: 'one' }) },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: () => 'Not started'
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown) => Promise<DevtoolCommandStream>
    const stream = await create(server, { projectSlug: 'main', directorySlug: 'web', args: ['node'], env: { API: 'typed' } })
    server.config.projects = projectsWith({ API: 'two' })
    expect(stream.outdated).toBeNull()
  })
})

describe('DevtoolCommandStream skip', () => {
  it('tells whoever follows the command that its unless check skipped it, never that a process ended', async () => {
    const server = {
      config: { adt: { cacheDir: '/tmp', shell: null, terminals: { history: 1000, scrollback: 0 } }, projects: {} },
      http: { openConnections: () => [], sendToWsConnections: async () => undefined },
      removeCommandStream: () => undefined,
      startRefusal: () => null
    }
    const create = DevtoolCommandStream.create.bind(DevtoolCommandStream) as unknown as (owner: unknown, data: unknown, detached: boolean, hooks: CommandStreamHooks) => Promise<DevtoolCommandStream>
    const onExit = vi.fn<(exitCode: number) => void>()
    const onSkip = vi.fn<() => void>()

    const stream = await create(server, { projectSlug: null, args: ['false'], options: { cwd: os.tmpdir() } }, false, { automation: { unless: ['true'], answers: [] } as unknown as CommandAutomation, onExit, onSkip })
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onExit).not.toHaveBeenCalled()
    expect(stream.running).toBe(false)
    expect(stream.exitCode).toBe(0)
    expect(JSON.stringify(stream.output)).toContain('Skipped: true succeeded')

    let checked = (_done: boolean): void => undefined
    vi.spyOn(stream as unknown as { alreadyDone: (unless: string[]) => Promise<boolean> }, 'alreadyDone').mockReturnValue(new Promise<boolean>(resolve => {
      checked = resolve
    }))
    const told: boolean[] = []
    stream.events.on('update', () => told.push(stream.active))
    expect(stream.active).toBe(false)
    const start = stream.update({ action: 'start' })
    expect(stream).toMatchObject({ active: true, running: false })
    checked(true)
    await start
    expect(stream).toMatchObject({ active: false, running: false })
    expect(told.at(-1)).toBe(false)
  })
})

describe('DevtoolCommandStream screen', () => {
  it('renders the screen again after it was dropped for output left unread, from the output kept', async () => {
    const { stream, write } = writtenStream(1000)
    write('hello\r\n')
    expect(await stream.screen()).toContain('hello')

    for (let index = 0; index < 3; index++) {
      write(`${'x'.repeat(390)}\r\n`)
    }
    write('latest\r\n')
    const screen = await stream.screen()
    expect(screen).toContain('latest')
    expect(await stream.screen()).toBe(screen)
  })

  it('keeps the output of the terminal within its history, its cursor moving on', () => {
    const { stream, write } = writtenStream(1000)
    for (let index = 0; index < 10; index++) {
      write('x'.repeat(200))
    }
    expect(stream.output.reduce((sum, line) => sum + line.content.length + 64, 0)).toBeLessThanOrEqual(1000)
    expect(stream.outputStart + stream.output.length).toBe(10)
  })

  it('refuses to close a terminal while its command is being started, and closes it once started', async () => {
    const { stream } = writtenStream(1000)
    let checked = (_done: boolean): void => undefined
    const internals = stream as unknown as { automation: unknown, alreadyDone: () => Promise<boolean> }
    internals.automation = { unless: ['true'], answers: [] }
    internals.alreadyDone = async () => new Promise(resolve => {
      checked = resolve
    })

    const starting = stream.update({ action: 'start' })
    await expect(stream.update({ action: 'close' })).rejects.toThrow('Process starting')
    checked(true)
    await starting
    await expect(stream.update({ action: 'close' })).resolves.toBeUndefined()
  })

  it('signals only the process it stops when its descendants cannot be signaled, never the one running since', async () => {
    const { stream } = writtenStream(1000)
    const signaled: string[] = []
    const stopped = { kill: () => signaled.push('stopped') }
    const internals = stream as unknown as { proc: unknown, killTree: (proc: unknown, pid: number, signal: string) => Promise<void> }
    internals.proc = { kill: () => signaled.push('running') }
    await internals.killTree(stopped, 999_999, 'SIGUNKNOWN')
    expect(signaled).toEqual(['stopped'])
  })

  it('keeps the command running while the process it stops has not exited, with the signal it was given, and signals it once', async () => {
    const { stream } = writtenStream(1000)
    const signals: string[] = []
    let exit = (): void => undefined
    const internals = stream as unknown as { proc: unknown, exited: Promise<void> | null, killTree: (proc: unknown, pid: number, signal: string) => Promise<void> }
    internals.proc = { started: Promise.resolve(4242) }
    internals.exited = new Promise(resolve => {
      exit = resolve
    })
    internals.killTree = async (_proc, _pid, signal) => {
      signals.push(signal)
    }
    stream.killSignal = 'SIGHUP'

    const first = stream.update({ action: 'stop' })
    const second = stream.update({ action: 'stop' })
    await new Promise(resolve => {
      setTimeout(resolve, 20)
    })
    expect(signals).toEqual(['SIGHUP'])
    expect(stream.stoppedDate).toBeNull()

    exit()
    await Promise.all([first, second])
    expect(signals).toEqual(['SIGHUP'])
  })
})

/**
 * Writes text in a terminal and waits for it to be parsed.
 * @param terminal The terminal.
 * @param text The text.
 * @returns Once written.
 */
async function write (terminal: InstanceType<typeof xtermHeadless.Terminal>, text: string): Promise<void> {
  await new Promise<void>(resolve => {
    terminal.write(text, resolve)
  })
}

describe('DevtoolCommandStream expected ports', () => {
  it('watches the local ports its services send requests to, never the other ports the directory declares', () => {
    const server = {
      config: {
        adt: { cacheDir: '/tmp', terminals: { history: 1000, scrollback: 0 } },
        projects: {
          main: {
            directories: {
              api: {
                ports: { http: 3000, hmr: 24678 },
                loadBalancer: { web: { targets: ['http://127.0.0.1:3000/', 'http://localhost:4000/', 'http://api.example.dev:5000/'] } }
              }
            }
          }
        }
      }
    }
    const stream = new (DevtoolCommandStream as unknown as new (owner: unknown) => DevtoolCommandStream)(server)
    stream.projectSlug = 'main'
    stream.directorySlug = 'api'
    expect((stream as unknown as { expectedPorts: () => number[] }).expectedPorts()).toEqual([3000, 4000])
  })
})

describe('infoContent', () => {
  it('leaves the line a scrolling terminal opens after an information without its background', async () => {
    const terminal = new xtermHeadless.Terminal({ cols: 30, rows: 3, allowProposedApi: true })
    await write(terminal, 'one\r\ntwo\r\nthree')
    await write(terminal, `\r\n${infoContent('Execute Command: yarn start\n')}\r\n`)

    const buffer = terminal.buffer.active
    const rows = Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)!)
    const command = rows.findIndex(line => line.translateToString(true).startsWith('Execute Command'))
    expect(command).toBeGreaterThanOrEqual(0)
    expect(rows[command].getCell(0)!.isBgDefault()).toBe(false)
    for (const line of rows.slice(command + 1)) {
      expect(Array.from({ length: terminal.cols }, (_, column) => line.getCell(column)!.isBgDefault())).toEqual(Array.from({ length: terminal.cols }, () => true))
    }
    terminal.dispose()
  })

  it('colors every line of an information, never its line breaks', () => {
    expect(infoContent('first\r\nsecond\n')).toBe('\u001b[38;5;195m\u001b[48;5;27mfirst\u001b[0m\r\n\u001b[38;5;195m\u001b[48;5;27msecond\u001b[0m\n')
  })
})

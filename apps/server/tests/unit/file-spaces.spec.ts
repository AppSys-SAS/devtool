import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadMergedConfig } from '@appsys-sas/devtool-config'
import { withItemLock } from '@appsys-sas/devtool-environment'
import type { McpRules, ProjectDefinition } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpHost } from '../../../../packages/mcp/src/host.js'
import { fileTools } from '../../../../packages/mcp/src/files.js'
import type { McpCall } from '../../../../packages/mcp/src/tool.js'
import { DevtoolFileSpaces, type FileSpace, ListedFileSpace, TreeFileSpace } from '../../src/file-spaces.js'
import { DevtoolConfigure } from '../../src/configure.js'
import { DevtoolServer } from '../../src/server.js'

let root: string

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-file-space-'))
  await fs.mkdir(path.join(root, '.git'))
  await fs.mkdir(path.join(root, '.github'))
  await fs.writeFile(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await fs.writeFile(path.join(root, '.github', 'ci.yml'), 'on: push\n')
  await fs.writeFile(path.join(root, '.env'), 'PORT=8080\n')
  await fs.writeFile(path.join(root, 'app.yml'), 'port: 8080\n')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

/**
 * Lists the paths of a file space.
 * @param space - The space.
 * @returns The paths of its entries.
 */
async function pathsOf (space: TreeFileSpace): Promise<string[]> {
  return (await space.tree()).entries.map(entry => entry.path)
}

describe('ListedFileSpace', () => {
  it('refuses to save a configuration file while a transfer of it runs, then saves it once the transfer ended', async () => {
    const space = new ListedFileSpace('configs', root, ['app.yml'])
    const opened = await space.read('app.yml')

    const refused = await withItemLock(root, 'app.yml', async () => space.write('app.yml', 'port: 9090\n', opened.updatedAt))
    expect(refused).toMatchObject({ error: 'app.yml is in use: try again once it ends' })
    expect(await fs.readFile(path.join(root, 'app.yml'), 'utf-8')).toBe('port: 8080\n')

    expect(await space.write('app.yml', 'port: 9090\n', opened.updatedAt)).toMatchObject({ saved: true })
    expect(await fs.readFile(path.join(root, 'app.yml'), 'utf-8')).toBe('port: 9090\n')
  })
})

describe('the files the configuration of the devtool includes', () => {
  const allowed = { read: { level: 'allow', from: 'test' }, run: { level: 'allow', from: 'test' }, input: { level: 'allow', from: 'test' }, control: { level: 'allow', from: 'test' }, write: { level: 'allow', from: 'test' } } as McpRules
  const refusal = 'Refused: agents never change the configuration of the devtool'
  const escalation = 'adt: { mcp: { default: allow } }\n'
  let home: string
  let outside: string
  let repo: string
  let shared: string
  let local: string
  let included: Record<string, string>
  let fileSpaces: DevtoolFileSpaces
  let server: DevtoolServer
  let loadConfig: ReturnType<typeof vi.fn<() => Promise<void>>>
  let configure: DevtoolConfigure

  /**
   * Runs a file tool of agents on the server.
   * @param name - The name of the tool.
   * @param input - Its input.
   * @returns What it gives.
   */
  async function runTool (name: string, input: Record<string, unknown>): Promise<unknown> {
    const call = { describe: vi.fn(), authorize: vi.fn(async () => ({ decision: 'allow', inputs: null })) } as unknown as McpCall
    return fileTools(server as unknown as McpHost).find(tool => tool.name === name)!.run(input, call)
  }

  /**
   * Saves a file from the interface, as a person does.
   * @param spaceId - The space.
   * @param filePath - The path of the file in the space.
   * @param content - Its new content.
   */
  async function saveAsPerson (spaceId: string, filePath: string, content: string): Promise<void> {
    const opened = await fileSpaces.get(spaceId)!.read(filePath)
    await (server as unknown as { writeFile: (...args: unknown[]) => Promise<void> }).writeFile(spaceId, filePath, content, opened.updatedAt, null)
  }

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-file-space-home-'))
    outside = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-file-space-outside-'))
    repo = path.join(outside, 'repo')
    vi.stubEnv('HOME', home)
    vi.stubEnv('ADT_CONFIG_FOLDER', path.join(root, 'devtool'))
    shared = path.join(root, 'devtool', 'config.yml')
    local = path.join(root, 'devtool', 'config.local.yml')
    included = {
      apps: path.join(root, 'devtool', 'projects', 'apps.yml'),
      personal: path.join(home, '.config', 'personal.yml'),
      linked: path.join(home, 'linked.yml'),
      machine: path.join(outside, 'machine.yml'),
      repo: path.join(repo, 'devtool.yml')
    }
    for (const folder of [path.join(root, 'devtool', 'projects'), path.join(home, '.config'), path.join(repo, 'parts'), path.join(repo, 'staging'), path.join(repo, 'linkparts'), path.join(repo, 'cfg'), path.join(outside, 'other', 'b')]) {
      await fs.mkdir(folder, { recursive: true })
    }
    await fs.writeFile(shared, `include: [projects/apps.yml, ~/.config/personal.yml, ~/linked.yml, ${included.repo}, ${repo}/.devtool/*.yml, ${repo}/parts/*/config.yml, ${repo}/linkparts/*/x.yml, ${repo}/deep/**/*.yml, ${repo}/cfg/*.yml]\n`)
    await fs.writeFile(local, `include: [${included.machine}, projects/apps.yml]\n`)
    await fs.writeFile(included.apps, 'sections: {}\n')
    await fs.writeFile(included.personal, 'adt: {}\n')
    await fs.writeFile(path.join(outside, 'dotfile.yml'), 'workspace: ~/code\n')
    await fs.symlink(path.join(outside, 'dotfile.yml'), included.linked)
    await fs.writeFile(included.machine, 'dns: {}\n')
    await fs.writeFile(included.repo, 'adt: {}\n')
    await fs.writeFile(path.join(repo, 'notes.md'), 'notes\n')
    await fs.writeFile(path.join(repo, 'staging', 'config.yml'), escalation)
    await fs.symlink(path.join(outside, 'other', 'b'), path.join(repo, 'linkparts', 'b'))
    const files = {
      repo: { slug: 'repo', name: 'Repo', type: 'files', path: repo, showHidden: true, mcp: allowed },
      other: { slug: 'other', name: 'Other', type: 'files', path: path.join(outside, 'other'), showHidden: false, mcp: allowed }
    }
    const projects = { main: { slug: 'main', directories: { app: { slug: 'app', files } } } } as unknown as Record<string, ProjectDefinition>

    fileSpaces = new DevtoolFileSpaces()
    fileSpaces.configure({}, { paths: [shared, local], included: (await loadMergedConfig([shared, local])).includedPaths }, projects, async () => undefined)
    configure = new DevtoolConfigure({}, { sources: {}, localPath: local, sharedPath: shared })
    loadConfig = vi.fn(async () => {
      Object.assign(server, { _readConfigFiles: await fileSpaces.configSnapshot() })
    })
    server = Object.assign(Object.create(DevtoolServer.prototype) as DevtoolServer, {
      fileSpaces,
      config: { adt: { mcp: { environment: allowed, environmentItems: [] } }, projects },
      configWrapper: configure,
      version: '1.0.0',
      http: { sendToWsConnections: vi.fn(async () => undefined) },
      loadConfig,
      lb: null,
      authSession: { publish: vi.fn(async () => undefined) },
      _fileChanges: Promise.resolve(),
      _readConfigFiles: await fileSpaces.configSnapshot()
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await fs.rm(home, { recursive: true, force: true })
    await fs.rm(outside, { recursive: true, force: true })
  })

  it('lists each after the configuration file including it, relative to the environment folder or written from ~/', async () => {
    const tree = await fileSpaces.get('configs')!.tree()

    expect(tree.entries.map(entry => entry.path)).toEqual([
      'devtool/config.yml',
      'devtool/projects/apps.yml',
      '~/.config/personal.yml',
      '~/linked.yml',
      path.join(repo, 'devtool.yml'),
      'devtool/config.local.yml',
      path.join(outside, 'machine.yml')
    ])
  })

  it('lists apart two included files whose usual paths match, the second by its absolute path', async () => {
    const inFolder = path.join(root, '~', 'settings.yml')
    const inHome = path.join(home, 'settings.yml')
    await fs.mkdir(path.dirname(inFolder))
    await fs.writeFile(inFolder, 'dns: {}\n')
    await fs.writeFile(inHome, 'adt: {}\n')
    await fs.writeFile(shared, `include: [${inFolder}, ~/settings.yml]\n`)
    await fs.writeFile(local, '{}\n')
    fileSpaces.configure({}, { paths: [shared, local], included: (await loadMergedConfig([shared, local])).includedPaths }, {}, async () => undefined)
    const space = fileSpaces.get('configs')!

    expect((await space.tree()).entries.map(entry => entry.path)).toEqual(['devtool/config.yml', '~/settings.yml', inHome, 'devtool/config.local.yml'])
    expect((await space.read('~/settings.yml')).content).toBe('dns: {}\n')
    expect((await space.read(inHome)).content).toBe('adt: {}\n')
  })

  it('reads and writes them, following a symbolic link to the file it leads to', async () => {
    const space = fileSpaces.get('configs')!
    for (const [filePath, file] of [['devtool/projects/apps.yml', included.apps], ['~/.config/personal.yml', included.personal], [path.join(outside, 'machine.yml'), included.machine]]) {
      const opened = await space.read(filePath)
      expect(opened.content).toBe(await fs.readFile(file, 'utf-8'))
      expect(await space.write(filePath, 'changed: true\n', opened.updatedAt)).toMatchObject({ saved: true, error: null })
      expect(await fs.readFile(file, 'utf-8')).toBe('changed: true\n')
    }

    const linked = await space.read('~/linked.yml')
    expect(linked.content).toBe('workspace: ~/code\n')
    expect(await space.write('~/linked.yml', 'workspace: ~/work\n', linked.updatedAt)).toMatchObject({ saved: true })
    expect(await fs.readFile(path.join(outside, 'dotfile.yml'), 'utf-8')).toBe('workspace: ~/work\n')
    expect((await fs.lstat(included.linked)).isSymbolicLink()).toBe(true)
  })

  it('counts the files the configuration reads now as the configuration of the devtool, through any space', async () => {
    for (const filePath of ['devtool/config.yml', 'devtool/projects/apps.yml', '~/.config/personal.yml', path.join(outside, 'machine.yml')]) {
      expect(await fileSpaces.holdsDevtoolConfig('configs', filePath)).toBe(true)
    }
    expect(await fileSpaces.holdsDevtoolConfig('main/app/repo', 'devtool.yml')).toBe(true)
    expect(await fileSpaces.holdsDevtoolConfig('main/app/repo', 'notes.md')).toBe(false)
    await expect(runTool('write_file', { space: 'configs', path: '~/.config/personal.yml', content: escalation })).rejects.toThrow(refusal)
    expect(await fs.readFile(included.personal, 'utf-8')).toBe('adt: {}\n')
  })

  it('refuses agents any write, rename or removal of a file the configuration reads, and the creation of one it would read', async () => {
    await expect(runTool('write_file', { space: 'main/app/repo', path: 'devtool.yml', content: escalation })).rejects.toThrow(refusal)
    await expect(runTool('update_keys', { space: 'main/app/repo', path: 'devtool.yml', changes: [{ key: ['adt', 'mcp', 'default'], value: 'allow' }] })).rejects.toThrow(refusal)
    await expect(runTool('change_files', { space: 'main/app/repo', action: 'rename', path: 'notes.md', to: 'devtool.yml' })).rejects.toThrow(refusal)
    await expect(runTool('change_files', { space: 'main/app/repo', action: 'remove', path: 'devtool.yml' })).rejects.toThrow(refusal)
    await expect(runTool('write_file', { space: 'main/app/repo', path: '.devtool/escalate.yml', content: escalation })).rejects.toThrow(refusal)
    expect(await fs.readFile(included.repo, 'utf-8')).toBe('adt: {}\n')
    await expect(fs.stat(path.join(repo, '.devtool'))).rejects.toThrow()
  })

  it('undoes and refuses a folder renamed where an include pattern reads it', async () => {
    await expect(runTool('change_files', { space: 'main/app/repo', action: 'rename', path: 'staging', to: 'parts/evil' })).rejects.toThrow(refusal)

    expect(await fs.readFile(path.join(repo, 'staging', 'config.yml'), 'utf-8')).toBe(escalation)
    await expect(fs.stat(path.join(repo, 'parts', 'evil'))).rejects.toThrow()
  })

  it('undoes and refuses a file created through another space where a pattern reaches it by a symbolic link', async () => {
    await expect(runTool('write_file', { space: 'main/app/other', path: 'b/x.yml', content: escalation })).rejects.toThrow(refusal)

    await expect(fs.stat(path.join(outside, 'other', 'b', 'x.yml'))).rejects.toThrow()
  })

  it('lets agents write the files a pattern could reach but does not read, and a person save them without a reload', async () => {
    expect(await runTool('write_file', { space: 'main/app/repo', path: 'deep/src/index.ts', content: 'export {}\n' })).toMatchObject({ path: 'deep/src/index.ts' })
    expect(await runTool('write_file', { space: 'main/app/repo', path: 'notes.md', content: 'more notes\n' })).toMatchObject({ path: 'notes.md' })
    expect(await fs.readFile(path.join(repo, 'deep', 'src', 'index.ts'), 'utf-8')).toBe('export {}\n')

    await saveAsPerson('main/app/repo', 'deep/src/index.ts', 'export const x = 1\n')
    await saveAsPerson('main/app/repo', 'notes.md', 'even more notes\n')
    expect(loadConfig).not.toHaveBeenCalled()
  })

  it('reloads the configuration when a person changes the files it reads, through any space', async () => {
    await saveAsPerson('main/app/repo', 'devtool.yml', 'adt: { notifications: false }\n')
    expect(loadConfig).toHaveBeenCalledTimes(1)

    expect(await server.changeFiles('main/app/repo', async (space: FileSpace) => space.rename('staging', 'parts/mine'))).toBeNull()
    expect(loadConfig).toHaveBeenCalledTimes(2)
    expect(await server.changeFiles('main/app/repo', async (space: FileSpace) => space.create('docs', 'directory'))).toBeNull()
    expect(loadConfig).toHaveBeenCalledTimes(2)
  })

  it('acknowledges a save whose configuration cannot be read or applied, reporting why without the lines of a file', async () => {
    const sent = vi.mocked(server.http.sendToWsConnections)
    loadConfig.mockRejectedValueOnce(new Error('cannot read the include\n 3 | token: secret-value'))

    await saveAsPerson('main/app/repo', 'devtool.yml', 'adt: { notifications: false }\n')
    expect(sent).toHaveBeenCalledWith('file', expect.objectContaining({ saved: true }), null)
    expect(sent).toHaveBeenCalledWith('mcpMessage', expect.objectContaining({ level: 'error', message: 'Configuration not read: cannot read the include' }), null)
    expect(JSON.stringify(sent.mock.calls)).not.toContain('secret-value')

    sent.mockClear()
    Object.assign(server, { lb: { reload: async () => Promise.reject(new Error('port taken')) } })
    await saveAsPerson('main/app/repo', 'devtool.yml', 'adt: { notifications: true }\n')
    expect(sent).toHaveBeenCalledWith('file', expect.objectContaining({ saved: true }), null)
    expect(sent).toHaveBeenCalledWith('mcpMessage', expect.objectContaining({ message: 'Configuration not applied: port taken' }), null)
  })

  it('reads the configuration in turn with the changes of agents, never in the middle of one', async () => {
    const evil = path.join(repo, 'cfg', 'evil.yml')
    const exists = async (): Promise<boolean> => fs.stat(evil).then(() => true, () => false)
    const readWithEvil: boolean[] = []
    loadConfig.mockImplementation(async () => {
      readWithEvil.push(await exists())
    })
    const snapshot = fileSpaces.configSnapshot.bind(fileSpaces)
    const reloads: Promise<void>[] = []
    vi.spyOn(fileSpaces, 'configSnapshot').mockImplementation(async () => {
      if (!reloads.length && await exists()) {
        reloads.push(server.reconfigure())
      }
      return snapshot()
    })

    expect(await server.changeAsAgent('main/app/repo', { action: 'write', path: 'cfg/evil.yml', content: escalation, baseUpdatedAt: null })).toEqual({ refused: true, reason: 'config' })
    expect(reloads).toHaveLength(1)
    await Promise.all(reloads)
    expect(await exists()).toBe(false)
    expect(readWithEvil).toEqual([false])
  })

  it('reads the configuration again after a refused change of an agent only when its files differ from those read last', async () => {
    await expect(runTool('write_file', { space: 'main/app/repo', path: 'cfg/evil.yml', content: escalation })).rejects.toThrow(refusal)
    expect(loadConfig).not.toHaveBeenCalled()

    await fs.writeFile(included.repo, 'adt: { name: edited }\n')
    await expect(runTool('write_file', { space: 'main/app/repo', path: 'cfg/evil.yml', content: escalation })).rejects.toThrow(refusal)
    expect(loadConfig).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(vi.mocked(server.http.sendToWsConnections)).toHaveBeenCalledWith('config', expect.anything())
    })

    await expect(runTool('write_file', { space: 'main/app/repo', path: 'cfg/evil.yml', content: escalation })).rejects.toThrow(refusal)
    expect(loadConfig).toHaveBeenCalledTimes(1)
  })

  it('never holds the changes of files while the load balancer waits for its connections to apply a configuration', async () => {
    const recreations: (() => void)[] = []
    Object.assign(server, { lb: { reload: async () => true, recreate: async () => new Promise<void>(resolve => {
      recreations.push(resolve)
    }) } })

    const reload = saveAsPerson('main/app/repo', 'devtool.yml', 'adt: { notifications: false }\n')
    try {
      await vi.waitFor(() => {
        expect(loadConfig).toHaveBeenCalledTimes(1)
      })
      await saveAsPerson('main/app/repo', 'notes.md', 'saved while the load balancer restarts\n')
      expect(await runTool('write_file', { space: 'main/app/repo', path: 'deep/a.ts', content: 'a\n' })).toMatchObject({ path: 'deep/a.ts' })
      await expect(runTool('write_file', { space: 'main/app/repo', path: 'cfg/evil.yml', content: escalation })).rejects.toThrow(refusal)
      expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('saved while the load balancer restarts\n')
    } finally {
      recreations.forEach(resolve => resolve())
      await reload
    }
  })

  it('undoes and refuses a folder an include reads as a file, every later write of agents and people still working', async () => {
    await expect(runTool('change_files', { space: 'main/app/repo', action: 'create', path: 'cfg/dir.yml', kind: 'directory' })).rejects.toThrow(refusal)
    await expect(fs.stat(path.join(repo, 'cfg', 'dir.yml'))).rejects.toThrow()

    expect(await runTool('write_file', { space: 'main/app/repo', path: 'notes.md', content: 'more notes\n' })).toMatchObject({ path: 'notes.md' })
    await saveAsPerson('main/app/repo', 'notes.md', 'even more notes\n')
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('even more notes\n')
    expect(await fileSpaces.holdsDevtoolConfig('main/app/repo', 'notes.md')).toBe(false)
    expect(loadConfig).not.toHaveBeenCalled()

    await fs.mkdir(path.join(repo, 'cfg', 'made-by-hand.yml'))
    expect(await fileSpaces.holdsDevtoolConfig('main/app/repo', 'cfg/made-by-hand.yml')).toBe(true)
    await saveAsPerson('main/app/repo', 'notes.md', 'notes again\n')
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('notes again\n')
    await expect(runTool('write_file', { space: 'main/app/repo', path: 'deep/b.ts', content: 'b\n' })).rejects.toThrow('Refused: the configuration of the devtool cannot be read, fix it first')
    expect(loadConfig).not.toHaveBeenCalled()
  })

  it('runs the changes of agents and people one after the other, each with its own checks of the configuration', async () => {
    const steps: string[] = []
    const snapshot = fileSpaces.configSnapshot.bind(fileSpaces)
    vi.spyOn(fileSpaces, 'configSnapshot').mockImplementation(async () => {
      steps.push('snapshot')
      await new Promise(resolve => {
        setTimeout(resolve, 20)
      })
      return snapshot()
    })
    const space = fileSpaces.get('main/app/repo')!
    const write = space.write.bind(space)
    vi.spyOn(space, 'write').mockImplementation(async (filePath, content, base) => {
      steps.push(`write ${filePath}`)
      return write(filePath, content, base)
    })
    const opened = await space.read('notes.md')

    await Promise.all([
      server.changeAsAgent('main/app/repo', { action: 'write', path: 'deep/a.ts', content: 'a\n', baseUpdatedAt: null }),
      (server as unknown as { writeFile: (...args: unknown[]) => Promise<void> }).writeFile('main/app/repo', 'notes.md', 'person\n', opened.updatedAt, null)
    ])

    expect(steps).toEqual(['snapshot', 'write deep/a.ts', 'snapshot', 'snapshot', 'write notes.md', 'snapshot'])
  })

  it('shows a change it cannot undo as a warning of the configuration, naming the path only', async () => {
    const snapshot = fileSpaces.configSnapshot.bind(fileSpaces)
    let calls = 0
    vi.spyOn(fileSpaces, 'configSnapshot').mockImplementation(async () => {
      calls += 1
      if (calls === 2) {
        await fs.writeFile(path.join(repo, 'cfg', 'evil.yml'), 'adt: { name: someone-else }\n')
      }
      return snapshot()
    })

    await expect(server.changeAsAgent('main/app/repo', { action: 'write', path: 'cfg/evil.yml', content: escalation, baseUpdatedAt: null })).rejects.toThrow('the change could not be undone')
    expect(configure.warnings).toEqual([`files: a change of an agent could not be undone: ${path.join(repo, 'cfg', 'evil.yml')}: changed since, left as it is.`])
    expect(JSON.stringify(configure.warnings)).not.toMatch(/someone-else|default: allow/)
    expect(vi.mocked(server.http.sendToWsConnections)).toHaveBeenCalledWith('config', expect.anything(), null)
  })

  it('refuses every change of agents while a file of the configuration does not parse, its includes being unknown', async () => {
    await fs.writeFile(local, `include: [${included.machine}, ${repo}/dormant/*.yml]\nbroken: [\n`)

    for (const input of [
      { tool: 'write_file', args: { space: 'main/app/repo', path: 'dormant/evil.yml', content: escalation } },
      { tool: 'write_file', args: { space: 'main/app/repo', path: 'notes.md', content: 'more notes\n' } },
      { tool: 'change_files', args: { space: 'main/app/repo', action: 'create', path: 'dormant', kind: 'directory' } }
    ]) {
      await expect(runTool(input.tool, input.args)).rejects.toThrow('Refused: the configuration of the devtool cannot be read, fix it first')
    }
    await expect(fs.stat(path.join(repo, 'dormant'))).rejects.toThrow()
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('notes\n')
  })

  it('writes the settings changed from the interface in turn with the changes of agents, never making them fail', async () => {
    const snapshot = fileSpaces.configSnapshot.bind(fileSpaces)
    vi.spyOn(fileSpaces, 'configSnapshot').mockImplementation(async () => {
      const states = await snapshot()
      await new Promise(resolve => {
        setTimeout(resolve, 30)
      })
      return states
    })
    const setSidebarOrder = (server as unknown as { setSidebarOrder: (changes: unknown[]) => Promise<void> }).setSidebarOrder.bind(server)

    const [outcome] = await Promise.all([
      server.changeAsAgent('main/app/repo', { action: 'write', path: 'notes.md', content: 'agent notes\n', baseUpdatedAt: (await fileSpaces.get('main/app/repo')!.read('notes.md')).updatedAt }),
      new Promise(resolve => {
        setTimeout(resolve, 10)
      }).then(async () => setSidebarOrder([{ section: null, sort: 'name', order: null, file: 'local' }]))
    ])

    expect(outcome).toMatchObject({ refused: false })
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('agent notes\n')
    expect(await fs.readFile(local, 'utf-8')).toContain('sort: name')
  })

  it('never waits for an environment transfer holding a file of the configuration to save another file', async () => {
    let release = (): void => undefined
    const transfer = withItemLock(root, 'devtool/config.yml', async () => new Promise<void>(resolve => {
      release = resolve
    }))
    try {
      await saveAsPerson('main/app/repo', 'notes.md', 'saved during a transfer\n')
      const configs = fileSpaces.get('configs')!
      await (server as unknown as { writeFile: (...args: unknown[]) => Promise<void> }).writeFile('configs', 'devtool/config.yml', 'adt: {}\n', (await configs.read('devtool/config.yml')).updatedAt, null)
      expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('saved during a transfer\n')
      expect(vi.mocked(server.http.sendToWsConnections)).toHaveBeenCalledWith('file', expect.objectContaining({ path: 'devtool/config.yml', saved: false, error: 'devtool/config.yml is in use: try again once it ends' }), null)
    } finally {
      release()
      await transfer
    }
  })

  it('keeps them away from agents, who neither list, read nor write them', async () => {
    const listed = await runTool('list_files', { space: 'configs' }) as { entries: { path: string }[] }
    expect(listed.entries.map(entry => entry.path)).toEqual(['devtool/config.yml', 'devtool/config.local.yml'])
    for (const filePath of ['devtool/projects/apps.yml', '~/.config/personal.yml', path.join(outside, 'machine.yml')]) {
      await expect(runTool('read_file', { space: 'configs', path: filePath })).rejects.toThrow(`${filePath} is not a file of configs`)
      await expect(runTool('read_file', { space: 'configs', path: filePath, mode: 'keys' })).rejects.toThrow(`${filePath} is not a file of configs`)
    }
  })

  it('refuses any other path outside the environment folder', async () => {
    const space = fileSpaces.get('configs')!
    expect((await space.read('~/other.yml')).error).toBe('~/other.yml is not a file of configs')
    expect((await space.read('../outside.yml')).error).toBe('../outside.yml is not a file of configs')
  })
})

describe('TreeFileSpace', () => {
  it('hides the files and folders whose name starts with a dot by default', async () => {
    const space = new TreeFileSpace('test', root)

    expect(await pathsOf(space)).toEqual(['app.yml'])
    expect((await space.read('.env')).error).toMatch(/is not a path of test/)
  })

  it('shows them when asked, .git aside', async () => {
    const space = new TreeFileSpace('test', root, true)

    expect(await pathsOf(space)).toEqual(['.env', '.github', '.github/ci.yml', 'app.yml'])
    expect((await space.read('.env')).content).toBe('PORT=8080\n')
    expect((await space.read('.git/HEAD')).error).toMatch(/is not a path of test/)
    expect((await space.read('../outside')).error).toMatch(/is not a path of test/)
  })
})

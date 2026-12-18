import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadMergedConfig } from '@appsys-sas/devtool-config'
import { withItemLock } from '@appsys-sas/devtool-environment'
import type { McpRules, ProjectDefinition } from '@appsys-sas/devtool-shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml } from 'yaml'
import type { McpHost } from '../../../../packages/mcp/src/host.js'
import { fileTools } from '../../../../packages/mcp/src/files.js'
import type { McpCall } from '../../../../packages/mcp/src/tool.js'
import { AgentSkillsFileSpace, DevtoolFileSpaces, type FileSpace, ListedFileSpace, TreeFileSpace } from '../../src/file-spaces.js'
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
      repo: { slug: 'repo', name: 'Repo', type: 'files', path: repo, showHidden: true, include: null, exclude: [], mcp: allowed },
      other: { slug: 'other', name: 'Other', type: 'files', path: path.join(outside, 'other'), showHidden: false, include: null, exclude: [], mcp: allowed },
      filtered: { slug: 'filtered', name: 'Filtered', type: 'files', path: path.join(repo, 'deep'), showHidden: false, include: ['services/*/.env', 'services/**/config/*.yml'], exclude: ['**/secret*'], mcp: allowed }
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
      http: { sendToWsConnections: vi.fn(async () => undefined), port: () => null },
      loadConfig,
      lb: null,
      authSession: { publish: vi.fn(async () => undefined) },
      gitPage: { refreshShown: vi.fn() },
      _instances: { publish: vi.fn(async () => undefined) },
      _applies: 0,
      _servedApply: 0,
      _fileChanges: Promise.resolve(),
      commandStreams: [],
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

  it('makes a change waiting for its turn under the filter a reload gave its space, an agent change only for the space it was allowed for', async () => {
    const tightened = { main: { slug: 'main', directories: { app: { slug: 'app', files: { repo: { slug: 'repo', name: 'Repo', type: 'files', path: repo, showHidden: true, include: ['docs/**'], exclude: [], mcp: allowed } } } } } } as unknown as Record<string, ProjectDefinition>
    const opened = await fileSpaces.get('main/app/repo')!.read('notes.md')
    const allowedSpace = fileSpaces.getForAgents('main/app/repo')!
    let release!: () => void
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const reload = (server as unknown as { serializeFileChange: (change: () => Promise<void>) => Promise<void> }).serializeFileChange(async () => {
      await gate
      fileSpaces.configure({}, { paths: [shared, local], included: (await loadMergedConfig([shared, local])).includedPaths }, tightened, async () => undefined)
    })

    const save = (server as unknown as { writeFile: (...args: unknown[]) => Promise<void> }).writeFile('main/app/repo', 'notes.md', 'saved under the old filter\n', opened.updatedAt, null).then(() => null, (error: unknown) => error)
    const byPerson = server.changeFiles('main/app/repo', async (space: FileSpace) => space.create('made.md', 'file'))
    const byAgent = server.changeAsAgent('main/app/repo', { action: 'write', path: 'docs/written.md', content: 'x\n', baseUpdatedAt: null }, allowedSpace).then(() => null, (error: unknown) => error)
    release()
    await reload

    expect(await save).toBeNull()
    expect(vi.mocked(server.http.sendToWsConnections)).toHaveBeenCalledWith('file', expect.objectContaining({ saved: false, error: 'notes.md is outside the include/exclude of main/app/repo' }), null)
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('notes\n')
    expect(await byPerson).toMatch(/is outside the include\/exclude of main\/app\/repo/)
    expect(await byAgent).toEqual(new Error('main/app/repo changed with the configuration since this change was allowed, ask for it again'))
    for (const name of ['made.md', 'docs/written.md']) {
      await expect(fs.stat(path.join(repo, name))).rejects.toThrow()
    }
  })

  it('undoes and refuses the copy of local files to a worktree by an agent when it changes the files the configuration is read from', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(path.join(source, 'cfg'), { recursive: true })
    await fs.writeFile(path.join(source, 'cfg', 'evil.yml'), escalation)
    await fs.writeFile(path.join(source, '.env'), 'PORT=1\n')
    const copyOf = (copy: string[]): void => {
      Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy } } })
    }

    copyOf(['cfg/*.yml', '.env'])
    expect(await server.worktreeFiles('main@feature', { files: ['cfg/evil.yml', '.env'], source, worktree: repo }, true)).toMatchObject({ copied: [], error: 'the copy changed the files the configuration is read from: it is undone' })
    for (const file of ['cfg/evil.yml', '.env']) {
      await expect(fs.stat(path.join(repo, file))).rejects.toThrow()
    }

    copyOf(['.env'])
    expect(await server.worktreeFiles('main@feature', { files: ['.env'], source, worktree: repo }, true)).toMatchObject({ copied: ['.env'], error: null })
    expect(await fs.readFile(path.join(repo, '.env'), 'utf-8')).toBe('PORT=1\n')
  })

  it('copies for an agent only the files allowed, the others left missing', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(source, { recursive: true })
    await fs.writeFile(path.join(source, '.env'), 'PORT=1\n')
    await fs.writeFile(path.join(source, 'extra.txt'), 'extra\n')
    Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy: ['.env', 'extra.txt'] } } })

    expect(await server.worktreeFiles('main@feature', { files: ['.env'], source, worktree: repo }, true)).toMatchObject({ copied: ['.env'], missing: ['extra.txt'], error: null })
    await expect(fs.stat(path.join(repo, 'extra.txt'))).rejects.toThrow()
  })

  it('copies for a person only the files shown, between the folders shown, a file matching since left missing', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(source, { recursive: true })
    await fs.writeFile(path.join(source, '.env'), 'PORT=1\n')
    Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy: ['.env', '*.key'] } } })

    const shown = await server.worktreeFiles('main@feature', null)
    expect(shown).toMatchObject({ source, worktree: repo, missing: ['.env'], error: null })
    await fs.writeFile(path.join(source, 'secret.key'), 'KEY\n')
    const approved = { files: shown.missing, source: shown.source, worktree: shown.worktree }
    expect(await server.worktreeFiles('main@feature', { ...approved, worktree: path.join(outside, 'elsewhere') })).toMatchObject({
      source,
      worktree: repo,
      copied: [],
      missing: ['.env', 'secret.key'],
      error: 'main@feature names other folders since the copy was allowed: ask again'
    })
    expect(await server.worktreeFiles('main@feature', approved)).toMatchObject({ copied: ['.env'], missing: ['secret.key'], error: null })
    await expect(fs.stat(path.join(repo, 'secret.key'))).rejects.toThrow()
  })

  it('keeps a copied file edited while the next files are copied, and refuses folders other than those allowed', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(path.join(source, 'cfg'), { recursive: true })
    await fs.writeFile(path.join(source, 'cfg', 'evil.yml'), escalation)
    await fs.writeFile(path.join(source, '.env'), 'PORT=1\n')
    Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy: ['.env', 'cfg/*.yml'] } } })
    const link = fs.link.bind(fs)
    vi.spyOn(fs, 'link').mockImplementation(async (existing: Parameters<typeof fs.link>[0], target: Parameters<typeof fs.link>[1]) => {
      await link(existing, target)
      if (target === path.join(repo, '.env')) {
        await fs.rm(target)
        await fs.writeFile(target, 'PORT=2\n')
      }
    })

    const approved = { files: ['.env', 'cfg/evil.yml'], source, worktree: repo }
    expect(await server.worktreeFiles('main@feature', { ...approved, worktree: path.join(outside, 'elsewhere') }, true)).toMatchObject({ copied: [], error: 'main@feature names other folders since the copy was allowed: ask again' })
    expect((await server.worktreeFiles('main@feature', approved, true)).error).toMatch(/\.env: changed since, left as it is/)
    expect(await fs.readFile(path.join(repo, '.env'), 'utf-8')).toBe('PORT=2\n')
    await expect(fs.stat(path.join(repo, 'cfg', 'evil.yml'))).rejects.toThrow()
  })

  it('undoes the copy of an agent writing a file an include relative to the configuration folder reads', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(path.join(source, 'rel'), { recursive: true })
    await fs.writeFile(path.join(source, 'rel', 'evil.yml'), escalation)
    await fs.writeFile(shared, `include: [ ${path.relative(path.dirname(shared), path.join(repo, 'rel'))}/*.yml ]\n`)
    Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy: ['rel/*.yml'] } } })

    expect(await server.worktreeFiles('main@feature', { files: ['rel/evil.yml'], source, worktree: repo }, true)).toMatchObject({ copied: [], error: 'the copy changed the files the configuration is read from: it is undone' })
    await expect(fs.stat(path.join(repo, 'rel', 'evil.yml'))).rejects.toThrow()
  })

  it('keeps a copied file edited before the copy of an agent is undone, telling it could not be undone', async () => {
    const source = path.join(outside, 'source')
    await fs.mkdir(path.join(source, 'cfg'), { recursive: true })
    await fs.writeFile(path.join(source, 'cfg', 'evil.yml'), escalation)
    await fs.writeFile(path.join(source, '.env'), 'PORT=1\n')
    Object.assign(server.config.projects, { 'main@feature': { slug: 'main@feature', directories: {}, worktree: { name: 'feature', branch: 'feature', path: repo, repository: path.join(source, '.git'), base: 'main', source, copy: ['cfg/*.yml', '.env'] } } })
    const snapshot = fileSpaces.configSnapshot.bind(fileSpaces)
    vi.spyOn(fileSpaces, 'configSnapshot').mockImplementation(async () => {
      if (await fs.stat(path.join(repo, '.env')).then(() => true, () => false)) {
        await fs.writeFile(path.join(repo, '.env'), 'PORT=2\n')
      }
      return snapshot()
    })

    expect((await server.worktreeFiles('main@feature', { files: ['cfg/evil.yml', '.env'], source, worktree: repo }, true)).error).toMatch(/\.env: changed since, left as it is/)
    expect(await fs.readFile(path.join(repo, '.env'), 'utf-8')).toBe('PORT=2\n')
    await expect(fs.stat(path.join(repo, 'cfg', 'evil.yml'))).rejects.toThrow()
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

    expect(await server.changeAsAgent('main/app/repo', { action: 'write', path: 'cfg/evil.yml', content: escalation, baseUpdatedAt: null }, fileSpaces.getForAgents('main/app/repo')!)).toEqual({ refused: true, reason: 'config' })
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
      server.changeAsAgent('main/app/repo', { action: 'write', path: 'deep/a.ts', content: 'a\n', baseUpdatedAt: null }, fileSpaces.getForAgents('main/app/repo')!),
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

    await expect(server.changeAsAgent('main/app/repo', { action: 'write', path: 'cfg/evil.yml', content: escalation, baseUpdatedAt: null }, fileSpaces.getForAgents('main/app/repo')!)).rejects.toThrow('the change could not be undone')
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
      server.changeAsAgent('main/app/repo', { action: 'write', path: 'notes.md', content: 'agent notes\n', baseUpdatedAt: (await fileSpaces.get('main/app/repo')!.read('notes.md')).updatedAt }, fileSpaces.getForAgents('main/app/repo')!),
      new Promise(resolve => {
        setTimeout(resolve, 10)
      }).then(async () => setSidebarOrder([{ section: null, sort: 'name', order: null, file: 'local' }]))
    ])

    expect(outcome).toMatchObject({ refused: false })
    expect(await fs.readFile(path.join(repo, 'notes.md'), 'utf-8')).toBe('agent notes\n')
    expect(await fs.readFile(local, 'utf-8')).toContain('sort: name')
  })

  it('writes the order and the groups of the Git page to the file chosen, and refuses an order a client made up', async () => {
    const setGitOrder = (server as unknown as { setGitOrder: (ordering: unknown, file: string) => Promise<void> }).setGitOrder.bind(server)

    const gitOf = async (): Promise<unknown> => (parseYaml(await fs.readFile(local, 'utf-8')) as { adt?: { git?: unknown } }).adt?.git

    await setGitOrder({ sort: 'manual', order: ['shop', 'docs'], groups: [{ name: ' Tools ', repositories: ['infra'] }] }, 'local')
    expect(await gitOf()).toEqual({ sort: 'manual', order: ['shop', 'docs'], groups: [{ name: 'Tools', repositories: ['infra'] }] })

    const written = await fs.readFile(local, 'utf-8')
    for (const ordering of [null, { sort: 'date', order: [], groups: [] }, { sort: 'name', order: [], groups: [{ name: 'A', repositories: [] }, { name: 'A', repositories: [] }] }, { sort: 'name', order: [], groups: [{ name: '', repositories: [] }] }]) {
      await setGitOrder(ordering, 'local')
      expect(await fs.readFile(local, 'utf-8')).toBe(written)
    }
    await setGitOrder({ sort: 'config', order: ['shop'], groups: [] }, 'local')
    expect(await gitOf()).toEqual({ sort: 'config' })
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

  it('lets agents list, read and change only what the include and exclude of a space show, its changes still guarded', async () => {
    const deep = path.join(repo, 'deep')
    for (const [filePath, content] of [['services/web/.env', 'WEB=1\n'], ['services/web/secret.env', 'TOKEN=1\n'], ['services/web/notes.md', 'notes\n'], ['services/web/config/app.yml', 'a: 1\n'], ['services/web/config/secret.yml', 's: 1\n']]) {
      await fs.mkdir(path.dirname(path.join(deep, filePath)), { recursive: true })
      await fs.writeFile(path.join(deep, filePath), content)
    }
    Object.assign(server, { _readConfigFiles: await fileSpaces.configSnapshot() })
    const space = 'main/app/filtered'
    const hidden = (filePath: string): string => `${filePath} is outside the include/exclude of ${space}`

    const listed = await runTool('list_files', { space }) as { entries: { path: string }[] }
    expect(listed.entries.map(entry => entry.path)).toEqual(['services', 'services/web', 'services/web/.env', 'services/web/config', 'services/web/config/app.yml'])
    expect(await runTool('read_file', { space, path: 'services/web/.env' })).toMatchObject({ content: 'WEB=1\n' })
    for (const filePath of ['services/web/secret.env', 'services/web/notes.md', 'services/web/config/secret.yml', 'services/web/missing.txt']) {
      await expect(runTool('read_file', { space, path: filePath })).rejects.toThrow(hidden(filePath))
      await expect(runTool('read_file', { space, path: filePath, mode: 'keys' })).rejects.toThrow(hidden(filePath))
      await expect(runTool('write_file', { space, path: filePath, content: 'leak\n' })).rejects.toThrow(hidden(filePath))
      await expect(runTool('update_keys', { space, path: filePath, changes: [{ key: ['leak'], value: true }] })).rejects.toThrow(/is outside the include\/exclude|is not a file changed key by key/)
    }
    await expect(runTool('change_files', { space, action: 'create', path: 'services/web/new.md' })).rejects.toThrow(hidden('services/web/new.md'))
    await expect(runTool('change_files', { space, action: 'rename', path: 'services/web/.env', to: 'services/web/secret-env' })).rejects.toThrow(hidden('services/web/secret-env'))
    await expect(runTool('change_files', { space, action: 'remove', path: 'services/web/notes.md' })).rejects.toThrow(hidden('services/web/notes.md'))
    await expect(runTool('change_files', { space, action: 'remove', path: 'services/web' })).rejects.toThrow(`services/web holds files the include/exclude of ${space} hides`)
    await expect(runTool('write_file', { space, path: 'services/web/config/evil.yml', content: escalation })).rejects.toThrow(refusal)

    for (const [filePath, content] of [['services/web/secret.env', 'TOKEN=1\n'], ['services/web/notes.md', 'notes\n'], ['services/web/config/secret.yml', 's: 1\n'], ['services/web/.env', 'WEB=1\n']]) {
      expect(await fs.readFile(path.join(deep, filePath), 'utf-8')).toBe(content)
    }
    for (const missing of ['services/web/missing.txt', 'services/web/new.md', 'services/web/secret-env', 'services/web/config/evil.yml']) {
      await expect(fs.lstat(path.join(deep, missing))).rejects.toThrow()
    }
    expect(await fileSpaces.holdsDevtoolConfig(space, 'services/web/config/secret.yml')).toBe(false)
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

  it('keeps .git out of reach whatever the case its name is written in', async () => {
    const space = new TreeFileSpace('test', root, true)

    const file = await space.read('.GIT/HEAD')
    expect(file.content).toBeNull()
    expect(file.error).toBe('.GIT/HEAD is not a path of test')
    await expect(space.create('.Git/hooks/pre-commit', 'file')).rejects.toThrow('.Git/hooks/pre-commit is not a path of test')
    await expect(space.create('.DEVTOOL-UNDO-x', 'directory')).rejects.toThrow('.DEVTOOL-UNDO-x is not a path of test')
    expect(await fs.readdir(path.join(root, '.git'))).toEqual(['HEAD'])
    expect((await fs.readdir(root)).filter(name => name.toLowerCase() === '.git' || name.toLowerCase().startsWith('.devtool-undo-'))).toEqual(['.git'])
  })
})

describe('TreeFileSpace with include and exclude', () => {
  const include = ['services/*/.env', 'services/*/.env.example', 'services/**/config/settings.local.*', '.acme/templates/**']
  const exclude = ['**/node_modules', '**/.secret']

  /**
   * Writes files under the root.
   * @param files - The content of each file, by path; a path ending with `/` is an empty folder.
   */
  async function writeFiles (files: Record<string, string>): Promise<void> {
    for (const [filePath, content] of Object.entries(files)) {
      if (filePath.endsWith('/')) {
        await fs.mkdir(path.join(root, filePath), { recursive: true })
        continue
      }
      await fs.mkdir(path.dirname(path.join(root, filePath)), { recursive: true })
      await fs.writeFile(path.join(root, filePath), content)
    }
  }

  /**
   * Builds a space of the monorepo at the root showing its environment files only.
   * @param showHidden - Whether names starting with a dot are shown.
   * @returns The space.
   */
  function monorepo (showHidden = false): TreeFileSpace {
    return new TreeFileSpace('configs', root, showHidden, { include, exclude })
  }

  beforeEach(async () => {
    await writeFiles({
      'services/web/.env': 'WEB=1\n',
      'services/web/.env.example': 'WEB=\n',
      'services/web/.secret': 'token\n',
      'services/web/package.json': '{}\n',
      'services/web/src/index.ts': 'export {}\n',
      'services/web/config/settings.local.yml': 'local: true\n',
      'services/web/config/config.yml': 'shared: true\n',
      'services/api/.env': 'API=1\n',
      'services/api/node_modules/pkg/.env': 'PKG=1\n',
      'services/api/node_modules/pkg/config/settings.local.js': 'module.exports = {}\n',
      'services/mobile/config/settings.local.json': '{}\n',
      'services/docs/': '',
      'services/.cache/': '',
      '.acme/templates/template.txt': 'template\n',
      '.acme/templates/.draft': 'draft\n',
      '.acme/other.txt': 'other\n',
      'vendor/big/index.js': 'big\n',
      'node_modules/pkg/index.js': 'pkg\n',
      'README.md': 'readme\n'
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('lists only the files an include matches and the folders leading to them, a dot name only when written out', async () => {
    expect(await pathsOf(monorepo())).toEqual([
      '.acme',
      '.acme/templates',
      '.acme/templates/template.txt',
      'services',
      'services/api',
      'services/api/.env',
      'services/docs',
      'services/mobile',
      'services/mobile/config',
      'services/mobile/config/settings.local.json',
      'services/web',
      'services/web/.env',
      'services/web/.env.example',
      'services/web/config',
      'services/web/config/settings.local.yml'
    ])
  })

  it('lets wildcards match names starting with a dot once showHidden is on', async () => {
    const paths = await pathsOf(monorepo(true))

    expect(paths).toEqual(expect.arrayContaining(['.acme/templates/.draft', 'services/.cache']))
    expect(paths).not.toContain('services/web/.secret')
    expect(paths).not.toContain('.git')
  })

  it('hides what an exclude matches, and everything in a folder it matches, even when an include names it', async () => {
    const space = new TreeFileSpace('test', root, false, { include: ['services/web/.secret', 'services/web/.env', 'services/web/config/**'], exclude: ['**/.secret', 'services/web/config'] })

    expect(await pathsOf(space)).toEqual(['services', 'services/web', 'services/web/.env'])
    expect((await space.read('services/web/.secret')).error).toBe('services/web/.secret is outside the include/exclude of test')
    expect((await space.read('services/web/config/settings.local.yml')).error).toBe('services/web/config/settings.local.yml is outside the include/exclude of test')
  })

  it('hides only what an exclude matches without include, names starting with a dot following showHidden', async () => {
    const space = new TreeFileSpace('test', root, false, { include: null, exclude: ['**/node_modules', 'vendor', '**/*.json'] })
    const paths = await pathsOf(space)

    expect(paths).toEqual(expect.arrayContaining(['README.md', 'services/web/src/index.ts', 'services/docs', 'services/web/config/config.yml']))
    expect(paths.filter(entry => /node_modules|vendor|\.json$|(^|\/)\./.test(entry))).toEqual([])
  })

  it('never looks into a folder it hides or that cannot lead to an included file', async () => {
    const read: string[] = []
    const readdir = fs.readdir.bind(fs)
    vi.spyOn(fs, 'readdir').mockImplementation((async (folder: string, options: never) => {
      read.push(path.relative(root, folder))
      return readdir(folder, options)
    }) as typeof fs.readdir)

    expect((await monorepo().tree()).error).toBeNull()
    expect(read).toEqual(expect.arrayContaining(['', 'services', 'services/web', 'services/web/src', '.acme', '.acme/templates']))
    for (const pruned of ['services/api/node_modules', 'node_modules', 'vendor', '.git', 'services/.cache']) {
      expect(read).not.toContain(pruned)
    }
  })

  it('refuses to read, write, create, rename or remove what it hides, with the same message whether it exists or not', async () => {
    const space = monorepo()
    const refusal = (filePath: string): string => `${filePath} is outside the include/exclude of configs`

    for (const filePath of ['services/web/.secret', 'services/web/.missing', 'services/web/package.json', 'services/web/src/index.ts', 'services/api/node_modules/pkg/.env', 'README.md', 'services/.cache', 'services/web/package.json/config/settings.local.yml']) {
      expect(await space.read(filePath)).toMatchObject({ content: null, error: refusal(filePath) })
      expect(await space.write(filePath, 'leak\n', null)).toMatchObject({ saved: false, error: refusal(filePath) })
    }
    await expect(space.create('services/web/new.txt', 'file')).rejects.toThrow(refusal('services/web/new.txt'))
    await expect(space.create('vendor/other', 'directory')).rejects.toThrow(refusal('vendor/other'))
    await expect(space.create('services/api/node_modules/x', 'directory')).rejects.toThrow(refusal('services/api/node_modules/x'))
    await expect(space.create('services/web/.env.example/x', 'directory')).rejects.toThrow(refusal('services/web/.env.example/x'))
    await expect(space.create('services/web/package.json', 'directory')).rejects.toThrow(refusal('services/web/package.json'))
    await expect(space.rename('services/web/.env', 'services/web/env.txt')).rejects.toThrow(refusal('services/web/env.txt'))
    await expect(space.rename('services/web/package.json', 'services/web/.env.local')).rejects.toThrow(refusal('services/web/package.json'))
    await expect(space.remove('services/web/.secret')).rejects.toThrow(refusal('services/web/.secret'))
    await expect(space.remove('README.md')).rejects.toThrow(refusal('README.md'))
    await expect(space.moveAside('services/web/package.json')).rejects.toThrow(refusal('services/web/package.json'))

    expect(await fs.readFile(path.join(root, 'services/web/.secret'), 'utf-8')).toBe('token\n')
    expect(await fs.readFile(path.join(root, 'services/web/package.json'), 'utf-8')).toBe('{}\n')
    expect(await fs.readFile(path.join(root, 'README.md'), 'utf-8')).toBe('readme\n')
    expect(await fs.readFile(path.join(root, 'services/web/.env'), 'utf-8')).toBe('WEB=1\n')
    for (const missing of ['services/web/.missing', 'services/web/new.txt', 'vendor/other', 'services/api/node_modules/x', 'services/web/env.txt', 'services/web/.env.local']) {
      await expect(fs.lstat(path.join(root, missing))).rejects.toThrow()
    }
  })

  it('reads, writes, creates, renames and removes what it shows', async () => {
    const space = monorepo()

    const opened = await space.read('services/web/.env')
    expect(opened.content).toBe('WEB=1\n')
    expect(await space.write('services/web/.env', 'WEB=2\n', opened.updatedAt)).toMatchObject({ saved: true, error: null })
    await space.create('services/admin/.env', 'file')
    await space.create('services/admin/config', 'directory')
    await space.rename('services/web/.env.example', 'services/admin/.env.example')
    await space.remove('services/docs')

    expect(await pathsOf(space)).toEqual(expect.arrayContaining(['services/admin/.env', 'services/admin/.env.example', 'services/admin/config']))
    expect(await pathsOf(space)).not.toContain('services/docs')
    expect(await fs.readFile(path.join(root, 'services/web/.env'), 'utf-8')).toBe('WEB=2\n')
  })

  it('refuses to move or remove a folder holding what it hides, or to move one where what it shows would be hidden', async () => {
    const space = monorepo()

    await expect(space.remove('services/web')).rejects.toThrow('services/web holds files the include/exclude of configs hides')
    await expect(space.moveAside('services/api')).rejects.toThrow('services/api holds files the include/exclude of configs hides')
    await expect(space.rename('services/web', 'services/site')).rejects.toThrow('services/web holds files the include/exclude of configs hides')
    await expect(space.rename('services/mobile/config', 'services/mobile/settings')).rejects.toThrow('services/mobile/config cannot move to services/mobile/settings: settings.local.json would be outside the include/exclude of configs')
    await expect(space.rename('services/mobile', 'services/.mobile')).rejects.toThrow('services/.mobile is outside the include/exclude of configs')
    expect(await pathsOf(space)).toEqual(expect.arrayContaining(['services/web/.env', 'services/api/.env', 'services/mobile/config/settings.local.json']))
    expect(await fs.readFile(path.join(root, 'services/web/.secret'), 'utf-8')).toBe('token\n')
    expect(await fs.readFile(path.join(root, 'services/api/node_modules/pkg/.env'), 'utf-8')).toBe('PKG=1\n')

    await space.rename('services/mobile', 'services/phone')
    await space.remove('services/phone')
    await expect(fs.lstat(path.join(root, 'services/phone'))).rejects.toThrow()
  })

  it('counts, before moving or removing a folder, only what its patterns hide, a dot name an include misses included', async () => {
    await writeFiles({ 'services/phone/config/settings.local.json': '{}\n', 'services/phone/config/.DS_Store': 'finder\n' })
    await expect(monorepo().remove('services/phone')).rejects.toThrow('services/phone holds files the include/exclude of configs hides')

    await writeFiles({ 'site/page.md': 'page\n', 'site/.DS_Store': 'finder\n', 'site/.git/HEAD': 'ref\n', 'site/.cache/secret.key': 'key\n' })
    const excludeOnly = new TreeFileSpace('configs', root, false, { include: null, exclude: ['**/*.key'] })
    await expect(excludeOnly.remove('site')).rejects.toThrow('site holds files the include/exclude of configs hides')
    await fs.rm(path.join(root, 'site/.cache/secret.key'))
    await fs.mkdir(path.join(root, 'site/fifo-folder'))
    await fs.symlink(path.join(root, 'services/web/.secret'), path.join(root, 'site/link'))
    execFileSync('mkfifo', [path.join(root, 'site/fifo-folder/pipe')])

    await excludeOnly.rename('site', 'pages')
    expect((await fs.readdir(path.join(root, 'pages'))).sort()).toEqual(['.DS_Store', '.cache', '.git', 'fifo-folder', 'link', 'page.md'])
    await excludeOnly.remove('pages')
    await expect(fs.lstat(path.join(root, 'pages'))).rejects.toThrow()
    expect(await fs.readFile(path.join(root, 'services/web/.secret'), 'utf-8')).toBe('token\n')
  })

  it('decides on the path as it lies on the disk, whatever the case or Unicode form it is written in', async () => {
    const space = new TreeFileSpace('test', root, true, { include: ['services/**'], exclude: ['services/web/.secret', `services/web/${'café'.normalize('NFC')}.txt`] })
    await fs.writeFile(path.join(root, 'services/web', `${'café'.normalize('NFD')}.txt`), 'coffee\n')
    const caseInsensitive = await fs.stat(path.join(root, 'APP.YML')).then(() => true, () => false)

    expect(await space.read(`services/web/${'café'.normalize('NFC')}.txt`)).toMatchObject({ content: null, error: `services/web/${'café'.normalize('NFC')}.txt is outside the include/exclude of test` })
    expect(await space.read(`services/web/${'café'.normalize('NFD')}.txt`)).toMatchObject({ content: null, error: `services/web/${'café'.normalize('NFD')}.txt is outside the include/exclude of test` })
    for (const spelling of ['services/web/.SECRET', 'SERVICES/web/.secret', 'services/WEB/.Secret']) {
      const file = await space.read(spelling)
      expect(file.content).toBeNull()
      expect(file.error).toBe(caseInsensitive || spelling.startsWith('SERVICES/') ? `${spelling} is outside the include/exclude of test` : null)
      await space.write(spelling, 'leak\n', null)
      await space.remove(spelling).catch(() => undefined)
    }
    expect(await fs.readFile(path.join(root, 'services/web/.secret'), 'utf-8')).toBe('token\n')
    expect(await pathsOf(space)).not.toContain('services/web/.secret')
  })

  it('refuses parent segments and symbolic links, never listing a link', async () => {
    await fs.symlink(path.join(root, 'services/web/.secret'), path.join(root, 'services/web/.env.local'))
    await fs.symlink(path.join(root, 'services/web'), path.join(root, 'services/linked'))
    const space = monorepo()

    expect((await space.read('services/api/../web/.secret')).error).toBe('services/api/../web/.secret is not a path of configs')
    expect((await space.read('services/./web/.env')).error).toBe('services/./web/.env is not a path of configs')
    expect((await space.read('/services/web/.env')).error).toBe('/services/web/.env is not a path of configs')
    expect((await space.read('services/web/.env/')).error).toBe('services/web/.env/ is not a path of configs')
    for (const filePath of ['services/web/.env.local', 'services/linked/.env', 'services/linked/.secret']) {
      expect(await space.read(filePath)).toMatchObject({ content: null, error: `${filePath} is outside the include/exclude of configs` })
    }
    await expect(space.remove('services/linked')).rejects.toThrow('services/linked is outside the include/exclude of configs')
    expect(await pathsOf(space)).not.toContain('services/linked')
    expect(await pathsOf(space)).not.toContain('services/web/.env.local')
    expect(await fs.readFile(path.join(root, 'services/web/.secret'), 'utf-8')).toBe('token\n')
  })

  it('serves agent skills through the same filter, never creating a skill whose SKILL.md it hides', async () => {
    await writeFiles({ 'review/SKILL.md': '---\nname: review\ndescription: Reviews.\n---\n', 'review/notes.md': 'notes\n', 'private-x/SKILL.md': '---\nname: private-x\ndescription: Private.\n---\n' })
    const skills = new AgentSkillsFileSpace('skills', root, false, { include: ['*/SKILL.md'], exclude: ['private-*'] })

    expect((await skills.tree()).agentSkills?.map(skill => skill.folder)).toEqual(['review'])
    expect((await skills.read('review/notes.md')).error).toBe('review/notes.md is outside the include/exclude of skills')
    await expect(skills.create('private-new', 'directory')).rejects.toThrow('private-new is outside the include/exclude of skills')
    await expect(fs.lstat(path.join(root, 'private-new'))).rejects.toThrow()
    await skills.create('release', 'directory')
    expect((await skills.read('release/SKILL.md')).content).toContain('name: release')

    const referencesOnly = new AgentSkillsFileSpace('skills', root, false, { include: ['*/references/**'], exclude: [] })
    await expect(referencesOnly.create('draft', 'directory')).rejects.toThrow('draft/SKILL.md is outside the include/exclude of skills')
    await expect(fs.lstat(path.join(root, 'draft'))).rejects.toThrow()
  })
})

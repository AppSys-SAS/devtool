import { describe, expect, it, vi } from 'vitest'
import type { DependencySource } from '@appsys-sas/devtool-shared'
import type { McpHost } from '../../src/host.js'
import { terminalTools } from '../../src/terminals.js'
import type { McpCall } from '../../src/tool.js'

const RULE = { level: 'ask', from: 'test' }
const READABLE = { read: { level: 'allow', from: 'test' }, control: RULE }
const HIDDEN = { read: { level: 'deny', from: 'test' }, control: RULE }
const WORKTREE = { name: 'feature', branch: 'feature', path: '/work/.worktrees/feature', repository: '/work/.git', base: 'main', source: '/work', copy: ['**/.env'] }
/** The port `http` of the project `web` the project `api` takes. */
const DEPENDENCY = { key: 'web:port:http', project: 'web', kind: 'port', name: 'http', value: '3000', from: null, chosen: false, worktrees: ['feature'], unavailable: null }
/** The folder of the project `vault`, which agents may not read, the project `api` takes. */
const HIDDEN_DEPENDENCY = { ...DEPENDENCY, key: 'vault:dir', project: 'vault', kind: 'dir', name: null, value: '/work/vault' }

/**
 * Builds a project of a section, agents reading it unless told otherwise.
 * @param slug - The slug of the project.
 * @param settings - Its other settings.
 * @returns The project.
 */
function projectOf (slug: string, settings: Record<string, unknown> = {}): Record<string, unknown> {
  return { slug, name: slug, mcp: READABLE, dependencies: [], ...settings }
}

/**
 * Builds a server holding the section `main`, its project `api` serving `web`, and its copy in the worktree `feature`.
 * @param files - What listing or copying the local files of the worktree gives.
 * @returns The server.
 */
function hostOf (files: (section: string, approved: unknown) => Promise<unknown> = async () => ({})): McpHost {
  return {
    config: {
      projects: {
        'main': { slug: 'main', name: 'Main', worktree: null, mcp: READABLE, restoreRule: RULE, directories: { api: projectOf('api', { loadBalancer: { web: { hosts: ['ws.example.dev'] } }, dependencies: [DEPENDENCY, HIDDEN_DEPENDENCY] }), vault: projectOf('vault', { mcp: HIDDEN }) } },
        'main@feature': { slug: 'main@feature', name: 'Main', worktree: WORKTREE, mcp: READABLE, restoreRule: RULE, directories: { web: projectOf('web') } },
        'main@other': { slug: 'main@other', name: 'Main', worktree: { ...WORKTREE, name: 'other', path: '/work/.worktrees/other' }, mcp: READABLE, restoreRule: RULE, directories: {} },
        'x/y': { slug: 'x/y', name: 'XY', worktree: null, mcp: READABLE, restoreRule: RULE, directories: { z: projectOf('z', { dependencies: [DEPENDENCY] }) } },
        'a/b': { slug: 'a/b', name: 'AB', worktree: null, mcp: READABLE, restoreRule: RULE, directories: { c: projectOf('c', { dependencies: [DEPENDENCY] }) } },
        'a': { slug: 'a', name: 'A', worktree: null, mcp: READABLE, restoreRule: RULE, directories: { 'b/c': projectOf('b/c', { dependencies: [DEPENDENCY] }) } }
      }
    },
    worktreeFiles: vi.fn(files),
    serveFromWorktree: vi.fn(async (_section: string, _directory: string, _service: string, _hosts: string[] | null, worktree: string | null) => ({ applied: true, servedBy: { 'ws.example.dev': worktree } })),
    dependOn: vi.fn(async (_section: string, _directory: string, sources: DependencySource[]) => sources.map(({ worktree }) => ({ ...DEPENDENCY, from: worktree, chosen: true })))
  } as unknown as McpHost
}

/**
 * Builds a call whose requests are all accepted.
 * @returns The call.
 */
function acceptingCall (): McpCall {
  return { describe: vi.fn(), authorize: vi.fn(async () => ({ decision: 'allow', inputs: null })), client: null } as unknown as McpCall
}

/**
 * Finds a tool.
 * @param host - The server.
 * @param name - The name of the tool.
 * @returns The tool.
 */
function tool (host: McpHost, name: string): ReturnType<typeof terminalTools>[number] {
  return terminalTools(host).find(candidate => candidate.name === name)!
}

describe('copy_worktree_files', () => {
  it('asks to copy the files the worktree is missing, listing them, then copies only those', async () => {
    const host = hostOf(async (section, approved) => ({ section, source: '/work', worktree: '/work/.worktrees/feature', missing: approved ? [] : ['services/api/.env'], present: [], copied: approved ? ['services/api/.env'] : [], failed: [], error: null }))
    const call = acceptingCall()
    const result = await tool(host, 'copy_worktree_files').run({ section: 'main@feature' }, call)
    expect(call.authorize).toHaveBeenCalledWith(expect.objectContaining({
      action: 'run',
      rule: RULE,
      title: 'Copy 1 local files to the worktree feature',
      details: [{ label: 'From', value: '/work' }, { label: 'To', value: '/work/.worktrees/feature' }, { label: 'Files', value: 'services/api/.env' }],
      grantKey: 'run:worktree-files:main@feature:/work:/work/.worktrees/feature'
    }))
    expect(host.worktreeFiles).toHaveBeenNthCalledWith(1, 'main@feature', null)
    expect(host.worktreeFiles).toHaveBeenNthCalledWith(2, 'main@feature', { files: ['services/api/.env'], source: '/work', worktree: '/work/.worktrees/feature' }, true)
    expect(result).toMatchObject({ copied: ['services/api/.env'] })
  })

  it('asks again once the section names other folders, an answer for one folder never covering another', async () => {
    let worktree = '/work/.worktrees/feature'
    const host = hostOf(async (section, approved) => ({ section, source: '/work', worktree, missing: approved ? [] : ['services/api/.env'], present: [], copied: approved ? ['services/api/.env'] : [], failed: [], error: null }))
    const call = acceptingCall()
    await tool(host, 'copy_worktree_files').run({ section: 'main@feature' }, call)
    worktree = '/elsewhere/feature'
    await tool(host, 'copy_worktree_files').run({ section: 'main@feature' }, call)
    expect(vi.mocked(call.authorize).mock.calls.map(([request]) => (request as { grantKey: string }).grantKey)).toEqual([
      'run:worktree-files:main@feature:/work:/work/.worktrees/feature',
      'run:worktree-files:main@feature:/work:/elsewhere/feature'
    ])
  })

  it('asks nothing and copies nothing when no file is missing', async () => {
    const host = hostOf(async section => ({ section, source: '/work', worktree: '/work/.worktrees/feature', missing: [], present: ['services/api/.env'], copied: [], failed: [], error: null }))
    const call = acceptingCall()
    await tool(host, 'copy_worktree_files').run({ section: 'main@feature' }, call)
    expect(call.authorize).not.toHaveBeenCalled()
    expect(host.worktreeFiles).toHaveBeenCalledTimes(1)
  })

  it('refuses a section that is not a copy in a worktree, and reports a listing that fails', async () => {
    await expect(tool(hostOf(), 'copy_worktree_files').run({ section: 'main' }, acceptingCall())).rejects.toThrow('main is not the copy of a section in a worktree')
    const failing = hostOf(async section => ({ section, source: '/work', worktree: '/work/.worktrees/feature', missing: [], present: [], copied: [], failed: [], error: 'the worktree is gone' }))
    await expect(tool(failing, 'copy_worktree_files').run({ section: 'main@feature' }, acceptingCall())).rejects.toThrow('the worktree is gone')
  })
})

describe('serve_from', () => {
  it('asks with the control rule of the project, showing the folder of the worktree, then has it serve the shared hosts of the service', async () => {
    const host = hostOf()
    const call = acceptingCall()
    expect(await tool(host, 'serve_from').run({ service: 'main/api/web', worktree: 'feature' }, call)).toEqual({ service: 'main/api/web', servedBy: { 'ws.example.dev': 'feature' }, applied: true })
    expect(call.authorize).toHaveBeenCalledWith(expect.objectContaining({
      action: 'control',
      rule: RULE,
      details: [{ label: 'Hosts', value: 'ws.example.dev' }, { label: 'Worktree', value: '/work/.worktrees/feature' }],
      grantKey: 'control:serve:main/api/web:/work/.worktrees/feature'
    }))
    expect(host.serveFromWorktree).toHaveBeenCalledWith('main', 'api', 'web', null, 'feature', '/work/.worktrees/feature')
  })

  it('serves only the hosts named, showing them when it asks', async () => {
    const host = hostOf()
    const call = acceptingCall()
    await tool(host, 'serve_from').run({ service: 'main/api/web', hosts: ['api.example.dev', 'ws.example.dev'], worktree: 'feature' }, call)
    expect(call.authorize).toHaveBeenCalledWith(expect.objectContaining({ details: [{ label: 'Hosts', value: 'api.example.dev, ws.example.dev' }, { label: 'Worktree', value: '/work/.worktrees/feature' }] }))
    expect(host.serveFromWorktree).toHaveBeenCalledWith('main', 'api', 'web', ['api.example.dev', 'ws.example.dev'], 'feature', '/work/.worktrees/feature')
  })

  it('asks again for another worktree or to give the hosts back, an answer for one folder never covering another', async () => {
    const host = hostOf()
    const call = acceptingCall()
    await tool(host, 'serve_from').run({ service: 'main/api/web', worktree: 'other' }, call)
    await tool(host, 'serve_from').run({ service: 'main/api/web', worktree: null }, call)
    expect(vi.mocked(call.authorize).mock.calls.map(([request]) => (request as { grantKey: string }).grantKey)).toEqual(['control:serve:main/api/web:/work/.worktrees/other', 'control:serve:main/api/web:'])
    expect(host.serveFromWorktree).toHaveBeenLastCalledWith('main', 'api', 'web', null, null, undefined)
  })

  it('tells who serves the hosts once applied, a choice only kept for a load balancer running apart, and another change applied since', async () => {
    const host = hostOf()
    vi.mocked(host.serveFromWorktree).mockResolvedValueOnce({ applied: false, servedBy: { 'ws.example.dev': null } })
    expect(await tool(host, 'serve_from').run({ service: 'main/api/web', worktree: null }, acceptingCall())).toEqual({ service: 'main/api/web', servedBy: { 'ws.example.dev': null }, applied: false })
    vi.mocked(host.serveFromWorktree).mockResolvedValueOnce({ applied: true, servedBy: { 'ws.example.dev': 'other' } })
    expect(await tool(host, 'serve_from').run({ service: 'main/api/web', worktree: 'feature' }, acceptingCall())).toEqual({ service: 'main/api/web', servedBy: { 'ws.example.dev': 'other' }, applied: true })
  })

  it('refuses a service it cannot find or a worktree with no copy of its section, and reports a worktree that cannot serve it', async () => {
    const host = hostOf()
    await expect(tool(host, 'serve_from').run({ service: 'main/api', worktree: null }, acceptingCall())).rejects.toThrow('main/api names no service')
    await expect(tool(host, 'serve_from').run({ service: 'main/api/web', worktree: 'missing' }, acceptingCall())).rejects.toThrow('main has no copy in the worktree missing')
    vi.mocked(host.serveFromWorktree).mockRejectedValueOnce(new Error('main:api:web has no copy in the worktree other sharing its hosts'))
    await expect(tool(host, 'serve_from').run({ service: 'main/api/web', worktree: 'other' }, acceptingCall())).rejects.toThrow('has no copy in the worktree other')
  })
})

describe('choose_dependency', () => {
  it('asks with the control rule of the project, showing the value taken now and the folder of the worktree, then chooses it', async () => {
    const host = hostOf()
    const call = acceptingCall()
    expect(await tool(host, 'choose_dependency').run({ project: 'main/api', dependency: 'web:port:http', worktree: 'feature' }, call)).toEqual({ project: 'main/api', dependency: { ...DEPENDENCY, from: 'feature', chosen: true } })
    expect(call.authorize).toHaveBeenCalledWith(expect.objectContaining({
      action: 'control',
      rule: RULE,
      title: 'Take web:port:http of main/api from the worktree feature',
      details: [{ label: 'Now', value: '3000 (the section itself)' }, { label: 'Worktree', value: '/work/.worktrees/feature' }],
      grantKey: 'control:dependency:main/api:web:port:http:/work/.worktrees/feature'
    }))
    expect(host.dependOn).toHaveBeenCalledWith('main', 'api', [{ dependency: 'web:port:http', worktree: 'feature', folder: '/work/.worktrees/feature' }])
  })

  it('asks again to take it from the section itself, an answer for one folder never covering another', async () => {
    const host = hostOf()
    const call = acceptingCall()
    await tool(host, 'choose_dependency').run({ project: 'main/api', dependency: 'web:port:http', worktree: null }, call)
    expect(vi.mocked(call.authorize).mock.calls.map(([request]) => (request as { grantKey: string }).grantKey)).toEqual(['control:dependency:main/api:web:port:http:'])
    expect(host.dependOn).toHaveBeenCalledWith('main', 'api', [{ dependency: 'web:port:http', worktree: null, folder: undefined }])
  })

  it('refuses a project it cannot find, a dependency the project does not list, or a worktree holding no copy of its project', async () => {
    const host = hostOf()
    await expect(tool(host, 'choose_dependency').run({ project: 'main', dependency: 'web:port:http', worktree: null }, acceptingCall())).rejects.toThrow('main names no project')
    await expect(tool(host, 'choose_dependency').run({ project: 'main/api', dependency: 'web:dir', worktree: null }, acceptingCall())).rejects.toThrow('main/api takes nothing named web:dir')
    await expect(tool(host, 'choose_dependency').run({ project: 'main/api', dependency: 'web:port:http', worktree: 'other' }, acceptingCall())).rejects.toThrow('the worktree other holds no copy of web')
    expect(host.dependOn).not.toHaveBeenCalled()
  })

  it('answers for a dependency on a project agents may not read, or for that project, as for nothing, before asking', async () => {
    const host = hostOf()
    const call = acceptingCall()
    await expect(tool(host, 'choose_dependency').run({ project: 'main/api', dependency: 'vault:dir', worktree: null }, call)).rejects.toThrow('main/api takes nothing named vault:dir')
    await expect(tool(host, 'choose_dependency').run({ project: 'main/vault', dependency: 'web:port:http', worktree: null }, call)).rejects.toThrow('main/vault names no project')
    expect(call.authorize).not.toHaveBeenCalled()
    expect(host.dependOn).not.toHaveBeenCalled()
  })

  it('finds a project whose section holds /, and refuses a name two sections and projects give', async () => {
    const host = hostOf()
    await tool(host, 'choose_dependency').run({ project: 'x/y/z', dependency: 'web:port:http', worktree: null }, acceptingCall())
    expect(host.dependOn).toHaveBeenCalledWith('x/y', 'z', [{ dependency: 'web:port:http', worktree: null, folder: undefined }])
    await expect(tool(host, 'choose_dependency').run({ project: 'a/b/c', dependency: 'web:port:http', worktree: null }, acceptingCall())).rejects.toThrow('a/b/c names several projects, as slugs hold /: c of a/b, b/c of a')
  })
})

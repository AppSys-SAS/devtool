import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configSourceKey } from '@appsys-sas/devtool-config'
import { BUILTIN_PALETTES, DEFAULT_AGENT_ACTIONS, DEFAULT_CONFLICT_PROMPT, DEFAULT_FORGE_FILTERS, logger, OPEN_ITEMS } from '@appsys-sas/devtool-shared'
import type { DirectoryDefinition, HomeBlock, McpRules } from '@appsys-sas/devtool-shared'
import { dependencyKey } from '../../src/config-variables.js'
import { agentAutomationKey, certificateAutomationKey, DevtoolConfigure, integrationAutomationKey } from '../../src/configure.js'
import { DevtoolProxy } from '../../src/proxy.js'
import type { ServiceHeaders } from '../../src/service-headers.js'
import type { ConfigOrigin } from '../../src/types.js'
import { WorktreeState } from '../../src/worktree-state.js'

const API = 'projects[main].directories[api]'
const SERVICE = `${API}.services[web]`
const FREE_ARGUMENTS = { name: 'arguments', kind: 'text', choices: [], display: 'buttons', optional: true, default: null }

let workspace: string

/**
 * Reads a raw configuration from scratch.
 * @param raw - The raw configuration.
 * @param origin - Where its settings come from.
 * @returns The configuration once read.
 */
async function load (raw: Record<string, unknown>, origin?: ConfigOrigin): Promise<DevtoolConfigure> {
  const configure = new DevtoolConfigure(raw, origin)
  await configure.reconfigure()
  return configure
}

/**
 * Builds a raw directory named after its slug, held by the folder of the same name.
 * @param slug - The slug of the directory.
 * @param settings - Its other settings.
 * @returns The raw directory.
 */
function directory (slug: string, settings: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: slug.toUpperCase(), path: slug, ...settings }
}

/**
 * Builds a raw configuration whose only section, `main`, is the workspace.
 * @param directories - The raw directories of the section, by slug.
 * @param section - The other settings of the section.
 * @param root - The other settings of the configuration.
 * @returns The raw configuration.
 */
function sectionConfig (directories: Record<string, unknown>, section: Record<string, unknown> = {}, root: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...root, projects: { main: { name: 'Main', path: workspace, directories, ...section } } }
}

/**
 * Reads a configuration whose section `main` holds the directory `api` only.
 * @param settings - The settings of the directory.
 * @param section - The other settings of the section.
 * @param root - The other settings of the configuration.
 * @returns The configuration once read.
 */
async function loadApi (settings: Record<string, unknown> = {}, section: Record<string, unknown> = {}, root: Record<string, unknown> = {}): Promise<DevtoolConfigure> {
  return load(sectionConfig({ api: directory('api', settings) }, section, root))
}

/**
 * Gives the directory `api` of the section `main`.
 * @param configure - The configuration once read.
 * @returns The directory.
 */
function apiOf (configure: DevtoolConfigure): DirectoryDefinition {
  return configure.projects.main.directories.api
}

/**
 * Tells whether a warning matches a pattern.
 * @param configure - The configuration once read.
 * @param pattern - The pattern of the warning.
 * @returns True when one of the warnings matches.
 */
function hasWarning (configure: DevtoolConfigure, pattern: RegExp): boolean {
  return configure.warnings.some(warning => pattern.test(warning))
}

/**
 * Gives the same level for every action, from one setting.
 * @param level - The level.
 * @param from - The setting the rules come from.
 * @returns The rules.
 */
function rulesOf (level: string, from: string): McpRules {
  return Object.fromEntries(['read', 'run', 'input', 'control', 'write'].map(action => [action, { level, from }])) as McpRules
}

/**
 * Creates a folder of the workspace.
 * @param segments - The path of the folder from the workspace.
 * @returns Its absolute path.
 */
async function makeFolder (...segments: string[]): Promise<string> {
  const folder = path.join(workspace, ...segments)
  await fs.mkdir(folder, { recursive: true })
  return folder
}

/**
 * Writes a file of the workspace.
 * @param relativePath - The path of the file from the workspace.
 * @param content - Its content.
 * @param mode - Its permissions.
 * @returns Its absolute path.
 */
async function writeFile (relativePath: string, content: string, mode = 0o644): Promise<string> {
  const file = path.join(workspace, relativePath)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content, { mode })
  await fs.chmod(file, mode)
  return file
}

beforeEach(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'configure-spec-'))
  await makeFolder('api')
  await makeFolder('web')
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
  vi.spyOn(logger, 'info').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(workspace, { recursive: true, force: true })
})

describe('automation keys', () => {
  it('names the automations of certificates, integrations and agents', () => {
    expect(certificateAutomationKey('main')).toBe('loadBalancers/main/acme')
    expect(integrationAutomationKey('web/api/github')).toBe('integrations/web/api/github')
    expect(agentAutomationKey('claude')).toBe('agents/claude')
  })
})

describe('defaults', () => {
  it('starts empty before the configuration is read', () => {
    const configure = new DevtoolConfigure({ projects: { main: {} } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects).toEqual({})
    expect(configure.localPath).toBeNull()
  })

  it('reads an empty configuration without warnings', async () => {
    const configure = await load({})
    expect(configure.warnings).toEqual([])
    expect(configure.projects).toEqual({})
    expect(configure.integrations).toEqual([])
    expect(configure.loadBalancers).toEqual({})
    expect(configure.passthrough).toEqual([])
    expect(configure.dns).toBeNull()
    expect(configure.automations).toEqual({})
    expect(configure.integrationTokens).toEqual({})
  })

  it('gives the default settings of the devtool', async () => {
    const { adt } = await load({})
    expect(adt).toMatchObject({
      name: 'appsys-devtool',
      displayName: 'AppSys Devtool',
      icon: null,
      host: null,
      shell: null,
      ports: { server: 6730, loadBalancer: 6731, public: null },
      notifications: true,
      exposeToDesktop: true,
      access: 'local',
      sidebar: { environment: false, configs: false, login: false, sort: 'config', order: [], sections: [], icons: [], lines: [] },
      agents: []
    })
    expect(adt.cacheDir).toBe(path.join(os.homedir(), '.cache/appsys/devtool'))
  })

  it('gives the default MCP settings', async () => {
    const { adt } = await load({})
    const rules = rulesOf('ask', 'default')
    rules.read = { level: 'allow', from: 'default' }
    expect(adt.mcp).toEqual({
      enabled: false,
      notifications: true,
      skills: true,
      timeout: 120,
      default: rules,
      commands: rules,
      scripts: rules,
      files: rules,
      terminals: rules,
      certificates: rules,
      devtool: rules,
      integrations: rules,
      clients: { level: 'ask', allow: [], deny: [] },
      ownTerminals: 'allow',
      shell: { level: 'deny', allow: [], deny: [] },
      environment: rules,
      environmentItems: []
    })
  })

  it('reads the configuration again from scratch', async () => {
    const configure = new DevtoolConfigure({ passthrough: 'all' })
    await configure.reconfigure()
    await configure.reconfigure()
    expect(configure.warnings).toEqual(['passthrough: must be an array.'])
  })

  it('gives the configuration the server runs with', async () => {
    const configure = await load({ integrations: { mail: { name: 'Mail', url: 'https://mail.example.dev' } } })
    expect(configure.runtimeConfig).toEqual({
      adt: configure.adt,
      loadBalancers: configure.loadBalancers,
      passthrough: configure.passthrough,
      dns: configure.dns,
      integrations: configure.integrations,
      projects: configure.projects,
      warnings: configure.warnings
    })
  })
})

describe('adt', () => {
  it('reads the host, interface, cache, ports, access, notifications and shell', async () => {
    const { adt, warnings } = await load({
      adt: {
        host: 'devtool.example.dev',
        uiPath: '/opt/ui',
        cacheDir: '/opt/cache',
        ports: { server: 7000, loadBalancer: 7001, public: 443 },
        notifications: false,
        access: 'network',
        shell: '  /bin/zsh  '
      }
    })
    expect(warnings).toEqual([])
    expect(adt).toMatchObject({
      host: 'devtool.example.dev',
      uiPath: '/opt/ui',
      cacheDir: '/opt/cache',
      ports: { server: 7000, loadBalancer: 7001, public: 443 },
      notifications: false,
      access: 'network',
      shell: '/bin/zsh'
    })
  })

  it('lists the devtool for desktop applications unless told not to', async () => {
    const { adt, warnings } = await load({ adt: { exposeToDesktop: false } })
    expect(warnings).toEqual([])
    expect(adt.exposeToDesktop).toBe(false)
  })

  it('warns about an exposeToDesktop that is not a boolean and keeps listing the devtool', async () => {
    const { adt, warnings } = await load({ adt: { exposeToDesktop: 'no' } })
    expect(warnings).toEqual(['adt.exposeToDesktop: must be true or false, true is used.'])
    expect(adt.exposeToDesktop).toBe(true)
  })

  it('keeps 8 megabytes and 10000 lines of each terminal by default, and the declared amounts otherwise', async () => {
    expect((await load({})).adt.terminals).toEqual({ history: 8 * 1024 * 1024, scrollback: 10_000, colors: 'palette' })
    const { adt, warnings } = await load({ adt: { terminals: { history: 32, scrollback: 0 } } })
    expect(warnings).toEqual([])
    expect(adt.terminals).toEqual({ history: 32 * 1024 * 1024, scrollback: 0, colors: 'palette' })
  })

  it.each([
    [{ history: 0 }, 'adt.terminals.history: must be a whole number of megabytes from 1 to 32, 8 is used.'],
    [{ history: 1.5 }, 'adt.terminals.history: must be a whole number of megabytes from 1 to 32, 8 is used.'],
    [{ history: 33 }, 'adt.terminals.history: must be a whole number of megabytes from 1 to 32, 8 is used.'],
    [{ scrollback: -1 }, 'adt.terminals.scrollback: must be a whole number of lines, 10000 is used.'],
    [{ scrollback: '100' }, 'adt.terminals.scrollback: must be a whole number of lines, 10000 is used.']
  ])('warns about terminal amounts %j that are not whole numbers and keeps the default', async (terminals, warning) => {
    const { adt, warnings } = await load({ adt: { terminals } })
    expect(adt.terminals).toEqual({ history: 8 * 1024 * 1024, scrollback: 10_000, colors: 'palette' })
    expect(warnings).toEqual([warning])
  })

  it('offers every built-in palette and shows the default one when the configuration sets none', async () => {
    const configure = await load({})
    expect(configure.adt.appearance).toEqual({ palette: 'default', builtinPalettes: Object.keys(BUILTIN_PALETTES), palettes: {} })
    expect(configure.adt.editor).toEqual({ colors: 'palette' })
    expect(configure.getForClient('1.0.0')).toMatchObject({ appearance: configure.adt.appearance, editor: { colors: 'palette' }, terminals: { colors: 'palette' } })
  })

  it('reads the palettes of the configuration, a built-in slug replacing the built-in palette', async () => {
    const nord = { name: 'Team Nord', family: 'Team', dark: { background: '#101418', foreground: '#e6edf3', terminal: { ansi: Array(16).fill('#123456'), info: { background: '#1f2937' } }, editor: { lineHighlightStyle: 'border', brackets: ['#ff0000'], syntax: { keyword: '#ff7b72' }, styles: { comment: 'italic bold' } } } }
    const { adt, warnings } = await load({ adt: { palette: 'nord', builtinPalettes: ['nord', 'dracula'], palettes: { nord, maison: { light: { primary: '#b5651d' } } } } })
    expect(warnings).toEqual([])
    expect(adt.appearance).toEqual({
      palette: 'nord',
      builtinPalettes: ['default', 'nord', 'dracula'],
      palettes: { nord, maison: { name: 'maison', family: 'Custom', light: { primary: '#b5651d' } } }
    })
  })

  it('keeps the name and the family of the built-in palette a palette of the configuration replaces without naming them', async () => {
    const { adt } = await load({ adt: { palettes: { nord: { dark: { primary: '#88c0d0' } } } } })
    expect(adt.appearance.palettes.nord).toEqual({ name: BUILTIN_PALETTES.nord.name, family: BUILTIN_PALETTES.nord.family, dark: { primary: '#88c0d0' } })
  })

  it('trims the name and the family of a palette, so that a family groups its palettes whatever their spaces', async () => {
    const { adt } = await load({ adt: { palettes: { maison: { name: ' Maison ', family: 'Team ', dark: {} } } } })
    expect(adt.appearance.palettes.maison).toMatchObject({ name: 'Maison', family: 'Team' })
  })

  it('keeps a built-in palette copied into the configuration unchanged', async () => {
    const { adt, warnings } = await load({ adt: { palettes: { copy: BUILTIN_PALETTES['jetbrains-islands'] } } })
    expect(warnings).toEqual([])
    expect(adt.appearance.palettes.copy).toEqual(BUILTIN_PALETTES['jetbrains-islands'])
  })

  it('offers a palette of the configuration as the default palette and as the colors of the terminals and the editor', async () => {
    const { adt, warnings } = await load({ adt: { palette: 'maison', builtinPalettes: [], palettes: { maison: { dark: {} } }, terminals: { colors: 'palette:maison' }, editor: { colors: 'palette:dracula' } } })
    expect(warnings).toEqual([])
    expect(adt.appearance.palette).toBe('maison')
    expect(adt.appearance.builtinPalettes).toEqual(['default'])
    expect(adt.terminals.colors).toBe('palette:maison')
    expect(adt.editor.colors).toBe('palette:dracula')
  })

  it.each(['palette', 'black', 'white', 'palette:default', 'palette:tokyo-night'])('takes %s as the colors of the terminals and of the editor', async colors => {
    const { adt, warnings } = await load({ adt: { terminals: { colors }, editor: { colors } } })
    expect(warnings).toEqual([])
    expect(adt.terminals.colors).toBe(colors)
    expect(adt.editor.colors).toBe(colors)
  })

  it.each([
    [{ palette: 'unknown' }, ['adt.palette: unknown names no palette offered, default is used.']],
    [{ palette: 'nord', builtinPalettes: ['dracula'] }, ['adt.palette: nord names no palette offered, default is used.']],
    [{ palette: 3 }, ['adt.palette: is not a string, default is used.']],
    [{ builtinPalettes: 'nord' }, ['adt.builtinPalettes: must be a list of built-in palettes, all are offered.']],
    [{ builtinPalettes: ['nord', 'unknown'] }, ['adt.builtinPalettes: unknown names no built-in palette.']],
    [{ palettes: ['maison'] }, ['adt.palettes: must be a map of palettes.']],
    [{ palettes: { default: { dark: {} } } }, ['adt.palettes.default: is the palette of the devtool, it cannot be replaced.']],
    [{ palettes: { maison: 'red' } }, ['adt.palettes.maison: must be a map.']],
    [{ palettes: { maison: { name: 'Maison' } } }, ['adt.palettes.maison: needs light or dark colors.']],
    [{ palettes: { maison: { dark: 'red' } } }, ['adt.palettes.maison.dark: must be a map of colors.', 'adt.palettes.maison: needs light or dark colors.']],
    [{ palettes: { maison: { name: 3, dark: {} } } }, ['adt.palettes.maison.name: must be a text.']],
    [{ palettes: { maison: { colors: {}, dark: {} } } }, ['adt.palettes.maison.colors: is unknown.']],
    [{ palettes: { maison: { dark: { surface: '#000000' } } } }, ['adt.palettes.maison.dark.surface: is unknown.']],
    [{ palettes: { maison: { dark: { primary: 255 } } } }, ['adt.palettes.maison.dark.primary: is not a string.']],
    [{ palettes: { maison: { dark: { terminal: [] } } } }, ['adt.palettes.maison.dark.terminal: must be a map of colors.']],
    [{ palettes: { maison: { dark: { terminal: { ansi: ['#000000'] } } } } }, ['adt.palettes.maison.dark.terminal.ansi: must be a list of 16 colors.']],
    [{ palettes: { maison: { dark: { terminal: { info: '#000000' } } } } }, ['adt.palettes.maison.dark.terminal.info: must be a map of colors.']],
    [{ palettes: { maison: { dark: { terminal: { info: { text: '#000000' } } } } } }, ['adt.palettes.maison.dark.terminal.info.text: is unknown.']],
    [{ palettes: { maison: { dark: { editor: { gutter: '#000000' } } } } }, ['adt.palettes.maison.dark.editor.gutter: is unknown.']],
    [{ palettes: { maison: { dark: { editor: { lineHighlightStyle: 'line' } } } } }, ['adt.palettes.maison.dark.editor.lineHighlightStyle: must be fill or border.']],
    [{ palettes: { maison: { dark: { editor: { brackets: [] } } } } }, ['adt.palettes.maison.dark.editor.brackets: must be a list of 1 to 6 colors.']],
    [{ palettes: { maison: { dark: { editor: { syntax: { keywords: '#ff0000' } } } } } }, ['adt.palettes.maison.dark.editor.syntax.keywords: is unknown.']],
    [{ palettes: { maison: { dark: { editor: { styles: { comment: 'oblique' } } } } } }, ['adt.palettes.maison.dark.editor.styles.comment: must be italic, bold, underline, strikethrough or several of them separated by spaces.']],
    [{ palettes: { maison: { dark: { editor: { styles: { comment: ' ' } } } } } }, ['adt.palettes.maison.dark.editor.styles.comment: must be italic, bold, underline, strikethrough or several of them separated by spaces.']],
    [{ terminals: { colors: 'grey' } }, ['adt.terminals.colors: must be palette, black, white or palette:<slug>, palette is used.']],
    [{ terminals: { colors: 'palette:' } }, ['adt.terminals.colors: must be palette, black, white or palette:<slug>, palette is used.']],
    [{ terminals: { colors: 'palette:unknown' } }, ['adt.terminals.colors: unknown names no palette, palette is used.']],
    [{ editor: { colors: 'palette:unknown' } }, ['adt.editor.colors: unknown names no palette, palette is used.']],
    [{ editor: 'black' }, ['adt.editor: must be a map.']]
  ])('warns about the palette settings %j and leaves the wrong values out', async (settings, expected) => {
    const { adt, warnings } = await load({ adt: settings })
    expect(warnings).toEqual(expected)
    expect(Object.keys(adt.appearance.palettes)).not.toContain('default')
    expect(adt.appearance.builtinPalettes).toContain('default')
    expect(adt.terminals.colors === 'palette' || adt.terminals.colors.startsWith('palette:')).toBe(true)
  })

  it('keeps the default ports when the declared ones are not positive integers', async () => {
    const { adt, warnings } = await load({ adt: { ports: { server: 0, loadBalancer: 'x' } } })
    expect(adt.ports).toEqual({ server: 6730, loadBalancer: 6731, public: null })
    expect(warnings).toEqual([])
  })

  it.each([0, 65536, 1.5, '443'])('warns about a public port %j that is not a port', async value => {
    const { adt, warnings } = await load({ adt: { ports: { public: value } } })
    expect(adt.ports.public).toBeNull()
    expect(warnings).toEqual(['adt.ports.public: must be a port between 1 and 65535.'])
  })

  it('warns about an invalid access and uses local', async () => {
    const { adt, warnings } = await load({ adt: { access: 'everyone' } })
    expect(adt.access).toBe('local')
    expect(warnings).toEqual(['adt.access: must be local or network, local is used.'])
  })

  it('warns about a shell that is not a string and ignores an empty one', async () => {
    expect((await load({ adt: { shell: 5 } })).warnings).toEqual(['adt.shell: is not a string.'])
    const blank = await load({ adt: { shell: '   ' } })
    expect(blank.adt.shell).toBeNull()
    expect(blank.warnings).toEqual([])
  })

  it('names the devtool after its display name', async () => {
    const { adt, warnings } = await load({ adt: { displayName: 'Web Tools' } })
    expect(adt.displayName).toBe('Web Tools')
    expect(adt.name).toBe('web-tools')
    expect(warnings).toEqual([])
  })

  it('warns about an invalid name, display name or icon', async () => {
    const { adt, warnings } = await load({ adt: { name: 'Bad Name', displayName: 'a/b', icon: 'icon.txt' } })
    expect(adt.name).toBe('appsys-devtool')
    expect(adt.displayName).toBe('AppSys Devtool')
    expect(adt.icon).toBeNull()
    expect(warnings).toEqual([
      'adt.displayName: must be a text without /.',
      'adt.name: must hold lowercase letters, digits, - and _ only.',
      'adt.icon: must be a .svg, .png, .jpg, .jpeg, .icns file.'
    ])
  })

  it('keeps an icon file and warns about a missing one', async () => {
    const icon = await writeFile('icon.svg', '<svg/>')
    expect((await load({ adt: { icon } })).adt.icon).toBe(icon)
    const missing = path.join(workspace, 'missing.svg')
    const configure = await load({ adt: { icon: missing } })
    expect(configure.adt.icon).toBeNull()
    expect(configure.warnings).toEqual([`adt.icon: ${missing} does not exist.`])
  })

  it('shows the optional parts of the sidebar', async () => {
    const { adt, warnings } = await load({ adt: { sidebar: { environment: true, configs: 'yes', git: true, login: false } } })
    expect(adt.sidebar).toMatchObject({ environment: true, configs: false, git: true, login: false })
    expect(warnings).toEqual(['adt.sidebar.configs: is not a boolean.'])
    expect((await load({})).adt.sidebar.git).toBe(false)
  })

  it('warns about an invalid sort or order of the sidebar', async () => {
    const { adt, warnings } = await load({ adt: { sidebar: { sort: 'random', order: 'api' } } })
    expect(adt.sidebar.sort).toBe('config')
    expect(adt.sidebar.order).toEqual([])
    expect(warnings).toEqual(['adt.sidebar.sort: must be config, name, manual.', 'adt.sidebar.order: must be a list.'])
  })
})

describe('the Git page', () => {
  /**
   * Makes a folder of the workspace a git repository.
   * @param segments - The path of the folder from the workspace.
   * @returns Its absolute path.
   */
  async function makeRepository (...segments: string[]): Promise<string> {
    const folder = await makeFolder(...segments)
    execFileSync('git', ['init', '-q', folder], { stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
    return folder
  }

  it('reads the repositories as folders or entries relative to the workspace, a missing one kept for its restore', async () => {
    const shop = await makeRepository('shop')
    const tools = await makeRepository('tools')
    await makeFolder('plain')
    const { adt, warnings } = await load({
      workspace,
      adt: {
        git: {
          repositories: [
            'shop',
            { path: tools },
            { path: 'infra', restore: { name: 'Clone', args: ['git', 'clone', 'git@example.dev:acme/infra.git', '%{ADT:PATH}'] } },
            'gone',
            'plain',
            42,
            { integrations: {} }
          ],
          ignore: ['plain', 'vendor']
        }
      }
    })
    expect(adt.git.repositories).toEqual([
      { path: shop, integrations: [], restore: null },
      { path: tools, integrations: [], restore: null },
      { path: path.join(workspace, 'infra'), integrations: [], restore: { name: 'Clone', args: ['git', 'clone', 'git@example.dev:acme/infra.git', '%{ADT:PATH}'] } },
      { path: path.join(workspace, 'gone'), integrations: [], restore: null }
    ])
    expect(adt.git.ignore).toEqual([path.join(workspace, 'vendor')])
    expect(warnings).toEqual([
      `adt.git.repositories[3].path: ${path.join(workspace, 'gone')} does not exist, a restore command can bring it back.`,
      `adt.git.repositories[4].path: ${path.join(workspace, 'plain')} is not in a git repository.`,
      'adt.git.repositories[5]: must be a folder or { path, integrations, restore }.',
      'adt.git.repositories[6].path: must be a folder.',
      `adt.git.ignore[0]: ${path.join(workspace, 'plain')} is not in a git repository.`
    ])
  })

  it('reads the order and the groups of the repositories, a repository kept in its first group', async () => {
    const { adt, warnings } = await load({
      workspace,
      adt: {
        git: {
          sort: 'manual',
          order: ['shop', 'tools'],
          groups: [
            { name: 'Tools', repositories: ['tools', 'infra'] },
            { name: 'Tools', repositories: ['shop'] },
            { name: ' ', repositories: [] },
            { name: 'Services', repositories: ['shop', 'infra'] },
            'nope'
          ]
        }
      }
    })
    expect(adt.git).toMatchObject({ sort: 'manual', order: ['shop', 'tools'], groups: [{ name: 'Tools', repositories: ['tools', 'infra'] }, { name: 'Services', repositories: ['shop'] }] })
    expect(warnings).toEqual([
      'adt.git.groups[1].name: Tools names another group already.',
      'adt.git.groups[2]: must be { name, repositories }, a name that is not empty and a list of repositories.',
      'adt.git.groups[3].repositories: infra is in an earlier group already.',
      'adt.git.groups[4]: must be { name, repositories }, a name that is not empty and a list of repositories.'
    ])
    expect((await load({ workspace, adt: { git: { sort: 'date', order: 'shop', groups: {} } } })).warnings).toEqual([
      'adt.git.sort: must be config, name, manual.',
      'adt.git.order: must be a list.',
      'adt.git.groups: must be a list of { name, repositories }.'
    ])
  })

  it('reads the pull requests and issues of a repository under a key of its own, a web page refused', async () => {
    const shop = await makeRepository('shop')
    const { adt, warnings, integrationTokens } = await load({
      workspace,
      adt: {
        git: {
          repositories: [{
            path: 'shop',
            integrations: {
              pulls: { name: 'Pull requests', type: 'pullRequests', url: 'https://github.com/acme/shop', token: 'secret' },
              docs: { name: 'Docs', url: 'https://docs.example.dev' }
            }
          }]
        }
      }
    })
    expect(adt.git.repositories[0].integrations).toEqual([expect.objectContaining({ slug: 'pulls', type: 'pullRequests', url: 'https://github.com/acme/shop' })])
    expect(adt.git.repositories[0].integrations[0].mcpTarget?.path).toEqual(['adt', 'git', 'repositories', '0', 'integrations', 'pulls', 'mcp'])
    expect(integrationTokens).toEqual({ [`git:${shop}:pulls`]: 'secret' })
    expect(warnings).toEqual(['adt.git.repositories[0].integrations.docs.type: must be pullRequests or issues.'])
  })

  it('warns about a relative folder without workspace and a setting of the wrong shape', async () => {
    expect((await load({ adt: { git: { repositories: ['shop'], ignore: 'vendor' } } })).warnings).toEqual([
      'adt.git.repositories[0].path: is relative to the workspace, which is not declared (workspace: <folder>).',
      'adt.git.ignore: must be a list of folders.'
    ])
    expect((await load({ adt: { git: { repositories: 'shop' } } })).warnings).toEqual(['adt.git.repositories: must be a list of folders or { path, integrations, restore }.'])
    expect((await load({ adt: { git: true } })).warnings).toEqual(['adt.git: must be a map of repositories, ignore, list, conflictPrompt, sort, order and groups.'])
  })

  it('reads whether the list of the Git page shows a repository, a project inheriting from its section, nothing being said by default', async () => {
    const silent = await load(sectionConfig({ api: directory('api') }))
    expect([silent.adt.git.list, silent.projects.main.gitList, silent.projects.main.directories.api.gitList]).toEqual([null, null, null])

    const said = await load({ ...sectionConfig({ api: directory('api'), web: directory('web', { gitList: false }) }, { gitList: true }), adt: { git: { list: false } } })
    expect([said.adt.git.list, said.projects.main.gitList, said.projects.main.directories.api.gitList, said.projects.main.directories.web.gitList]).toEqual([false, true, true, false])

    const wrong = await loadApi({ gitList: 'no' })
    expect(apiOf(wrong).gitList).toBeNull()
    expect(wrong.warnings).toEqual(['projects[main].directories[api].gitList: must be true or false.'])
  })

  it('takes the prompt of the agent resolving conflicts, the default one when it is missing or not a text', async () => {
    expect((await load({})).adt.git.conflictPrompt).toBe(DEFAULT_CONFLICT_PROMPT)
    expect((await load({ adt: { git: { conflictPrompt: 'Fix %{ADT:FILES}' } } })).adt.git.conflictPrompt).toBe('Fix %{ADT:FILES}')
    const wrong = await load({ adt: { git: { conflictPrompt: 3 } } })
    expect(wrong.adt.git.conflictPrompt).toBe(DEFAULT_CONFLICT_PROMPT)
    expect(wrong.warnings).toEqual(['adt.git.conflictPrompt: must be a text that is not empty.'])
  })

  it('shows the repositories of a section and of its projects unless git: false, a project inheriting from its section', async () => {
    const shown = await load(sectionConfig({ api: directory('api'), web: directory('web', { git: false }) }))
    expect(shown.projects.main.git).toBe(true)
    expect([shown.projects.main.directories.api.git, shown.projects.main.directories.web.git]).toEqual([true, false])

    const hidden = await load(sectionConfig({ api: directory('api'), web: directory('web', { git: true }) }, { git: false }))
    expect(hidden.projects.main.git).toBe(false)
    expect([hidden.projects.main.directories.api.git, hidden.projects.main.directories.web.git]).toEqual([false, true])

    const wrong = await loadApi({ git: 'no' })
    expect(apiOf(wrong).git).toBe(true)
    expect(wrong.warnings).toEqual(['projects[main].directories[api].git: must be true or false.'])
  })
})

describe('sidebar sections', () => {
  /**
   * Reads two sections, `web` named Zeta then `api` named Alpha, ordered by the sidebar settings.
   * @param sidebar - The raw `adt.sidebar`.
   * @returns The configuration once read.
   */
  async function loadSections (sidebar: Record<string, unknown>): Promise<DevtoolConfigure> {
    return load({
      adt: { sidebar },
      projects: {
        web: { name: 'Zeta', path: path.join(workspace, 'web'), directories: { app: { name: 'App', path: '.' } } },
        api: { name: 'Alpha', path: path.join(workspace, 'api'), directories: { app: { name: 'App', path: '.' } } }
      }
    })
  }

  it('keeps the order of the configuration by default', async () => {
    const { adt, warnings } = await loadSections({})
    expect(warnings).toEqual([])
    expect(adt.sidebar.sections).toEqual(['web', 'api'])
  })

  it('orders the sections by name', async () => {
    expect((await loadSections({ sort: 'name' })).adt.sidebar.sections).toEqual(['api', 'web'])
  })

  it('orders the sections by hand, warning about keys naming nothing', async () => {
    const { adt, warnings } = await loadSections({ sort: 'manual', order: ['ghost', 'api'] })
    expect(adt.sidebar.sections).toEqual(['api', 'web'])
    expect(warnings).toEqual(['adt.sidebar.order: ghost names nothing here.'])
  })
})

describe('sidebar integrations', () => {
  const integrations = {
    mail: { name: 'Mail', url: 'https://mail.example.dev' },
    docs: { name: 'Docs', url: 'https://docs.example.dev' },
    wiki: { name: 'Wiki', url: 'https://wiki.example.dev' }
  }

  it('reads the integrations of the configuration shown as icons and as rows, leaving the others out of the sidebar', async () => {
    const { adt, warnings, integrations: read } = await load({ adt: { sidebar: { icons: ['integration:docs', 'integration:mail'], lines: ['integration:wiki'] } }, integrations })
    expect(warnings).toEqual([])
    expect(adt.sidebar.icons).toEqual([{ type: 'integration', slug: 'docs', index: 0 }, { type: 'integration', slug: 'mail', index: 0 }])
    expect(adt.sidebar.lines).toEqual([{ type: 'integration', slug: 'wiki', index: 0 }])
    expect(read.map(integration => integration.slug)).toEqual(['mail', 'docs', 'wiki'])
  })

  it('shows no integration of the configuration in the sidebar when none is listed', async () => {
    const { adt, integrations: read } = await load({ integrations })
    expect(adt.sidebar).toMatchObject({ icons: [], lines: [] })
    expect(read).toHaveLength(3)
  })

  it('warns about entries naming no integration of the configuration', async () => {
    const { adt, warnings } = await load({ adt: { sidebar: { icons: ['integration:ghost', 'command:dev', 5], lines: 'integration:mail' } }, integrations })
    expect(adt.sidebar).toMatchObject({ icons: [], lines: [] })
    expect(warnings).toEqual([
      'adt.sidebar.icons[0]: integration:ghost names no integration of the configuration.',
      'adt.sidebar.icons[1]: command:dev names no integration of the configuration.',
      'adt.sidebar.icons[2]: must be <type>:<slug>.',
      'adt.sidebar.lines: must be a list of <type>:<slug>.'
    ])
  })
})

describe('adt.agents', () => {
  it('reads agents run in a terminal or opened by a link', async () => {
    const configure = await load({
      adt: {
        agents: {
          'claude-code': { name: 'Claude Code', icon: 'simple-icons:claude', args: ['claude', '%{ADT:PROMPT}', 3] },
          'claude-desktop': { name: 'Claude Desktop', url: 'claude://code/new?q=%{ADT:PROMPT}', env: { MODE: 'fast' } }
        }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(configure.adt.agents).toEqual([
      { slug: 'claude-code', name: 'Claude Code', icon: 'simple-icons:claude', args: ['claude', '%{ADT:PROMPT}', '3'], url: null, env: {} },
      { slug: 'claude-desktop', name: 'Claude Desktop', icon: 'lucide:bot', args: null, url: 'claude://code/new?q=%{ADT:PROMPT}', env: { MODE: 'fast' } }
    ])
    expect(configure.automations).toEqual({})
    expect(configure.getForClient('1.0.0').agents).toBe(configure.adt.agents)
  })

  it('keeps the automation of an agent', async () => {
    const configure = await load({ adt: { agents: { codex: { name: 'Codex', args: ['codex'], env: { TOKEN: '{{ op://vault/codex/token }}' }, opAccount: 'team.example.dev' } } } })
    expect(configure.automations[agentAutomationKey('codex')]).toEqual({ unless: null, opAccount: 'team.example.dev', answers: [] })
  })

  it('warns about invalid agents', async () => {
    const configure = await load({
      adt: {
        agents: {
          'bad slug': { name: 'Bad', args: ['x'] },
          'unnamed': { args: ['x'] },
          'icon': { name: 'Icon', icon: 5, args: ['x'] },
          'both': { name: 'Both', args: ['x'], url: 'https://agent.example.dev' },
          'none': { name: 'None' },
          'empty': { name: 'Empty', args: [] },
          'link': { name: 'Link', url: 5 }
        }
      }
    })
    expect(configure.adt.agents).toEqual([])
    expect(configure.warnings).toEqual([
      'adt.agents.bad slug: is not a slug (a-z0-9-/_.).',
      'adt.agents.unnamed.name: is not a string.',
      'adt.agents.icon.icon: is not a string.',
      'adt.agents.both: needs either args, run in a terminal, or url, opened by the interface.',
      'adt.agents.none: needs either args, run in a terminal, or url, opened by the interface.',
      'adt.agents.empty.args: must be a non-empty array of strings or numbers.',
      'adt.agents.link.url: is not a string.'
    ])
  })

  it('warns about agents that are not a map', async () => {
    const configure = await load({ adt: { agents: ['claude'] } })
    expect(configure.adt.agents).toEqual([])
    expect(configure.warnings).toEqual(['adt.agents: must be a map of agents.'])
  })
})

describe('adt.agentActions', () => {
  it('warns that adt.agentPrompts is replaced by adt.agentActions', async () => {
    expect((await load({ adt: { agentPrompts: { pullRequests: { review: 'Review' } } } })).warnings).toEqual(['adt.agentPrompts: is replaced by adt.agentActions.'])
  })

  it('warns about actions that are not a map, unknown kinds and kinds that are not maps', async () => {
    expect((await load({ adt: { agentActions: 'review' } })).warnings).toEqual(['adt.agentActions: must be a map of actions by kind of integration.'])
    expect((await load({ adt: { agentActions: { merges: {}, issues: true } } })).warnings).toEqual([
      'adt.agentActions.merges: is not a kind of integration, expected pullRequests or issues.',
      'adt.agentActions.issues: must be a map of actions.'
    ])
  })
})

describe('adt.mcp', () => {
  it('reads the switches, timeout and terminals of the server', async () => {
    const { adt, warnings } = await load({ adt: { mcp: { enabled: true, notifications: false, skills: false, timeout: 30, ownTerminals: 'ask' } } })
    expect(warnings).toEqual([])
    expect(adt.mcp).toMatchObject({ enabled: true, notifications: false, skills: false, timeout: 30, ownTerminals: 'ask' })
  })

  it('serves the skills of the devtool by default', async () => {
    expect((await load({ adt: { mcp: { enabled: true } } })).adt.mcp.skills).toBe(true)
  })

  it('notifies the requests of agents as the devtool notifies by default', async () => {
    expect((await load({ adt: { notifications: false } })).adt.mcp.notifications).toBe(false)
  })

  it('warns about invalid switches, timeout and terminals', async () => {
    const { adt, warnings } = await load({ adt: { mcp: { enabled: 'yes', notifications: 1, timeout: 0, ownTerminals: 'never' } } })
    expect(adt.mcp).toMatchObject({ enabled: false, notifications: true, timeout: 120, ownTerminals: 'allow' })
    expect(warnings).toEqual([
      'adt.mcp.enabled: is not a boolean.',
      'adt.mcp.notifications: is not a boolean.',
      'adt.mcp.timeout: must be a positive number of seconds.',
      'adt.mcp.ownTerminals: must be allow or ask.'
    ])
  })

  it('applies the default rules to every category, each refining them', async () => {
    const { adt, warnings } = await load({ adt: { mcp: { default: 'deny', commands: { run: 'allow' } } } })
    expect(warnings).toEqual([])
    expect(adt.mcp.default).toEqual(rulesOf('deny', 'adt.mcp.default'))
    expect(adt.mcp.terminals).toEqual(rulesOf('deny', 'adt.mcp.default'))
    expect(adt.mcp.environment).toEqual(rulesOf('deny', 'adt.mcp.default'))
    expect(adt.mcp.commands).toEqual({ ...rulesOf('deny', 'adt.mcp.default'), run: { level: 'allow', from: 'adt.mcp.commands' } })
  })

  it('accepts the keys level for files only', async () => {
    const configure = await load({ adt: { mcp: { default: 'keys', files: 'keys' } } })
    expect(configure.warnings).toEqual(['adt.mcp.default: keys is for the settings of files only.'])
    expect(configure.adt.mcp.files.read).toEqual({ level: 'keys', from: 'adt.mcp.files' })
    expect(configure.adt.mcp.files.write).toEqual({ level: 'keys', from: 'adt.mcp.files' })
    expect(configure.adt.mcp.files.run).toEqual({ level: 'ask', from: 'default' })
  })

  it('warns about unknown actions and levels', async () => {
    const { warnings } = await load({ adt: { mcp: { scripts: { fly: 'allow', run: 'maybe' }, devtool: 5 } } })
    expect(warnings).toEqual([
      'adt.mcp.scripts: fly is not an action (read, run, input, control, write).',
      'adt.mcp.scripts: run must be one of allow, ask, deny.',
      'adt.mcp.devtool: must be one of allow, keys, ask, deny, or levels by action (read, run, input, control, write).'
    ])
  })

  it('reads the levels and patterns of clients and shell commands', async () => {
    const { adt, warnings } = await load({ adt: { mcp: { clients: { level: 'keys', allow: ['claude*'] }, shell: { level: 'allow', allow: ['git *'], deny: 'rm' } } } })
    expect(adt.mcp.clients).toEqual({ level: 'ask', allow: ['claude*'], deny: [] })
    expect(adt.mcp.shell).toEqual({ level: 'allow', allow: ['git *'], deny: [] })
    expect(warnings).toEqual(['adt.mcp.clients.level: must be allow, ask or deny.', 'adt.mcp.shell.deny: must be an array of patterns.'])
  })

  it('reads the rules of the environment and of its items', async () => {
    const { adt, warnings } = await load({
      environment: {
        mcp: 'deny',
        files: ['shared/app.yml', { path: 'db.yml', mcp: 'allow' }, { mcp: 'allow' }],
        databases: [{ path: 'main', mcp: 'keys' }],
        buckets: 'assets'
      }
    })
    expect(adt.mcp.environment).toEqual(rulesOf('deny', 'environment'))
    expect(adt.mcp.environmentItems).toEqual([
      { path: 'shared/app.yml', kind: 'file', rules: rulesOf('deny', 'environment'), target: { path: ['environment', 'files', '0', 'mcp'], declaredIn: null } },
      { path: 'db.yml', kind: 'file', rules: rulesOf('allow', 'environment.files.1'), target: { path: ['environment', 'files', '1', 'mcp'], declaredIn: null } },
      { path: 'main', kind: 'database', rules: rulesOf('deny', 'environment'), target: { path: ['environment', 'databases', '0', 'mcp'], declaredIn: null } }
    ])
    expect(warnings).toEqual(['environment.databases.0.mcp: keys is for the settings of files only.'])
  })
})

describe('loadBalancers', () => {
  it('reads a certificate under its domain', async () => {
    const configure = await load({ loadBalancers: { 'example.dev': { crt: 'certs/example.dev.crt', key: 'certs/example.dev.key' } } })
    expect(configure.warnings).toEqual([])
    expect(configure.loadBalancers).toEqual({
      '.example.dev': {
        crt: 'certs/example.dev.crt',
        key: 'certs/example.dev.key',
        warn: 30,
        acme: null,
        mcp: configure.adt.mcp.certificates,
        mcpTarget: { path: ['loadBalancers', 'example.dev', 'mcp'], declaredIn: null }
      }
    })
  })

  it('keeps a domain already starting with a dot and its warning delay', async () => {
    const configure = await load({ loadBalancers: { '.example.dev': { crt: 'a.crt', key: 'a.key', warn: 10 } } })
    expect(Object.keys(configure.loadBalancers)).toEqual(['.example.dev'])
    expect(configure.loadBalancers['.example.dev'].warn).toBe(10)
  })

  it('warns about invalid names, files and warning delays', async () => {
    const configure = await load({
      loadBalancers: {
        'bad host': { crt: 'a.crt', key: 'a.key' },
        'no-crt.example.dev': { key: 'a.key' },
        'no-key.example.dev': { crt: 'a.crt', key: 5 },
        'warn.example.dev': { crt: 'a.crt', key: 'a.key', warn: 0 }
      }
    })
    expect(Object.keys(configure.loadBalancers)).toEqual(['.warn.example.dev'])
    expect(configure.loadBalancers['.warn.example.dev'].warn).toBe(30)
    expect(configure.warnings).toEqual([
      'loadBalancers[bad host]: is not a slug (a-z0-9-/_.).',
      'loadBalancers[no-crt.example.dev].crt: is not a string.',
      'loadBalancers[no-key.example.dev].key: is not a string.',
      'loadBalancers[warn.example.dev].warn: must be a positive number of days.'
    ])
  })

  it('reads the MCP rules of a certificate over those of certificates', async () => {
    const configure = await load({ adt: { mcp: { certificates: { read: 'deny' } } }, loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key', mcp: { run: 'allow' } } } })
    expect(configure.loadBalancers['.example.dev'].mcp).toMatchObject({
      read: { level: 'deny', from: 'adt.mcp.certificates' },
      run: { level: 'allow', from: 'loadBalancers.example.dev' },
      write: { level: 'ask', from: 'default' }
    })
  })

  it('reads a renewal by lego, leaving out the options the devtool sets', async () => {
    const configure = await load({
      loadBalancers: {
        'example.dev': {
          crt: 'a.crt',
          key: 'a.key',
          acme: {
            trigger: 'both',
            before: 20,
            env: { TOKEN: '{{ op://vault/dns/token }}' },
            lego: { 'domains': ['example.dev', '*.example.dev'], 'email': 'certs@example.dev', 'path': '/tmp', 'accept-tos': true, 'dns': { name: 'x' } }
          }
        }
      }
    })
    expect(configure.loadBalancers['.example.dev'].acme).toEqual({
      trigger: 'both',
      before: 20,
      env: { TOKEN: '{{ op://vault/dns/token }}' },
      lego: { domains: ['example.dev', '*.example.dev'], email: 'certs@example.dev' },
      command: null
    })
    expect(configure.warnings).toEqual([
      'loadBalancers[example.dev].acme.lego.path: is set by the devtool.',
      'loadBalancers[example.dev].acme.lego.accept-tos: is set by the devtool.',
      'loadBalancers[example.dev].acme.lego.dns: must be a string, a number, a boolean or a list of strings or numbers.'
    ])
    expect(configure.automations[certificateAutomationKey('example.dev')]).toEqual({ unless: null, opAccount: null, answers: [] })
  })

  it('reads a renewal by a command with the default trigger and delay', async () => {
    const configure = await load({ loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key', acme: { command: ['./renew.sh', '%{ADT:CRT}', 1] } } } })
    expect(configure.warnings).toEqual([])
    expect(configure.loadBalancers['.example.dev'].acme).toEqual({ trigger: 'button', before: 30, env: {}, lego: null, command: ['./renew.sh', '%{ADT:CRT}', '1'] })
    expect(configure.automations).toEqual({})
  })

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ['PEM texts', { crt: '-----BEGIN CERTIFICATE-----', key: 'a.key' }, { lego: {} }, 'acme: needs crt and key to be files, not PEM texts.'],
    ['both tools', { crt: 'a.crt', key: 'a.key' }, { lego: {}, command: ['x'] }, 'acme: needs either lego or command.'],
    ['no tool', { crt: 'a.crt', key: 'a.key' }, {}, 'acme: needs either lego or command.'],
    ['an unknown trigger', { crt: 'a.crt', key: 'a.key' }, { lego: {}, trigger: 'never' }, 'acme.trigger: must be button, auto or both.'],
    ['a delay that is not positive', { crt: 'a.crt', key: 'a.key' }, { lego: {}, before: 0 }, 'acme.before: must be a positive number of days.'],
    ['an empty command', { crt: 'a.crt', key: 'a.key' }, { command: [] }, 'acme.command: must be a non-empty array of strings or numbers.']
  ])('refuses a renewal with %s', async (_label, files, acme, warning) => {
    const configure = await load({ loadBalancers: { 'example.dev': { ...files, acme } } })
    expect(configure.loadBalancers['.example.dev'].acme).toBeNull()
    expect(configure.warnings).toEqual([`loadBalancers[example.dev].${warning}`])
  })

  it('shows the certificates to the interfaces by name', async () => {
    const configure = await load({ loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key' } } })
    const client = configure.getForClient('1.0.0')
    expect(client.loadBalancers).toEqual(['.example.dev'])
    expect(client.mcp.certificatesByName).toEqual({
      'example.dev': { rules: configure.loadBalancers['.example.dev'].mcp, target: { path: ['loadBalancers', 'example.dev', 'mcp'], declaredIn: null } }
    })
  })

  it('tells the interfaces how the load balancer is reached', async () => {
    const secure = await load({ adt: { ports: { loadBalancer: 8443 } }, loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key' } } })
    expect(secure.getForClient('1.0.0').loadBalancer).toEqual({ port: 8443, secure: true })
    const plain = await load({ adt: { ports: { loadBalancer: 8080 } } })
    expect(plain.getForClient('1.0.0').loadBalancer).toEqual({ port: 8080, secure: false })
    const proxied = await load({ adt: { ports: { loadBalancer: 6731, public: 443 } }, loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key' } } })
    expect(proxied.getForClient('1.0.0').loadBalancer).toEqual({ port: 443, secure: true })
  })
})

describe('passthrough', () => {
  it('reads the hosts forwarded untouched, in lowercase', async () => {
    const configure = await load({ passthrough: [{ hosts: ['Example.dev', '*.example.dev'], target: '127.0.0.1:8443', access: 'network' }, { hosts: ['web.example.dev'], target: 'localhost:9443' }] })
    expect(configure.warnings).toEqual([])
    expect(configure.passthrough).toEqual([
      { hosts: ['example.dev', '*.example.dev'], host: '127.0.0.1', port: 8443, access: 'network' },
      { hosts: ['web.example.dev'], host: 'localhost', port: 9443, access: 'local' }
    ])
  })

  it('warns about a setting that is not a list', async () => {
    const configure = await load({ passthrough: { hosts: ['example.dev'] } })
    expect(configure.passthrough).toEqual([])
    expect(configure.warnings).toEqual(['passthrough: must be an array.'])
  })

  it('warns about invalid hosts, targets and access', async () => {
    const configure = await load({
      passthrough: [
        { hosts: ['bad host'], target: '127.0.0.1:8443' },
        { hosts: [], target: '127.0.0.1:8443' },
        { hosts: ['example.dev'], target: '127.0.0.1' },
        { hosts: ['example.dev'], target: '127.0.0.1:8443', access: 'world' },
        { hosts: ['example.dev'], target: '127.0.0.1:0' },
        { hosts: ['example.dev'], target: '127.0.0.1:65536' }
      ]
    })
    expect(configure.passthrough).toEqual([{ hosts: ['example.dev'], host: '127.0.0.1', port: 8443, access: 'local' }])
    expect(configure.warnings).toEqual([
      'passthrough[0].hosts: must be host names or *.<domain>.',
      'passthrough[1].hosts: must be host names or *.<domain>.',
      'passthrough[2].target: must be <host>:<port>, the port between 1 and 65535.',
      'passthrough[3].access: must be local or network, local is used.',
      'passthrough[4].target: must be <host>:<port>, the port between 1 and 65535.',
      'passthrough[5].target: must be <host>:<port>, the port between 1 and 65535.'
    ])
  })
})

describe('auth', () => {
  it('reads the identity provider without warnings', async () => {
    const configure = await load({ auth: { type: 'openid', name: 'My SSO', issuer: 'https://auth.example.dev/', clientId: 'devtool' } })
    expect(configure.warnings).toEqual([])
    expect(configure.auth).toMatchObject({ type: 'openid', name: 'My SSO', issuer: 'https://auth.example.dev', clientId: 'devtool', callbackPort: 6732 })
  })

  it('has no identity provider without auth section', async () => {
    expect((await load({})).auth).toBeNull()
  })

  it('warns about the former cdn section, a cdn backend without identity provider and invalid backends', async () => {
    expect((await load({ cdn: { url: 'https://cdn.example.dev' } })).warnings).toEqual(['cdn: is replaced by a backend of the environment: environment.backends.<name> { type: cdn, url }.'])
    expect((await load({ environment: { backends: { team: { type: 'cdn', url: 'https://cdn.example.dev' } } } })).warnings).toEqual([
      'environment.backends.team: a cdn backend needs an auth section, signing the developers in.'
    ])
    expect((await load({ environment: { backends: { team: { type: 'ftp' }, nas: { type: 'sftp', host: 'nas.example.dev' } } } })).warnings).toEqual([
      'environment.backends.team.type: must be one of cdn, s3, sftp, git, scripts.',
      'environment.backends.nas.username: must name the user on the SFTP server.'
    ])
  })

  it('warns about an unknown provider and incomplete settings', async () => {
    expect((await load({ auth: { type: 'saml' } })).warnings).toEqual(['auth.type: must be one of openid.'])
    const configure = await load({ auth: { issuer: 'https://auth.example.dev', callbackPort: 0 } })
    expect(configure.auth).toBeNull()
    expect(configure.warnings).toEqual([
      'auth.clientId: must be the client of the devtool at the issuer.',
      'auth.callbackPort: must be a port between 1 and 65535, 6732 is used.'
    ])
  })
})

describe('dns', () => {
  it('reads the records, port and access', async () => {
    const configure = await load({
      dns: {
        port: '5353',
        access: 'network',
        records: {
          dev: { names: ['Example.dev', '*.example.dev'], address: 'auto' },
          lan: { names: ['lan.example.dev'], address: '192.168.1.20' }
        }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(configure.dns).toEqual({
      port: 5353,
      access: 'network',
      records: [
        { names: ['example.dev', '*.example.dev'], address: 'auto' },
        { names: ['lan.example.dev'], address: '192.168.1.20' }
      ],
      upstream: null
    })
  })

  it('gives no DNS when it is disabled', async () => {
    const configure = await load({ dns: { enabled: false, records: { dev: { names: ['example.dev'], address: 'auto' } } } })
    expect(configure.dns).toBeNull()
    expect(configure.warnings).toEqual([])
  })

  it('reads the upstream server, port 53 by default', async () => {
    const records = { dev: { names: ['example.dev'], address: 'auto' } }
    expect((await load({ dns: { upstream: '127.0.0.1:5353', records } })).dns?.upstream).toEqual({ host: '127.0.0.1', port: 5353 })
    expect((await load({ dns: { upstream: 'dns.example.dev', records } })).dns?.upstream).toEqual({ host: 'dns.example.dev', port: 53 })
    expect((await load({ dns: { upstream: '[::1]:5354', records } })).dns?.upstream).toEqual({ host: '::1', port: 5354 })
  })

  it('warns about an invalid upstream server, or one that is this DNS itself', async () => {
    const records = { dev: { names: ['example.dev'], address: 'auto' } }
    const invalid = await load({ dns: { upstream: 'not a host:99999', records } })
    expect(invalid.dns?.upstream).toBeNull()
    expect(invalid.warnings).toEqual(['dns.upstream: must be <host>[:<port>], such as 127.0.0.1:5353.'])

    const itself = await load({ dns: { port: 5353, upstream: 'localhost:5353', records } })
    expect(itself.dns?.upstream).toBeNull()
    expect(itself.warnings).toEqual(['dns.upstream: is this DNS itself: give the address of another DNS server.'])
  })

  it('listens on port 53 for this machine by default', async () => {
    const configure = await load({ dns: { records: { dev: { names: ['example.dev'], address: '127.0.0.1' } } } })
    expect(configure.dns).toMatchObject({ port: 53, access: 'local' })
  })

  it('warns about invalid records and gives no DNS without a valid one', async () => {
    const configure = await load({ dns: { records: { names: { names: ['bad name'], address: 'auto' }, address: { names: ['example.dev'], address: '::1' }, missing: {} } } })
    expect(configure.dns).toBeNull()
    expect(configure.warnings).toEqual([
      'dns.records[names].names: must be host names or *.<domain>.',
      'dns.records[address].address: must be an IPv4 address or auto.',
      'dns.records[missing].names: must be host names or *.<domain>.'
    ])
  })

  it('warns about an invalid port', async () => {
    const configure = await load({ dns: { port: 70000, records: { dev: { names: ['example.dev'], address: 'auto' } } } })
    expect(configure.dns).toBeNull()
    expect(configure.warnings).toEqual(['dns.port: must be a port number.'])
  })
})

describe('integrations', () => {
  it('reads web integrations in the order they are declared', async () => {
    const configure = await load({
      integrations: {
        mail: { name: 'Mail', url: 'https://mail.example.dev' },
        docs: { name: 'Docs', type: 'web', icon: 'mdi:book', url: 'http://docs.example.dev/path', embed: false, rightSidebar: false }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(configure.integrations).toEqual([
      { slug: 'mail', name: 'Mail', type: 'web', icon: 'lucide:app-window', url: 'https://mail.example.dev', embed: true, rightSidebar: true, provider: null, filters: [], agentActions: [], badge: false, refresh: 0, mcp: null, mcpTarget: null },
      { slug: 'docs', name: 'Docs', type: 'web', icon: 'mdi:book', url: 'http://docs.example.dev/path', embed: false, rightSidebar: false, provider: null, filters: [], agentActions: [], badge: false, refresh: 0, mcp: null, mcpTarget: null }
    ])
    expect(configure.getForClient('1.0.0').integrations).toBe(configure.integrations)
  })

  it('warns about integrations that are not a map', async () => {
    const configure = await load({ integrations: [{ name: 'Mail' }] })
    expect(configure.integrations).toEqual([])
    expect(configure.warnings).toEqual(['integrations: must be a map of integrations.'])
  })

  it('warns about invalid slugs, names, types, icons, URLs and embedding', async () => {
    const configure = await load({
      integrations: {
        'bad slug': { name: 'Bad', url: 'https://bad.example.dev' },
        'unnamed': { url: 'https://unnamed.example.dev' },
        'chat': { name: 'Chat', type: 'chat', url: 'https://chat.example.dev' },
        'icon': { name: 'Icon', icon: 5, url: 'https://icon.example.dev' },
        'ftp': { name: 'FTP', url: 'ftp://files.example.dev' },
        'nourl': { name: 'No URL' },
        'embed': { name: 'Embed', url: 'https://embed.example.dev', embed: 'yes' },
        'wide': { name: 'Wide', url: 'https://wide.example.dev', rightSidebar: 'no' }
      }
    })
    expect(configure.integrations).toEqual([])
    expect(configure.warnings).toEqual([
      'integrations.bad slug: is not a slug (a-z0-9-/_.).',
      'integrations.unnamed.name: is not a string.',
      'integrations.chat.type: must be web or pullRequests or issues.',
      'integrations.icon.icon: is not a string.',
      'integrations.ftp.url: must be an http or https URL.',
      'integrations.nourl.url: must be an http or https URL.',
      'integrations.embed.embed: must be true or false.',
      'integrations.wide.rightSidebar: must be true or false.'
    ])
  })

  it('refuses pull requests and issues at the root', async () => {
    const configure = await load({ integrations: { pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' } } })
    expect(configure.integrations).toEqual([])
    expect(configure.warnings).toEqual(['integrations.pulls.type: pullRequests needs a section or a project, whose folder the agents work in.'])
  })
})

describe('pull requests and issues', () => {
  /**
   * Reads a section declaring integrations.
   * @param integrations - The raw integrations of the section.
   * @param root - The other settings of the configuration.
   * @returns The configuration once read.
   */
  async function loadIntegrations (integrations: Record<string, unknown>, root: Record<string, unknown> = {}): Promise<DevtoolConfigure> {
    return loadApi({}, { integrations }, root)
  }

  it('reads the pull requests of a GitHub repository with the default settings', async () => {
    const configure = await loadIntegrations({ pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api.git' } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations).toEqual([{
      slug: 'pulls',
      name: 'Pulls',
      type: 'pullRequests',
      icon: 'lucide:git-pull-request',
      url: 'https://github.com/example/api',
      embed: false,
      rightSidebar: true,
      provider: { name: 'github', label: 'GitHub' },
      filters: DEFAULT_FORGE_FILTERS.pullRequests,
      agentActions: [],
      badge: true,
      refresh: 5,
      mcp: configure.adt.mcp.integrations,
      mcpTarget: { path: ['sections', 'main', 'integrations', 'pulls', 'mcp'], declaredIn: null }
    }])
    expect(configure.integrationTokens).toEqual({})
  })

  it('refines the rules of agents from adt.mcp.integrations through the section to the integration', async () => {
    const configure = await loadIntegrations(
      { pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' }, issues: { name: 'Issues', type: 'issues', url: 'https://github.com/example/api', mcp: 'deny' } },
      { adt: { mcp: { integrations: { read: 'ask' } } } }
    )
    expect(configure.warnings).toEqual([])
    const [pulls, issues] = configure.projects.main.integrations
    expect(pulls.mcp?.read).toEqual({ level: 'ask', from: 'adt.mcp.integrations' })
    expect(issues.mcp?.read).toEqual({ level: 'deny', from: 'sections.main.integrations.issues' })
    expect(configure.findMcpTarget(['sections', 'main', 'integrations', 'issues', 'mcp'])).toEqual(issues.mcpTarget)
  })

  it('reads the issues of a GitLab repository from an SSH remote with the actions of agents', async () => {
    const configure = await loadIntegrations({ issues: { name: 'Issues', type: 'issues', icon: 'mdi:bug', url: 'git@gitlab.com:example/api.git', agentActions: true, badge: false, refresh: 0 } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations[0]).toMatchObject({
      type: 'issues',
      icon: 'mdi:bug',
      url: 'https://gitlab.com/example/api',
      provider: { name: 'gitlab', label: 'GitLab' },
      filters: DEFAULT_FORGE_FILTERS.issues,
      agentActions: DEFAULT_AGENT_ACTIONS.issues,
      badge: false,
      refresh: 0
    })
  })

  it('uses the declared provider for a host it cannot guess', async () => {
    const configure = await loadIntegrations({ pulls: { name: 'Pulls', type: 'pullRequests', provider: 'gitlab', url: 'https://git.example.dev/team/api' } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations[0]).toMatchObject({ url: 'https://git.example.dev/team/api', provider: { name: 'gitlab', label: 'GitLab' } })
  })

  it('reads declared filters in order, with their name, badge and criteria, open items by default', async () => {
    const configure = await loadIntegrations({
      pulls: {
        name: 'Pulls',
        type: 'pullRequests',
        url: 'https://github.com/example/api',
        filters: {
          'to-review': { name: 'To review', labels: ['code::to-review'], reviewer: true, badge: true },
          'merged': { name: 'Merged', state: 'merged' },
          'done': { name: 'Done', state: ['merged', 'closed', 'merged'], author: false, assignee: true, draft: false }
        }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations[0].filters).toEqual([
      { slug: 'to-review', name: 'To review', badge: true, criteria: { ...OPEN_ITEMS, labels: ['code::to-review'], reviewer: true } },
      { slug: 'merged', name: 'Merged', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged'] } },
      { slug: 'done', name: 'Done', badge: false, criteria: { ...OPEN_ITEMS, states: ['merged', 'closed'], author: false, assignee: true, draft: false } }
    ])
  })

  it('leaves out invalid filters with a warning, keeping the others', async () => {
    const configure = await loadIntegrations({
      pulls: {
        name: 'Pulls',
        type: 'pullRequests',
        url: 'https://github.com/example/api',
        filters: {
          'open': { name: 'Open' },
          'bad slug': { name: 'Bad' },
          'text': 'Open',
          'nameless': { badge: true },
          'blank': { name: ' ' },
          'badge': { name: 'Badge', badge: 'yes' },
          'state': { name: 'State', state: 'draft' },
          'states': { name: 'States', state: [] },
          'labels': { name: 'Labels', labels: 'bug' },
          'blank-label': { name: 'Blank label', labels: ['bug', ''] },
          'mine': { name: 'Mine', author: 'me' },
          'typo': { name: 'Typo', lables: ['bug'] }
        }
      }
    })
    const setting = 'projects[main].integrations.pulls.filters'
    expect(configure.projects.main.integrations[0].filters.map(filter => filter.slug)).toEqual(['open'])
    expect(configure.warnings).toEqual([
      `${setting}.bad slug: is not a slug (a-z0-9-/_.).`,
      `${setting}.text: must be a map of a name, badge and criteria.`,
      `${setting}.nameless.name: is not a string.`,
      `${setting}.blank.name: is empty.`,
      `${setting}.badge.badge: must be true or false.`,
      `${setting}.state.state: must be open, closed, merged or a list of them.`,
      `${setting}.states.state: must be open, closed, merged or a list of them.`,
      `${setting}.labels.labels: must be a list of labels.`,
      `${setting}.blank-label.labels: must be a list of labels.`,
      `${setting}.mine.author: must be true or false.`,
      `${setting}.typo.lables: is not a criterion, expected state, labels, author, reviewer, assignee, draft.`
    ])
  })

  it('refuses the criteria of pull requests on issues', async () => {
    const configure = await loadIntegrations({
      issues: {
        name: 'Issues',
        type: 'issues',
        url: 'https://github.com/example/api',
        filters: { open: { name: 'Open' }, merged: { name: 'Merged', state: 'merged' }, draft: { name: 'Draft', draft: true }, review: { name: 'Review', reviewer: true }, typo: { name: 'Typo', asignee: true } }
      }
    })
    const setting = 'projects[main].integrations.issues.filters'
    expect(configure.projects.main.integrations[0].filters.map(filter => filter.slug)).toEqual(['open'])
    expect(configure.warnings).toEqual([
      `${setting}.merged.state: must be open, closed or a list of them.`,
      `${setting}.draft.draft: only applies to pull requests.`,
      `${setting}.review.reviewer: only applies to pull requests.`,
      `${setting}.typo.asignee: is not a criterion, expected state, labels, author, assignee.`
    ])
  })

  it('shows the default filters when the filters are not a map or hold no valid filter', async () => {
    const pulls = { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' }
    const configure = await loadIntegrations({ list: { ...pulls, filters: ['open'] }, empty: { ...pulls, filters: {} }, invalid: { ...pulls, filters: { open: { name: 5 } } } })
    expect(configure.projects.main.integrations.map(integration => integration.filters)).toEqual([DEFAULT_FORGE_FILTERS.pullRequests, DEFAULT_FORGE_FILTERS.pullRequests, DEFAULT_FORGE_FILTERS.pullRequests])
    expect(configure.warnings).toEqual([
      'projects[main].integrations.list.filters: must be a map of filters, the default filters are shown.',
      'projects[main].integrations.empty.filters: holds no valid filter, the default filters are shown.',
      'projects[main].integrations.invalid.filters.open.name: is not a string.',
      'projects[main].integrations.invalid.filters: holds no valid filter, the default filters are shown.'
    ])
  })

  it('offers no action of agents unless declared, the default actions of the kind for true', async () => {
    const pulls = { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' }
    const configure = await loadIntegrations({ absent: pulls, off: { ...pulls, agentActions: false }, on: { ...pulls, agentActions: true } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations.map(integration => integration.agentActions)).toEqual([[], [], DEFAULT_AGENT_ACTIONS.pullRequests])
    expect(DEFAULT_AGENT_ACTIONS.pullRequests.map(action => action.slug)).toEqual(['review', 'fix'])
  })

  it('takes a default action as is or with the fields given, and new actions with their name and prompt', async () => {
    const [review, fix] = DEFAULT_AGENT_ACTIONS.pullRequests
    const configure = await loadIntegrations({
      pulls: {
        name: 'Pulls',
        type: 'pullRequests',
        url: 'https://github.com/example/api',
        agentActions: {
          fix: { labels: ['code::to-fix'], author: true },
          review: true,
          explain: { name: 'Explain', prompt: 'Explain %{ADT:PR_URL}', state: ['open', 'merged'] }
        }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.integrations[0].agentActions).toEqual([
      { ...fix, criteria: { ...OPEN_ITEMS, labels: ['code::to-fix'], author: true } },
      review,
      { slug: 'explain', name: 'Explain', icon: 'lucide:bot', prompt: 'Explain %{ADT:PR_URL}', criteria: { ...OPEN_ITEMS, states: ['open', 'merged'] } }
    ])
  })

  it('leaves out invalid actions of agents with a warning', async () => {
    const pulls = { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' }
    const configure = await loadIntegrations({
      text: { ...pulls, agentActions: 'review' },
      pulls: {
        ...pulls,
        agentActions: {
          review: 'yes',
          explain: true,
          nameless: { prompt: 'Explain' },
          promptless: { name: 'Explain' },
          blank: { name: 'Blank', prompt: 'Explain', icon: '  ' },
          icon: { name: 'Icon', prompt: 'Explain', icon: 5 },
          state: { name: 'State', prompt: 'Explain', state: 'draft' },
          fix: { draft: 'no' }
        }
      },
      blank: { ...pulls, agentActions: { review: { prompt: '' } } }
    })
    const setting = 'projects[main].integrations.pulls.agentActions'
    expect(configure.projects.main.integrations.map(integration => integration.agentActions)).toEqual([[], [], []])
    expect(configure.warnings).toEqual([
      'projects[main].integrations.text.agentActions: must be true, false or a map of actions.',
      `${setting}.review: must be true or a map of a name, icon, prompt and criteria.`,
      `${setting}.explain: must be a map of a name, icon, prompt and criteria, explain being no default action of pullRequests.`,
      `${setting}.nameless.name: is not a string.`,
      `${setting}.promptless.prompt: is not a string.`,
      `${setting}.blank.icon: is empty.`,
      `${setting}.icon.icon: is not a string.`,
      `${setting}.state.state: must be open, closed, merged or a list of them.`,
      `${setting}.fix.draft: must be true or false.`,
      'projects[main].integrations.blank.agentActions.review.prompt: is empty.'
    ])
  })

  it('takes the default actions of adt.agentActions over those of the devtool, with the same rules', async () => {
    const [review] = DEFAULT_AGENT_ACTIONS.pullRequests
    const configure = await loadIntegrations(
      { pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', agentActions: true }, issues: { name: 'Issues', type: 'issues', url: 'https://github.com/example/api', agentActions: true } },
      { adt: { agentActions: { pullRequests: { review: { prompt: 'Review %{ADT:PR_URL}', draft: false }, explain: { name: 'Explain', icon: 'lucide:book-open', prompt: 'Explain' } } } } }
    )
    expect(configure.warnings).toEqual([])
    const [pulls, issues] = configure.projects.main.integrations
    expect(pulls.agentActions).toEqual([
      { ...review, prompt: 'Review %{ADT:PR_URL}', criteria: { ...OPEN_ITEMS, draft: false } },
      { slug: 'explain', name: 'Explain', icon: 'lucide:book-open', prompt: 'Explain', criteria: OPEN_ITEMS }
    ])
    expect(issues.agentActions).toEqual(DEFAULT_AGENT_ACTIONS.issues)
  })

  it('takes over the slugs of adt.agentActions in an integration, the fields given replacing theirs', async () => {
    const configure = await loadIntegrations(
      { pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', agentActions: { explain: { labels: ['docs'] }, fix: true } } },
      { adt: { agentActions: { pullRequests: { explain: { name: 'Explain', prompt: 'Explain', draft: false } } } } }
    )
    expect(configure.warnings).toEqual([`projects[main].integrations.pulls.agentActions.fix: must be a map of a name, icon, prompt and criteria, fix being no default action of pullRequests.`])
    expect(configure.projects.main.integrations[0].agentActions).toEqual([
      { slug: 'explain', name: 'Explain', icon: 'lucide:bot', prompt: 'Explain', criteria: { ...OPEN_ITEMS, labels: ['docs'], draft: false } }
    ])
  })

  it('warns that the former settings of the actions of agents are replaced by agentActions, keeping the integration', async () => {
    const configure = await loadIntegrations({
      pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', agentReview: true, agentPrompts: { review: 'Review' } },
      issues: { name: 'Issues', type: 'issues', url: 'https://github.com/example/api', agentAnalyze: true, agentFix: 'yes' }
    })
    expect(configure.projects.main.integrations.map(integration => [integration.slug, integration.agentActions])).toEqual([['pulls', []], ['issues', []]])
    expect(configure.warnings).toEqual([
      'projects[main].integrations.pulls.agentReview: is replaced by agentActions.',
      'projects[main].integrations.pulls.agentPrompts: is replaced by agentActions.',
      'projects[main].integrations.issues.agentAnalyze: is replaced by agentActions.',
      'projects[main].integrations.issues.agentFix: is replaced by agentActions.'
    ])
  })

  it('keeps the token and its automation by the key of the integration', async () => {
    const configure = await loadIntegrations({ pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', token: '{{ $(gh auth token) }}' } })
    expect(configure.integrationTokens).toEqual({ 'main/pulls': '{{ $(gh auth token) }}' })
    expect(configure.automations[integrationAutomationKey('main/pulls')]).toEqual({ unless: null, opAccount: null, answers: [] })
  })

  it('keeps a plain token without automation', async () => {
    const configure = await loadIntegrations({ pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', token: 'plain-token' } })
    expect(configure.integrationTokens).toEqual({ 'main/pulls': 'plain-token' })
    expect(configure.automations).toEqual({})
  })

  it('names the integrations of a project after their section and project', async () => {
    const configure = await loadApi({ integrations: { pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api', token: '{{ op://vault/github/token }}', opAccount: 'team.example.dev' } } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).integrations.map(integration => integration.slug)).toEqual(['pulls'])
    expect(configure.integrationTokens).toEqual({ 'main/api/pulls': '{{ op://vault/github/token }}' })
    expect(configure.automations[integrationAutomationKey('main/api/pulls')]).toEqual({ unless: null, opAccount: 'team.example.dev', answers: [] })
  })

  it('warns about a missing URL in a folder without origin remote', async () => {
    const configure = await loadIntegrations({ pulls: { name: 'Pulls', type: 'pullRequests' } })
    expect(configure.projects.main.integrations).toEqual([])
    expect(configure.warnings).toEqual([`projects[main].integrations.pulls.url: is missing and ${workspace} has no origin remote.`])
  })

  it('warns about invalid repositories, providers, refresh delays, flags and tokens', async () => {
    const pulls = { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/api' }
    const configure = await loadIntegrations({
      repository: { ...pulls, url: 'https://github.com/example' },
      unknown: { ...pulls, url: 'https://git.example.dev/team/api' },
      provider: { ...pulls, provider: 'bitbucket' },
      refresh: { ...pulls, refresh: -1 },
      badge: { ...pulls, badge: 'yes' },
      token: { ...pulls, token: 5 }
    })
    expect(configure.projects.main.integrations).toEqual([])
    expect(configure.warnings).toEqual([
      'projects[main].integrations.repository.url: must name a repository.',
      'projects[main].integrations.unknown.provider: cannot be guessed from git.example.dev, set one of github, gitlab.',
      'projects[main].integrations.provider.provider: must be one of github, gitlab.',
      'projects[main].integrations.refresh.refresh: must be a number of minutes, 0 to read on demand only.',
      'projects[main].integrations.badge.badge: must be true or false.',
      'projects[main].integrations.token.token: is not a string.'
    ])
  })
})

describe('sections', () => {
  it('reads a section and its directories', async () => {
    const configure = await loadApi({}, { description: 'Main section', meta: { team: 'core' } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main).toMatchObject({
      slug: 'main',
      name: 'Main',
      description: 'Main section',
      path: workspace,
      notifications: true,
      missing: false,
      restore: null,
      integrations: [],
      icons: [],
      lines: [],
      sort: 'config',
      order: [],
      content: ['api'],
      meta: { team: 'core' },
      mcpTarget: { path: ['sections', 'main', 'mcp'], declaredIn: null }
    })
    expect(Object.keys(configure.projects.main.directories)).toEqual(['api'])
    expect(configure.getForClient('1.0.0').projects).toBe(configure.projects)
  })

  it('folds a section only when it declares collapsible: true, warning about another value', async () => {
    expect((await loadApi()).projects.main.collapsible).toBe(false)
    expect((await loadApi({}, { collapsible: true })).projects.main.collapsible).toBe(true)
    const invalid = await loadApi({}, { collapsible: 'yes' })
    expect(invalid.projects.main.collapsible).toBe(false)
    expect(invalid.warnings).toEqual(['projects[main].collapsible: must be true or false, false is used.'])
  })

  it('names a section after its slug and has no description by default', async () => {
    const configure = await load({ projects: { main: { path: workspace, directories: { api: directory('api') } } } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.name).toBe('main')
    expect(configure.projects.main.description).toBeNull()
  })

  it('warns about a name that is not a string and names the section after its slug', async () => {
    const configure = await load({ projects: { main: { name: 5, path: workspace, directories: { api: directory('api') } } } })
    expect(configure.warnings).toEqual(['projects[main].name: is not a string.'])
    expect(configure.projects.main.name).toBe('main')
  })

  it('warns about an invalid slug', async () => {
    const configure = await load({ projects: { 'bad section': { name: 'Bad', path: workspace, directories: { api: directory('api') } } } })
    expect(configure.projects).toEqual({})
    expect(configure.warnings).toEqual(['projects[bad section]: is not a slug (a-z0-9-/_.).'])
  })

  it('warns about a missing or relative path', async () => {
    const configure = await load({ projects: { none: { name: 'None', directories: {} }, relative: { name: 'Relative', path: 'api', directories: {} } } })
    expect(configure.projects).toEqual({})
    expect(configure.warnings).toEqual([
      'projects[none].path: is not a string.',
      'projects[relative].path: is relative to the workspace, which is not declared (workspace: <folder>).'
    ])
  })

  it('warns about a folder that does not exist or is a file', async () => {
    const file = await writeFile('file.txt', 'text')
    const configure = await load({
      projects: {
        ghost: { name: 'Ghost', path: path.join(workspace, 'ghost'), directories: { api: directory('api') } },
        file: { name: 'File', path: file, directories: { api: directory('api') } }
      }
    })
    expect(configure.projects).toEqual({})
    expect(hasWarning(configure, /^projects\[ghost\]\.path: ENOENT/)).toBe(true)
    expect(configure.warnings).toContain('projects[file].path: not a directory.')
  })

  it('keeps a missing section declaring how to restore it', async () => {
    const missing = path.join(workspace, 'missing')
    const configure = await load({ projects: { main: { name: 'Main', path: missing, restore: { name: 'Clone', args: ['git', 'clone', 'git@github.com:example/api.git', '%{ADT:PATH}'] }, directories: { api: directory('api') } } } })
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main).toMatchObject({
      path: missing,
      missing: true,
      directories: {},
      restore: { name: 'Clone', args: ['git', 'clone', 'git@github.com:example/api.git', '%{ADT:PATH}'] }
    })
  })

  it('names the restore command Restore by default and warns about invalid arguments', async () => {
    const missing = path.join(workspace, 'missing')
    const restored = await load({ projects: { main: { name: 'Main', path: missing, restore: { args: ['git', 'clone'] }, directories: {} } } })
    expect(restored.projects.main.restore).toEqual({ name: 'Restore', args: ['git', 'clone'] })
    const configure = await loadApi({}, { restore: { args: 'git clone' } })
    expect(configure.projects.main.restore).toBeNull()
    expect(configure.warnings).toEqual(['projects[main].restore.args: must be a non-empty array of strings or numbers.'])
  })

  it('warns about a section without directories', async () => {
    const configure = await load(sectionConfig({}))
    expect(configure.projects).toEqual({})
    expect(configure.warnings).toEqual(['projects[main].directories: is empty.'])
  })

  it('warns about a section without valid directories', async () => {
    const configure = await load(sectionConfig({ 'bad dir': directory('api') }))
    expect(configure.projects).toEqual({})
    expect(configure.warnings).toEqual(['projects[main].directories[bad dir]: is not a slug (a-z0-9-/_.).', 'projects[main].directories: contains no valid entries.'])
  })

  it('passes its notifications to its directories, which may turn them back on', async () => {
    const configure = await load(sectionConfig({ api: directory('api'), web: directory('web', { notifications: true }) }, { notifications: false }))
    expect(configure.projects.main.notifications).toBe(false)
    expect(configure.projects.main.directories.api.notifications).toBe(false)
    expect(configure.projects.main.directories.web.notifications).toBe(true)
  })

  it('passes the notifications of the devtool to its sections', async () => {
    const configure = await loadApi({}, {}, { adt: { notifications: false } })
    expect(configure.projects.main.notifications).toBe(false)
    expect(apiOf(configure).notifications).toBe(false)
  })
})

describe('section content', () => {
  /**
   * Reads the section `main` holding `api` and `web` and showing the integration `docs` as a line.
   * @param section - The other settings of the section.
   * @param root - The other settings of the configuration.
   * @returns The configuration once read.
   */
  async function loadContent (section: Record<string, unknown> = {}, root: Record<string, unknown> = {}): Promise<DevtoolConfigure> {
    return load(sectionConfig(
      { api: directory('api'), web: directory('web') },
      { integrations: { docs: { name: 'Docs', url: 'https://docs.example.dev' } }, lines: ['integration:docs'], ...section },
      root
    ))
  }

  it('lists its lines first, then its directories, in the order of the configuration', async () => {
    const configure = await loadContent()
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.lines).toEqual([{ type: 'integration', slug: 'docs', index: 0 }])
    expect(configure.projects.main.content).toEqual(['integration:docs', 'api', 'web'])
  })

  it('orders its content by name', async () => {
    expect((await loadContent({ sort: 'name' })).projects.main.content).toEqual(['api', 'integration:docs', 'web'])
  })

  it('orders its content as the sidebar by default', async () => {
    expect((await loadContent({}, { adt: { sidebar: { sort: 'name' } } })).projects.main.sort).toBe('name')
  })

  it('orders its content by hand, warning about keys naming nothing', async () => {
    const configure = await loadContent({ sort: 'manual', order: ['web', 'ghost', 'integration:docs'] })
    expect(configure.projects.main.content).toEqual(['web', 'integration:docs', 'api'])
    expect(configure.warnings).toEqual(['projects[main].order: ghost names nothing here.'])
  })

  it('warns about an invalid sort or order', async () => {
    const configure = await loadContent({ sort: 'random', order: 'web' })
    expect(configure.projects.main).toMatchObject({ sort: 'config', order: [] })
    expect(configure.warnings).toEqual(['projects[main].sort: must be config, name, manual.', 'projects[main].order: must be a list.'])
  })

  it('shows its own integrations only in its header', async () => {
    const configure = await loadContent({ icons: ['integration:docs', 'command:dev', 'integration:ghost', 5], lines: 'integration:docs' })
    expect(configure.projects.main.icons).toEqual([{ type: 'integration', slug: 'docs', index: 0 }])
    expect(configure.projects.main.lines).toEqual([])
    expect(configure.warnings).toEqual([
      'projects[main].icons[1]: command:dev names no integration of the section.',
      'projects[main].icons[2]: integration:ghost names no integration of the section.',
      'projects[main].icons[3]: must be <type>:<slug>.',
      'projects[main].lines: must be a list of <type>:<slug>.'
    ])
  })
})

describe('directories', () => {
  it('reads a directory with its defaults', async () => {
    const configure = await loadApi({ meta: { port: 3000 } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure)).toMatchObject({
      slug: 'api',
      name: 'API',
      description: null,
      path: path.join(workspace, 'api'),
      loadBalancer: {},
      args: null,
      extras: {},
      scripts: [],
      files: {},
      defaultAction: null,
      integrations: [],
      icons: [],
      lines: [],
      notifications: true,
      env: {},
      shell: null,
      killSignal: null,
      missing: false,
      restore: null,
      mcpTarget: { path: ['projects', 'api', 'mcp'], declaredIn: null },
      meta: { port: 3000 }
    })
  })

  it('warns about a project naming no section', async () => {
    const configure = await loadApi({ section: 'missing' })
    expect(configure.warnings).toEqual([`${API}.section: names no section, the project is under main.`])
    expect(apiOf(configure).slug).toBe('api')
  })

  it('gives keys to the files of a project whose slug holds dots', async () => {
    await fs.mkdir(path.join(workspace, 'my.app'))
    const configure = await load(sectionConfig({ 'my.app': directory('my.app', { files: { docs: { path: 'docs', mcp: { read: 'keys' } } } }) }))
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.directories['my.app'].files.docs.mcp.read).toEqual({ level: 'keys', from: 'projects.my.app.files.docs' })
  })

  it('reads its description, absolute path, arguments, environment, shell and kill signal', async () => {
    const web = path.join(workspace, 'web')
    const configure = await loadApi({ description: 'The API', path: web, args: ['pnpm', 'dev', 3000], env: { PORT: '3000' }, shell: '/bin/bash', killSignal: 'sigint' })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure)).toMatchObject({ description: 'The API', path: web, args: ['pnpm', 'dev', '3000'], env: { PORT: '3000' }, shell: '/bin/bash', killSignal: 'SIGINT' })
  })

  it('inherits the shell of the devtool', async () => {
    expect(apiOf(await loadApi({}, {}, { adt: { shell: '/bin/zsh' } })).shell).toBe('/bin/zsh')
  })

  it('reads the kill signal written in lowercase', async () => {
    expect(apiOf(await loadApi({ killsignal: 'SIGTERM' })).killSignal).toBe('SIGTERM')
  })

  it('ignores an environment holding other values than texts', async () => {
    const configure = await loadApi({ env: { PORT: 3000 } })
    expect(apiOf(configure).env).toEqual({})
    expect(configure.warnings).toEqual([])
  })

  it('warns about invalid kill signals and shells', async () => {
    const configure = await load(sectionConfig({ api: directory('api', { killSignal: 'TERM' }), web: directory('web', { killSignal: 9, shell: 5 }) }))
    expect(apiOf(configure).killSignal).toBeNull()
    expect(configure.warnings).toEqual([
      `${API}.killSignal: must match SIG* format (example: SIGTERM, SIGKILL).`,
      'projects[main].directories[web].shell: is not a string.',
      'projects[main].directories[web].killSignal: is not a string.'
    ])
  })

  it('drops a directory whose arguments are not a list', async () => {
    const configure = await load(sectionConfig({ api: directory('api', { args: 'pnpm dev' }), web: directory('web') }))
    expect(Object.keys(configure.projects.main.directories)).toEqual(['web'])
    expect(configure.warnings).toEqual([`${API}.args: must be an array of strings, numbers or inputs.`])
  })

  it('warns about a folder that does not exist', async () => {
    const configure = await load(sectionConfig({ api: directory('api'), ghost: directory('ghost') }))
    expect(Object.keys(configure.projects.main.directories)).toEqual(['api'])
    expect(hasWarning(configure, /^projects\[main\]\.directories\[ghost\]\.path: ENOENT/)).toBe(true)
  })

  it('keeps a missing directory declaring how to restore it', async () => {
    const configure = await load(sectionConfig({ ghost: directory('ghost', { restore: { name: 'Clone', args: ['git', 'clone'] } }) }))
    expect(configure.warnings).toEqual([])
    expect(configure.projects.main.directories.ghost).toMatchObject({ path: path.join(workspace, 'ghost'), missing: true, restore: { name: 'Clone', args: ['git', 'clone'] } })
  })

  it('names a directory after its slug', async () => {
    const configure = await load(sectionConfig({ api: { path: 'api' } }))
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).name).toBe('api')
  })

  it('finds a directory in the folder named after its slug', async () => {
    const configure = await load(sectionConfig({ api: {} }))
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure)).toMatchObject({ name: 'api', path: path.join(workspace, 'api') })
  })

  it('warns about a name or path that is not a string and falls back to its slug', async () => {
    const configure = await load(sectionConfig({ api: { name: 5, path: ['web'] } }))
    expect(configure.warnings).toEqual([
      'projects[main].directories[api].name: is not a string.',
      'projects[main].directories[api].path: is not a string.'
    ])
    expect(apiOf(configure)).toMatchObject({ name: 'api', path: path.join(workspace, 'api') })
  })
})

describe('commands', () => {
  it('reads a command with its settings', async () => {
    const configure = await loadApi({
      shell: '/bin/zsh',
      extras: {
        dev: { name: 'Dev', args: ['pnpm', 'dev'], detached: true, prompt: true, startWithSection: true, form: 'inline', env: { PORT: '3000' }, shell: '/bin/bash', killSignal: 'sigkill', notifications: false, meta: { tag: 'dev' } },
        build: { name: 'Build', args: ['pnpm', 'build'] }
      }
    })
    expect(configure.warnings).toEqual([])
    const { extras } = apiOf(configure)
    expect(extras.dev).toMatchObject({
      slug: 'dev',
      name: 'Dev',
      args: ['pnpm', 'dev'],
      detached: true,
      prompt: true,
      form: 'inline',
      automated: false,
      startWithSection: true,
      notifications: false,
      env: { PORT: '3000' },
      shell: '/bin/bash',
      killSignal: 'SIGKILL',
      script: null,
      mcpTarget: { path: ['projects', 'api', 'commands', 'dev', 'mcp'], declaredIn: null },
      meta: { tag: 'dev' }
    })
    expect(extras.build).toMatchObject({ detached: false, prompt: false, form: 'dialog', startWithSection: false, notifications: true, env: {}, shell: '/bin/zsh', killSignal: null })
  })

  it('gives a command the environment of its project under its own', async () => {
    const configure = await loadApi({
      env: [{ STAGE: 'dev' }, { PORT: '3000' }],
      extras: {
        dev: { args: ['pnpm', 'dev'], env: { PORT: '4000', DEBUG: '1' } },
        build: { args: ['pnpm', 'build'] }
      }
    })
    expect(configure.warnings).toEqual([])
    const { extras } = apiOf(configure)
    expect(extras.dev.env).toEqual({ STAGE: 'dev', PORT: '4000', DEBUG: '1' })
    expect(extras.build.env).toEqual({ STAGE: 'dev', PORT: '3000' })
  })

  it('names a command after its slug', async () => {
    const configure = await loadApi({ extras: { dev: { args: ['pnpm', 'dev'] } } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).extras.dev.name).toBe('dev')
  })

  it('warns about a name that is not a string and names the command after its slug', async () => {
    const configure = await loadApi({ extras: { dev: { name: false, args: ['pnpm', 'dev'] } } })
    expect(configure.warnings).toEqual(['projects[main].directories[api].extras[dev].name: is not a string.'])
    expect(apiOf(configure).extras.dev.name).toBe('dev')
  })

  it('warns about the old default command, invalid arguments and forms', async () => {
    const configure = await loadApi({
      extras: {
        default: { name: 'Default', args: ['x'] },
        broken: { name: 'Broken' },
        form: { name: 'Form', args: ['x'], form: 'popup' }
      }
    })
    const { extras } = apiOf(configure)
    expect(Object.keys(extras)).toEqual(['form'])
    expect(extras.form.form).toBe('dialog')
    expect(configure.warnings).toEqual([
      `${API}.commands.default: is replaced by default: { action: command:<slug> }.`,
      `${API}.extras[broken].args: must be an array of strings, numbers or inputs.`,
      `${API}.extras[form].form: must be dialog, inline, inlineExpanded or page.`
    ])
  })

  it.each(['inlineExpanded', 'page'])('reads the form %s', async form => {
    const configure = await loadApi({ extras: { form: { name: 'Form', args: ['x'], form } } })
    expect(apiOf(configure).extras.form.form).toBe(form)
    expect(configure.warnings).toEqual([])
  })

  it('keeps what the server does around a command', async () => {
    const configure = await loadApi({
      extras: {
        login: {
          name: 'Login',
          opAccount: 'team.example.dev',
          unless: ['my-cli', 'status', 1],
          args: ['my-cli', 'login', '{{ op://vault/item/username }}'],
          env: { API_KEY: '{{ file://.env#/API_KEY }}' },
          answers: [{ match: 'Enter password', value: '{{ op://vault/item/password }}' }]
        }
      }
    })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).extras.login.automated).toBe(true)
    expect(configure.automations['main/api/login']).toEqual({
      unless: ['my-cli', 'status', '1'],
      opAccount: 'team.example.dev',
      answers: [{ pattern: /Enter password/i, value: '{{ op://vault/item/password }}' }]
    })
  })

  it('automates a command whose environment reads a value block', async () => {
    const configure = await loadApi({ extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'], env: { TOKEN: '{{ $(gh auth token) }}' } } } })
    expect(apiOf(configure).extras.dev.automated).toBe(true)
    expect(configure.automations['main/api/dev']).toEqual({ unless: null, opAccount: null, answers: [] })
  })

  it('warns about unknown value blocks, invalid checks and answers', async () => {
    const configure = await loadApi({
      extras: {
        login: {
          name: 'Login',
          args: ['my-cli', '{{ secret }}'],
          env: { TOKEN: '{{ vault }}' },
          unless: 'my-cli status',
          answers: [{ match: 'OTP' }, { match: '(', value: 'x' }, { match: 'Name', value: '{{ name }}' }]
        }
      }
    })
    expect(configure.automations['main/api/login']).toEqual({ unless: null, opAccount: null, answers: [{ pattern: /Name/i, value: '{{ name }}' }] })
    expect(configure.warnings).toEqual([
      `${API}.extras[login].args[1]: unknown value block {{ secret }}, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}.`,
      `${API}.extras[login].env.TOKEN: unknown value block {{ vault }}, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}.`,
      `${API}.extras[login].answers[2].value: unknown value block {{ name }}, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}.`,
      `${API}.extras[login].unless: must be an array of strings or numbers.`,
      `${API}.extras[login].answers[0]: must be { match, value }.`,
      `${API}.extras[login].answers[1].match: is not a valid regular expression.`
    ])
  })
})

describe('command inputs', () => {
  /**
   * Reads the arguments of the command `run` of the directory `api`.
   * @param args - The raw arguments.
   * @returns The configuration once read.
   */
  async function loadArgs (args: unknown[]): Promise<DevtoolConfigure> {
    return loadApi({ extras: { run: { name: 'Run', args } } })
  }

  it('reads choices, flags and texts with their defaults', async () => {
    const configure = await loadArgs([
      'deploy',
      { name: 'env', choices: ['prd', { label: 'Pre-production', value: 'pre' }, 3], default: 'pre', display: 'dropdown', optional: true },
      { name: 'replicas', choices: [1, 2], default: 2 },
      { name: '--headed', flag: true, default: true },
      { name: 'message', text: true, default: 'release' }
    ])
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).extras.run.args).toEqual([
      'deploy',
      { name: 'env', kind: 'choice', choices: [{ label: 'prd', value: 'prd' }, { label: 'Pre-production', value: 'pre' }, { label: '3', value: '3' }], display: 'dropdown', optional: true, default: 'pre' },
      { name: 'replicas', kind: 'choice', choices: [{ label: '1', value: '1' }, { label: '2', value: '2' }], display: 'buttons', optional: false, default: '2' },
      { name: '--headed', kind: 'flag', choices: [], display: 'buttons', optional: true, default: true },
      { name: 'message', kind: 'text', choices: [], display: 'buttons', optional: true, default: 'release' }
    ])
  })

  it('warns about inputs without name, kind, valid choices or display', async () => {
    const configure = await loadArgs([
      { choices: ['a'] },
      { name: 'env', choices: [{ label: 'Production' }, 'prd'], display: 'list' },
      { name: 'empty' }
    ])
    expect(apiOf(configure).extras.run.args).toEqual([
      { name: 'env', kind: 'choice', choices: [{ label: 'prd', value: 'prd' }], display: 'buttons', optional: false, default: null }
    ])
    expect(configure.warnings).toEqual([
      `${API}.extras[run].args[0].name: is not a string.`,
      `${API}.extras[run].args[1].choices[0]: must be a value or { label, value }.`,
      `${API}.extras[run].args[1].display: must be buttons or dropdown.`,
      `${API}.extras[run].args[2]: must be a string, a number, or an input with choices, flag: true or text: true.`
    ])
  })

  it('warns about defaults that do not fit their input', async () => {
    const configure = await loadArgs([
      { name: 'env', choices: ['prd'], default: 'dev' },
      { name: '--headed', flag: true, default: 'yes' },
      { name: 'message', text: true, default: false }
    ])
    expect(apiOf(configure).extras.run.args.map(arg => (typeof arg === 'string' ? arg : arg.default))).toEqual([null, null, null])
    expect(configure.warnings).toEqual([
      `${API}.extras[run].args[0].default: must be one of the choices.`,
      `${API}.extras[run].args[1].default: must be a boolean.`,
      `${API}.extras[run].args[2].default: must be a string.`
    ])
  })
})

describe('services', () => {
  /**
   * Reads the service `web` of the directory `api`.
   * @param service - The raw service.
   * @returns The configuration once read.
   */
  async function loadService (service: Record<string, unknown>): Promise<DevtoolConfigure> {
    return loadApi({ loadBalancer: { web: service } })
  }

  it('reads a service with all its settings', async () => {
    const configure = await loadService({ host: 'web.example.dev', target: 5173, tls: true, path: '/app', prefix: '/p', pathNot: '/api', preserveHost: true, access: 'network', meta: { icon: 'lucide:server' } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).loadBalancer.web).toEqual({
      slug: 'web',
      hosts: ['web.example.dev'],
      targets: ['http://127.0.0.1:5173/'],
      tls: true,
      path: '/app',
      prefix: '/p',
      pathNot: '/api',
      preserveHost: true,
      access: 'network',
      servedBy: {},
      sharedHosts: [],
      meta: { icon: 'lucide:server' }
    })
  })

  it('reads a service with its defaults and several hosts', async () => {
    const configure = await loadService({ hosts: ['web.example.dev', 'www.example.dev'], host: 'ignored.example.dev', target: 'localhost:3000' })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).loadBalancer.web).toEqual({
      slug: 'web',
      hosts: ['web.example.dev', 'www.example.dev'],
      targets: ['http://localhost:3000/'],
      tls: false,
      path: null,
      prefix: null,
      pathNot: null,
      preserveHost: false,
      access: 'local',
      servedBy: {},
      sharedHosts: []
    })
  })

  it.each<[string, unknown, string[]]>([
    ['a port', 5173, ['http://127.0.0.1:5173/']],
    ['a port written as text', ' 5173 ', ['http://127.0.0.1:5173/']],
    ['the highest port', 65535, ['http://127.0.0.1:65535/']],
    ['a host and port', '192.168.1.20:8080', ['http://192.168.1.20:8080/']],
    ['an IPv6 host and port', '[::1]:8080', ['http://[::1]:8080/']],
    ['a host and port with spaces', '  localhost:3000  ', ['http://localhost:3000/']],
    ['an https URL', 'https://192.168.1.20:8443/base', ['https://192.168.1.20:8443/base']],
    ['an http URL without port', 'http://api.example.dev', ['http://api.example.dev/']],
    ['a list', [5173, 'localhost:5174', 'https://api.example.dev'], ['http://127.0.0.1:5173/', 'http://localhost:5174/', 'https://api.example.dev/']]
  ])('reads a target given as %s', async (_label, target, targets) => {
    const configure = await loadService({ host: 'web.example.dev', target })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).loadBalancer.web.targets).toEqual(targets)
  })

  it.each<[string, unknown, string]>([
    ['a host without port', 'localhost', 'localhost is not a port, <host>:<port> or http(s) URL'],
    ['another scheme', 'ftp://files.example.dev', 'ftp://files.example.dev is not a port, <host>:<port> or http(s) URL'],
    ['a port out of range', 70000, '70000 is not a port, <host>:<port> or http(s) URL'],
    ['port 0', 0, '0 is not a port, <host>:<port> or http(s) URL'],
    ['port 0 written as text', '0', '0 is not a port, <host>:<port> or http(s) URL'],
    ['a port written as text out of range', '70000', '70000 is not a port, <host>:<port> or http(s) URL'],
    ['a negative port', -1, '-1 is not a port, <host>:<port> or http(s) URL'],
    ['a decimal port', 5173.5, '5173.5 is not a port, <host>:<port> or http(s) URL'],
    ['a host and port 0', 'localhost:0', 'localhost:0 is not a port, <host>:<port> or http(s) URL'],
    ['a host and port out of range', 'localhost:65536', 'localhost:65536 is not a port, <host>:<port> or http(s) URL'],
    ['a URL with port 0', 'http://localhost:0/app', 'http://localhost:0/app is not a port, <host>:<port> or http(s) URL'],
    ['a URL with a port out of range', 'https://localhost:65536', 'https://localhost:65536 is not a port, <host>:<port> or http(s) URL'],
    ['a list holding an invalid entry', [5173, 'nope'], 'nope is not a port, <host>:<port> or http(s) URL'],
    ['an empty list', [], 'must be <port> | <host>:<port> | <URL>, or a list of them'],
    ['nothing', undefined, 'must be <port> | <host>:<port> | <URL>, or a list of them']
  ])('refuses a target given as %s', async (_label, target, message) => {
    const configure = await loadService({ host: 'web.example.dev', target })
    expect(apiOf(configure).loadBalancer).toEqual({})
    expect(configure.warnings).toEqual([`${SERVICE}.target: ${message}.`])
  })

  it('warns about missing or invalid hosts', async () => {
    for (const service of [{ target: 5173 }, { hosts: [], target: 5173 }, { hosts: ['web.example.dev', 1], target: 5173 }]) {
      const configure = await loadService(service)
      expect(apiOf(configure).loadBalancer).toEqual({})
      expect(configure.warnings).toEqual([`${SERVICE}.host: must be a host name or a list of host names.`])
    }
  })

  it('warns about the old target keys', async () => {
    const configure = await loadService({ host: 'web.example.dev', ports: [5173], urls: ['http://localhost:5173'], url: 'http://localhost:5173', target: 5173 })
    expect(apiOf(configure).loadBalancer.web.targets).toEqual(['http://127.0.0.1:5173/'])
    expect(configure.warnings).toEqual([
      `${SERVICE}.ports: is replaced by target: <port> | <host>:<port> | <URL>, or a list of them.`,
      `${SERVICE}.urls: is replaced by target: <port> | <host>:<port> | <URL>, or a list of them.`,
      `${SERVICE}.url: is replaced by target: <port> | <host>:<port> | <URL>, or a list of them.`
    ])
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['tls', { tls: 'yes' }, 'tls: is not a boolean'],
    ['path', { path: 5 }, 'path: is not a string'],
    ['prefix', { prefix: 5 }, 'prefix: is not a string'],
    ['pathNot', { pathNot: 5 }, 'pathNot: is not a string'],
    ['preserveHost', { preserveHost: 'yes' }, 'preserveHost: is not a boolean']
  ])('refuses a service with an invalid %s', async (_label, settings, message) => {
    const configure = await loadService({ host: 'web.example.dev', target: 5173, ...settings })
    expect(apiOf(configure).loadBalancer).toEqual({})
    expect(configure.warnings).toEqual([`${SERVICE}.${message}.`])
  })

  it('warns about an invalid access and keeps the service local', async () => {
    const configure = await loadService({ host: 'web.example.dev', target: 5173, access: 'public' })
    expect(apiOf(configure).loadBalancer.web.access).toBe('local')
    expect(configure.warnings).toEqual([`${SERVICE}.access: must be local or network, local is used.`])
  })
})

describe('headers and cookies of services', () => {
  const readAuth = async (): Promise<string> => 'developer@example.dev'

  /**
   * Reads the service `web` of the directory `api`, adding headers and cookies.
   * @param settings - Its headers, cookies and opAccount.
   * @returns The configuration once read.
   */
  async function loadService (settings: Record<string, unknown>): Promise<DevtoolConfigure> {
    return loadApi({ loadBalancer: { web: { host: 'web.example.dev', target: 5173, ...settings } } })
  }

  /**
   * Reads the headers and cookies of every service once.
   * @param configure - The configuration once read.
   * @returns What each service adds, by service key.
   */
  async function readAll (configure: DevtoolConfigure): Promise<Record<string, ServiceHeaders>> {
    const sources = Object.entries(configure.serviceHeaderSources(readAuth, () => undefined))
    return Object.fromEntries(await Promise.all(sources.map(async ([key, source]): Promise<[string, ServiceHeaders]> => [key, await source.read()])))
  }

  it('reads nothing when the configuration is applied, the commands running once the headers are read', async () => {
    const configure = await loadService({ headers: { 'X-Slow': '{{ $(echo run >> runs.txt; sleep 3; printf slow) }}' } })
    const sources = configure.serviceHeaderSources(readAuth, () => undefined)
    await expect(fs.stat(path.join(workspace, 'api', 'runs.txt'))).rejects.toThrow()

    expect(await sources['main:api:web'].read()).toEqual({ headers: { 'x-slow': 'slow' }, cookies: {} })
    expect(await fs.readFile(path.join(workspace, 'api', 'runs.txt'), 'utf-8')).toBe('run\n')
  }, 10_000)

  it('keeps them on the server, their value blocks read in the folder of the project, never in what the interfaces receive', async () => {
    await writeFile('api/unique-key.txt', 'file-secret\n')
    const configure = await loadService({
      headers: { 'X-Unique-Key': '{{ file://unique-key.txt }}', 'X-Unique-Team': 'web', 'X-Unique-User': '{{ auth://email }}' },
      cookies: { unique_session: '{{ $(printf shell-secret) }}', unique_theme: 'dark' },
      opAccount: 'team.example.dev'
    })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).loadBalancer.web).not.toHaveProperty('headers')
    for (const payload of [configure.getForClient('1.0.0'), configure.runtimeConfig]) {
      expect(JSON.stringify(payload)).not.toMatch(/unique|secret|team\.example/i)
    }

    expect(await readAll(configure)).toEqual({
      'main:api:web': {
        headers: { 'x-unique-key': 'file-secret', 'x-unique-team': 'web', 'x-unique-user': 'developer@example.dev' },
        cookies: { unique_session: 'shell-secret', unique_theme: 'dark' }
      }
    })
    expect(configure.warnings).toEqual([])
  })

  it('leaves out each invalid name or text with a warning never quoting the text, keeping the others', async () => {
    const configure = await loadService({
      headers: {
        'Bad Name': 'secret-1',
        'Host': 'secret-2',
        'Proxy-Authorization': 'secret-3',
        'Cookie': 'a=secret-4',
        'X-Multi': 'line\nsecret-5',
        'X-Number': 5,
        'X-Block': '{{ vault:secret-6 }}',
        'X-Kept': 'kept'
      },
      cookies: { 'bad name': 'secret-7', 'semi': 'a;secret-8', 'spaced': 'a {{ $(printf secret-9) }}', 'ok': 'fine' }
    })
    expect(configure.warnings).toEqual([
      `${SERVICE}.headers.Bad Name: is not a valid header name.`,
      `${SERVICE}.headers.Host: cannot be set, the load balancer writes it.`,
      `${SERVICE}.headers.Proxy-Authorization: cannot be set, the load balancer writes it.`,
      `${SERVICE}.headers.Cookie: must be given with cookies: { <name>: <value> }.`,
      `${SERVICE}.headers.X-Multi: holds a character a header cannot carry, such as a line break.`,
      `${SERVICE}.headers.X-Number: must be a text.`,
      `${SERVICE}.headers.X-Block: holds an unknown value block, expected {{ op://… }}, {{ file://… }}, {{ $(…) }} or {{ auth://… }}.`,
      `${SERVICE}.cookies.bad name: is not a valid cookie name.`,
      `${SERVICE}.cookies.semi: holds a ;, a comma or a space, which a cookie cannot carry.`,
      `${SERVICE}.cookies.spaced: holds a ;, a comma or a space, which a cookie cannot carry.`
    ])
    expect(await readAll(configure)).toEqual({ 'main:api:web': { headers: { 'x-kept': 'kept' }, cookies: { ok: 'fine' } } })
  })

  it('warns about headers and cookies that are not maps', async () => {
    const configure = await loadService({ headers: ['X-Key: value'], cookies: 'session=value' })
    expect(configure.warnings).toEqual([
      `${SERVICE}.headers: must be a map of header names to texts.`,
      `${SERVICE}.cookies: must be a map of cookie names to texts.`
    ])
    expect(await readAll(configure)).toEqual({})
  })

  it('leaves out a value that cannot be read, or that holds a forbidden character once read, warning once without quoting it', async () => {
    const configure = await loadService({
      headers: { 'X-Line': '{{ $(printf "a\\nsecret-1") }}', 'X-Fail': '{{ $(echo run >> runs.txt; echo secret-2 >&2; exit 3) }}', 'X-Ok': '{{ $(printf ok) }}' },
      cookies: { spaced: '{{ $(printf "a secret-3") }}' }
    })
    const warned = vi.fn()
    const source = configure.serviceHeaderSources(readAuth, warned)['main:api:web']
    expect(configure.warnings).toEqual([])
    expect(await source.read()).toEqual({ headers: { 'x-ok': 'ok' }, cookies: {}, retry: true })
    expect(warned).toHaveBeenCalledTimes(3)
    expect(await source.read()).toEqual({ headers: { 'x-ok': 'ok' }, cookies: {}, retry: true })
    expect(configure.warnings).toEqual([
      `${SERVICE}.headers.X-Line: is left out, once read it holds a character a header cannot carry, such as a line break.`,
      `${SERVICE}.headers.X-Fail: cannot be read, the header is left out.`,
      `${SERVICE}.cookies.spaced: is left out, once read it holds a ;, a comma or a space, which a cookie cannot carry.`
    ])
    expect(warned).toHaveBeenCalledTimes(3)
    expect(vi.mocked(logger.warn).mock.calls.filter(([, setting]) => setting === `${SERVICE}.headers.X-Fail`)).toEqual([
      ['Config', `${SERVICE}.headers.X-Fail`, 'a command failed with exit code 3'],
      ['Config', `${SERVICE}.headers.X-Fail`, 'cannot be read, the header is left out']
    ])
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/secret|echo|printf/)
  })

  it('logs why a value cannot be read without quoting a file, its content, a key or what a reader says', async () => {
    await writeFile('api/bad.json', '{"api_key": sk-SECRET-1}')
    await writeFile('api/bad.yml', 'key: [SECRET-2')
    await writeFile('api/good.json', '{"a": {"b": 1}}')
    await writeFile('api/notes.txt', 'SECRET-5')
    const configure = await loadService({
      headers: {
        'X-Json': '{{ file://bad.json#/api_key }}',
        'X-Yaml': '{{ file://bad.yml#/key }}',
        'X-Key': '{{ file://good.json#/SECRET-3 }}',
        'X-Map': '{{ file://good.json#/a }}',
        'X-Format': '{{ file://notes.txt#/a }}',
        'X-Missing': '{{ file://SECRET-6.json#/a }}',
        'X-Auth': '{{ auth://token }}'
      }
    })
    const source = configure.serviceHeaderSources(async () => Promise.reject(new Error('token SECRET-4 expired')), () => undefined)['main:api:web']

    expect(await source.read()).toEqual({ headers: {}, cookies: {}, retry: true })
    const causes = vi.mocked(logger.warn).mock.calls.filter(([, , message]) => !String(message).startsWith('cannot be read')).map(([, setting, message]) => [String(setting).slice(SERVICE.length + 9), message])
    expect(causes).toHaveLength(7)
    expect(Object.fromEntries(causes)).toEqual({
      'X-Json': 'a file holds invalid JSON',
      'X-Yaml': 'a file holds invalid YAML',
      'X-Key': 'a file holds no such key',
      'X-Map': 'a key of a file holds no text, number or boolean',
      'X-Format': 'a file has an unknown format',
      'X-Missing': 'a file is missing',
      'X-Auth': 'a value of the signed-in developer cannot be read'
    })
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/SECRET/)
  })

  it('reads a value that could not be read again 30 s later only, the requests in between going without it', async () => {
    const configure = await loadService({ headers: { 'X-Token': '{{ $(echo run >> runs.txt; cat token.txt) }}', 'X-Team': 'web' } })
    const source = configure.serviceHeaderSources(readAuth, () => undefined)['main:api:web']
    const runs = async (): Promise<number> => (await fs.readFile(path.join(workspace, 'api', 'runs.txt'), 'utf-8')).split('\n').filter(Boolean).length
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)

    expect(await source.read()).toEqual({ headers: { 'x-team': 'web' }, cookies: {}, retry: true })
    await writeFile('api/token.txt', 'token')
    vi.spyOn(Date, 'now').mockReturnValue(now + 29_000)
    expect(await source.read()).toEqual({ headers: { 'x-team': 'web' }, cookies: {}, retry: true })
    expect(await runs()).toBe(1)

    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
    expect(await source.read()).toEqual({ headers: { 'x-token': 'token', 'x-team': 'web' }, cookies: {} })
    expect(await source.read()).toEqual({ headers: { 'x-token': 'token', 'x-team': 'web' }, cookies: {} })
    expect(await runs()).toBe(2)
  })

  it('reads again 30 s later only the values that could not be read, once for concurrent requests, keeping the others', async () => {
    await writeFile('api/key.txt', 'key')
    const configure = await loadService({ headers: { 'X-Key': '{{ $(echo key >> runs.txt; cat key.txt) }}', 'X-Optional': '{{ $(echo optional >> runs.txt; cat optional.txt) }}' } })
    const source = configure.serviceHeaderSources(readAuth, () => undefined)['main:api:web']
    const runs = async (): Promise<string[]> => (await fs.readFile(path.join(workspace, 'api', 'runs.txt'), 'utf-8')).split('\n').filter(Boolean)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)

    expect(await source.read()).toEqual({ headers: { 'x-key': 'key' }, cookies: {}, retry: true })
    await writeFile('api/key.txt', 'changed-key')
    await writeFile('api/optional.txt', 'optional')
    vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
    const reads = await Promise.all([source.read(), source.read()])

    expect(reads).toEqual([1, 2].map(() => ({ headers: { 'x-key': 'key', 'x-optional': 'optional' }, cookies: {} })))
    expect(await source.read()).toEqual({ headers: { 'x-key': 'key', 'x-optional': 'optional' }, cookies: {} })
    expect(await runs()).toEqual(['key', 'optional', 'optional'])
  })

  it('reads at once a value of the signed-in developer whose read failed after the values were forgotten', async () => {
    const configure = await loadService({ headers: { 'X-User': '{{ auth://email }}' } })
    const failures: ((error: Error) => void)[] = []
    let signedIn = false
    const source = configure.serviceHeaderSources(async () => {
      if (signedIn) {
        return 'ada'
      }
      return new Promise<string>((_resolve, reject) => {
        failures.push(reject)
      })
    }, () => undefined)['main:api:web']

    const pending = source.read()
    await vi.waitFor(() => {
      expect(failures).toHaveLength(1)
    })
    source.forget()
    signedIn = true
    failures[0](new Error('signed out'))

    expect(await pending).toEqual({ headers: {}, cookies: {} })
    expect(await source.read()).toEqual({ headers: { 'x-user': 'ada' }, cookies: {} })
  })

  it('reads the values of the signed-in developer on every request, the others once until forgotten', async () => {
    const configure = await loadService({ headers: { 'X-User': '{{ auth://email }}', 'X-Key': '{{ $(echo run >> runs.txt; printf key) }}' }, cookies: { who: 'u-{{ auth://username }}' } })
    let signedIn = 'ada'
    const source = configure.serviceHeaderSources(async value => `${signedIn}-${value}`, () => undefined)['main:api:web']
    const runs = async (): Promise<number> => (await fs.readFile(path.join(workspace, 'api', 'runs.txt'), 'utf-8')).split('\n').filter(Boolean).length

    expect(await source.read()).toEqual({ headers: { 'x-user': 'ada-email', 'x-key': 'key' }, cookies: { who: 'u-ada-username' } })
    signedIn = 'grace'
    expect(await source.read()).toEqual({ headers: { 'x-user': 'grace-email', 'x-key': 'key' }, cookies: { who: 'u-grace-username' } })
    expect(await runs()).toBe(1)

    source.forget()
    expect(await source.read()).toMatchObject({ headers: { 'x-key': 'key' } })
    expect(await runs()).toBe(2)
  })

  it('leaves out a header naming the same header as an earlier one in another case', async () => {
    const configure = await loadService({ headers: { 'X-Key': 'first', 'x-key': 'second' }, cookies: { session: 'a', Session: 'b' } })
    expect(configure.warnings).toEqual([`${SERVICE}.headers.x-key: names the same header as X-Key, it is left out.`])
    expect(await readAll(configure)).toEqual({ 'main:api:web': { headers: { 'x-key': 'first' }, cookies: { session: 'a', Session: 'b' } } })
  })

  it('leaves out the headers and cookies of a service reaching another machine in plain HTTP, without quoting them', async () => {
    const configure = await loadService({ target: ['127.0.0.1:5173', 'http://api.internal.example:8080'], headers: { 'X-Key': 'secret-1' }, cookies: { session: 'secret-2' } })
    expect(configure.warnings).toEqual([`${SERVICE}: its headers and cookies are left out: api.internal.example:8080 is reached in plain HTTP on another machine, use an https:// target.`])
    expect(apiOf(configure).loadBalancer.web.targets).toEqual(['http://127.0.0.1:5173/', 'http://api.internal.example:8080/'])
    expect(await readAll(configure)).toEqual({})
  })

  it.each([
    ['a private address', '10.0.0.5:8080', '10.0.0.5:8080'],
    ['a host name starting like a loopback address', 'http://127.example.dev', '127.example.dev'],
    ['a host name ending like localhost', 'http://api.localhost:8080', 'api.localhost:8080']
  ])('leaves out the headers and cookies of a service reaching %s in plain HTTP', async (_label, target, host) => {
    const configure = await loadService({ target, headers: { 'X-Key': 'secret-1' } })
    expect(configure.warnings).toEqual([`${SERVICE}: its headers and cookies are left out: ${host} is reached in plain HTTP on another machine, use an https:// target.`])
    expect(await readAll(configure)).toEqual({})
  })

  it.each([
    ['a port', 5173],
    ['a loopback address', 'http://127.0.0.2:5173'],
    ['localhost', 'localhost:5173'],
    ['the IPv6 loopback address', 'http://[::1]:5173'],
    ['another machine in HTTPS', 'https://api.example.dev']
  ])('adds the headers and cookies of a service reaching %s', async (_label, target) => {
    const configure = await loadService({ target, headers: { 'X-Key': 'key' }, cookies: { session: 'abc' } })
    expect(configure.warnings).toEqual([])
    expect(await readAll(configure)).toEqual({ 'main:api:web': { headers: { 'x-key': 'key' }, cookies: { session: 'abc' } } })
  })

  it('leaves out the values holding value blocks when the load balancer runs on its own, warning when the configuration is applied', async () => {
    const configure = await loadService({ headers: { 'X-Key': '{{ $(printf secret-1) }}', 'X-Team': 'web' } })
    const sources = configure.serviceHeaderSources(null, () => undefined)
    expect(configure.warnings).toEqual([`${SERVICE}.headers.X-Key: is left out, the load balancer running on its own reads no value block.`])
    expect(await sources['main:api:web'].read()).toEqual({ headers: { 'x-team': 'web' }, cookies: {} })
  })
})

describe('scripts', () => {
  /**
   * Writes the scripts folder of the directory `api`: an executable script with a heading comment,
   * a text file and a hidden executable.
   * @returns The absolute path of the folder.
   */
  async function writeScripts (): Promise<string> {
    await writeFile('api/scripts/deploy.sh', '#!/bin/sh\n# Deploys the app.\n# Usage: deploy.sh <env>\n#   env: prd or pre\necho deploy\n', 0o755)
    await writeFile('api/scripts/notes.txt', 'notes\n')
    await writeFile('api/scripts/.hidden.sh', '#!/bin/sh\n', 0o755)
    return path.join(workspace, 'api', 'scripts')
  }

  it('offers the executables of a folder as commands', async () => {
    const folder = await writeScripts()
    const configure = await loadApi({ scripts: ['scripts'], env: { STAGE: 'dev' } })
    expect(configure.warnings).toEqual([])
    const api = apiOf(configure)
    expect(api.scripts).toEqual([{
      path: folder,
      prompt: false,
      form: 'inline',
      only: null,
      scripts: {},
      mcp: configure.adt.mcp.scripts,
      mcpTarget: { path: ['projects', 'api', 'scripts', '0', 'mcp'], declaredIn: null }
    }])
    expect(Object.keys(api.extras)).toEqual(['scripts/deploy.sh'])
    expect(api.extras['scripts/deploy.sh']).toMatchObject({
      slug: 'scripts/deploy.sh',
      name: 'deploy.sh',
      args: ['./scripts/deploy.sh', FREE_ARGUMENTS],
      form: 'inline',
      prompt: false,
      env: { STAGE: 'dev' },
      script: { summary: 'Deploys the app.', usage: 'deploy.sh <env>\n  env: prd or pre' },
      mcpTarget: { path: ['projects', 'api', 'scripts', '0', 'scripts', 'deploy.sh', 'mcp'], declaredIn: null }
    })
  })

  it('reads the settings of a folder and of its scripts', async () => {
    await writeScripts()
    const configure = await loadApi({
      scripts: [{
        path: 'scripts',
        prompt: true,
        form: 'dialog',
        only: ['*.sh'],
        mcp: 'deny',
        scripts: { 'deploy.sh': { prompt: false, form: 'inline', args: [{ name: 'env', choices: ['prd', 'pre'] }], mcp: { run: 'allow' } } }
      }]
    })
    expect(configure.warnings).toEqual([])
    const api = apiOf(configure)
    expect(api.scripts[0]).toMatchObject({ prompt: true, form: 'dialog', only: ['*.sh'], mcp: rulesOf('deny', 'projects.api.scripts.0') })
    expect(api.extras['scripts/deploy.sh']).toMatchObject({
      prompt: false,
      form: 'inline',
      args: ['./scripts/deploy.sh', { name: 'env', kind: 'choice', choices: [{ label: 'prd', value: 'prd' }, { label: 'pre', value: 'pre' }], display: 'buttons', optional: false, default: null }],
      mcp: { ...rulesOf('deny', 'projects.api.scripts.0'), run: { level: 'allow', from: 'projects.api.scripts.0.scripts.deploy.sh' } },
      mcpTarget: { path: ['projects', 'api', 'scripts', '0', 'scripts', 'deploy.sh', 'mcp'], declaredIn: null }
    })
  })

  it('keeps the files matching the patterns of the folder only', async () => {
    await writeScripts()
    expect(apiOf(await loadApi({ scripts: [{ path: 'scripts', only: ['*.py'] }] })).extras).toEqual({})
  })

  it('makes a script the main command named by the default action', async () => {
    await writeScripts()
    const configure = await loadApi({ scripts: ['scripts'], default: { action: 'command:scripts/deploy.sh' } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).args).toEqual(['./scripts/deploy.sh', FREE_ARGUMENTS])
  })

  it('hides a script behind the command of the same slug', async () => {
    await writeScripts()
    const configure = await loadApi({ scripts: ['scripts'], extras: { 'scripts/deploy.sh': { name: 'Deploy', args: ['echo'] } } })
    expect(apiOf(configure).extras['scripts/deploy.sh'].name).toBe('Deploy')
    expect(configure.warnings).toEqual([`${API}.scripts: scripts/deploy.sh is hidden by the command of the same slug.`])
  })

  it('warns about invalid folders', async () => {
    await writeScripts()
    const configure = await loadApi({
      scripts: [
        {},
        'ghost',
        { path: 'scripts', only: '*.sh', form: 'popup', scripts: { 'deploy.sh': { form: 'popup', args: 'x' } } }
      ]
    })
    const api = apiOf(configure)
    expect(api.scripts).toHaveLength(1)
    expect(api.scripts[0]).toMatchObject({ only: null, form: 'inline' })
    expect(configure.warnings[0]).toBe(`${API}.scripts[0].path: is not a string.`)
    expect(hasWarning(configure, /^projects\[main\]\.directories\[api\]\.scripts\[1\]: ENOENT/)).toBe(true)
    expect(configure.warnings.slice(2)).toEqual([
      `${API}.scripts[2].scripts[deploy.sh].args: must be an array of strings, numbers or inputs.`,
      `${API}.scripts[2].scripts[deploy.sh].form: must be dialog, inline, inlineExpanded or page.`,
      `${API}.scripts[2].only: must be an array of glob patterns.`,
      `${API}.scripts[2].form: must be dialog, inline, inlineExpanded or page.`
    ])
  })

  it('warns about folders that are not a list', async () => {
    const configure = await loadApi({ scripts: 'scripts' })
    expect(apiOf(configure).scripts).toEqual([])
    expect(configure.warnings).toEqual([`${API}.scripts: must be an array.`])
  })
})

describe('files', () => {
  it('reads folders of files and agent skills', async () => {
    const configure = await loadApi({
      extras: { pull: { name: 'Pull', args: ['git', 'pull'] } },
      files: {
        data: { name: 'Data', path: 'data', commands: ['pull'], restore: 'pull' },
        skills: { path: '.claude/skills', type: 'agentSkills' },
        home: { path: '/opt/shared', type: 'files' }
      }
    })
    expect(configure.warnings).toEqual([])
    const { files } = apiOf(configure)
    expect(files.data).toEqual({
      slug: 'data',
      name: 'Data',
      type: 'files',
      path: path.join(workspace, 'api', 'data'),
      restore: 'pull',
      commands: ['pull'],
      mcp: configure.adt.mcp.files,
      mcpTarget: { path: ['projects', 'api', 'files', 'data', 'mcp'], declaredIn: null },
      mcpSkills: null,
      showHidden: false,
      include: null,
      exclude: []
    })
    expect(files.skills).toMatchObject({ name: 'skills', type: 'agentSkills', path: path.join(workspace, 'api', '.claude/skills'), restore: null, commands: [] })
    expect(files.home.path).toBe('/opt/shared')
  })

  it('reads the skills a folder of agent skills serves over MCP', async () => {
    const configure = await loadApi({
      files: {
        all: { path: 'all', type: 'agentSkills', mcpSkills: true },
        some: { path: 'some', type: 'agentSkills', mcpSkills: ['review', 'deploy-*'] },
        none: { path: 'none', type: 'agentSkills' }
      }
    })
    expect(configure.warnings).toEqual([])
    const { files } = apiOf(configure)
    expect([files.all.mcpSkills, files.some.mcpSkills, files.none.mcpSkills]).toEqual([['*'], ['review', 'deploy-*'], null])
  })

  it('warns about skills served from a plain folder of files, or an invalid list', async () => {
    const configure = await loadApi({
      files: {
        plain: { path: 'plain', mcpSkills: true },
        empty: { path: 'empty', type: 'agentSkills', mcpSkills: [] }
      }
    })
    const { files } = apiOf(configure)
    expect([files.plain.mcpSkills, files.empty.mcpSkills]).toEqual([null, null])
    expect(configure.warnings).toEqual([
      'projects[main].directories[api].files[plain].mcpSkills: only applies to files of type agentSkills.',
      'projects[main].directories[api].files[empty].mcpSkills: must be true or a list of skill folders, such as [ review, "deploy-*" ].'
    ])
  })

  it('reads the include and exclude patterns of a folder of files', async () => {
    const configure = await loadApi({
      files: {
        configs: { path: '.', include: ['services/*/.env', 'services/**/config/settings.local.*', '.acme/templates/**'], exclude: ['**/node_modules'] },
        skills: { path: 'skills', type: 'agentSkills', include: ['*/SKILL.md'] },
        trimmed: { path: 'trimmed', exclude: [] }
      }
    })
    expect(configure.warnings).toEqual([])
    const { files } = apiOf(configure)
    expect(files.configs).toMatchObject({ include: ['services/*/.env', 'services/**/config/settings.local.*', '.acme/templates/**'], exclude: ['**/node_modules'] })
    expect(files.skills).toMatchObject({ include: ['*/SKILL.md'], exclude: [] })
    expect(files.trimmed).toMatchObject({ include: null, exclude: [] })
  })

  it('leaves out a folder of files whose include or exclude is invalid, never showing more of it', async () => {
    const configure = await loadApi({
      files: {
        text: { path: 'a', include: 'services/*/.env' },
        nothing: { path: 'b', include: null },
        mixed: { path: 'c', exclude: ['ok', 3] },
        blank: { path: 'd', exclude: [''] },
        none: { path: 'e', include: [] },
        absolute: { path: 'f', include: ['/etc/*'] },
        parent: { path: 'g', exclude: ['services/../secrets'] },
        backslash: { path: 'h', include: ['services\\web'] },
        negation: { path: 'i', exclude: ['!keep'] },
        current: { path: 'j', exclude: ['./secrets'] },
        trailing: { path: 'k', exclude: ['secrets/'] },
        both: { path: 'l', include: ['/x'], exclude: ['!y'] },
        braces: { path: 'n', exclude: ['{logs,../secrets}'] },
        long: { path: 'o', include: ['a'.repeat(70_000)] },
        many: { path: 'p', include: ['{a,b}'.repeat(11)] },
        open: { path: 'q', exclude: ['logs/{a'] },
        kept: { path: 'm', include: ['*.md', '{docs,notes}/**'] }
      }
    })
    const { files } = apiOf(configure)
    const slug = 'projects[main].directories[api].files'
    expect(Object.keys(files)).toEqual(['kept'])
    expect(configure.warnings).toEqual([
      `${slug}[text].include: must be a list of glob patterns, such as [ "services/*/.env" ], the folder of files is left out.`,
      `${slug}[nothing].include: must be a list of glob patterns, such as [ "services/*/.env" ], the folder of files is left out.`,
      `${slug}[mixed].exclude: must be a list of glob patterns, such as [ "services/*/.env" ], the folder of files is left out.`,
      `${slug}[blank].exclude: must be a list of glob patterns, such as [ "services/*/.env" ], the folder of files is left out.`,
      `${slug}[none].include: must list at least one glob pattern, the folder of files is left out.`,
      `${slug}[absolute].include: "/etc/*" is absolute: write it relative to the folder of files, the folder of files is left out.`,
      `${slug}[parent].exclude: "services/../secrets" goes up with ..: write it relative to the folder of files, the folder of files is left out.`,
      `${slug}[backslash].include: "services\\\\web" holds a backslash: separate folders with /, the folder of files is left out.`,
      `${slug}[negation].exclude: "!keep" is a negation, which is not supported: list what to hide in exclude, the folder of files is left out.`,
      `${slug}[current].exclude: "./secrets" holds an empty or . segment: write it such as services/*/.env, without ./, // nor a trailing /, the folder of files is left out.`,
      `${slug}[trailing].exclude: "secrets/" holds an empty or . segment: write it such as services/*/.env, without ./, // nor a trailing /, the folder of files is left out.`,
      `${slug}[both].include: "/x" is absolute: write it relative to the folder of files, the folder of files is left out.`,
      `${slug}[both].exclude: "!y" is a negation, which is not supported: list what to hide in exclude, the folder of files is left out.`,
      `${slug}[braces].exclude: "{logs,../secrets}" goes up with ..: write it relative to the folder of files, the folder of files is left out.`,
      `${slug}[long].include: "${'a'.repeat(80)}..." is not a valid glob: pattern is too long, the folder of files is left out.`,
      `${slug}[many].include: "${'{a,b}'.repeat(11)}" expands to more than 1000 alternatives or 1000000 characters: split it, the folder of files is left out.`,
      `${slug}[open].exclude: "logs/{a" holds braces that do not expand to alternatives: write complete sets such as {a,b}, or a shorter glob, the folder of files is left out.`
    ])
  })

  it('accepts the keys level for a folder of files', async () => {
    const configure = await loadApi({ files: { data: { path: 'data', mcp: 'keys' } } })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).files.data.mcp.read).toEqual({ level: 'keys', from: 'projects.api.files.data' })
  })

  it('warns about the old default folder, invalid slugs, paths and types', async () => {
    const configure = await loadApi({
      files: {
        'default': { path: 'data' },
        'bad slug': { path: 'data' },
        'nopath': { name: 'No path' },
        'docs': { path: 'docs', type: 'docs' }
      }
    })
    expect(apiOf(configure).files).toEqual({})
    expect(configure.warnings).toEqual([
      `${API}.files.default: is replaced by default: { action: files:<slug> }.`,
      `${API}.files[bad slug]: is not a slug (a-z0-9-/_.).`,
      `${API}.files[nopath].path: is not a string.`,
      `${API}.files[docs].type: must be files or agentSkills.`
    ])
  })

  it('warns about unknown commands and restore commands, keeping the folder', async () => {
    const configure = await loadApi({ extras: { pull: { name: 'Pull', args: ['git', 'pull'] } }, files: { data: { path: 'data', commands: ['pull', 'ghost'], restore: 'ghost' } } })
    expect(apiOf(configure).files.data).toMatchObject({ commands: ['pull'], restore: null })
    expect(configure.warnings).toEqual([
      `${API}.files[data].commands: unknown commands ghost.`,
      `${API}.files[data].restore: must name a command of the directory.`
    ])
  })
})

describe('default action', () => {
  const settings = {
    extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'] } },
    files: { data: { path: 'data' } },
    loadBalancer: { web: { hosts: ['web.example.dev', 'www.example.dev'], target: 5173 } },
    integrations: { mail: { name: 'Mail', icon: 'mdi:email', url: 'https://mail.example.dev' } }
  }

  it('makes the command it names the main command', async () => {
    const configure = await loadApi({ ...settings, args: ['ignored'], default: { action: 'command:dev' } })
    expect(configure.warnings).toEqual([])
    const api = apiOf(configure)
    expect(api.defaultAction).toEqual({ shortcut: { type: 'command', slug: 'dev', index: 0 }, trigger: 'icon', icon: null })
    expect(api.args).toEqual(['pnpm', 'dev'])
  })

  it.each<[string, Record<string, unknown>, unknown]>([
    ['files', { action: 'files:data', trigger: 'row', icon: 'mdi:folder' }, { shortcut: { type: 'files', slug: 'data', index: 0 }, trigger: 'row', icon: 'mdi:folder' }],
    ['a host of a service', { action: 'service:web:1', trigger: 'row-icon' }, { shortcut: { type: 'service', slug: 'web', index: 1 }, trigger: 'row-icon', icon: null }],
    ['an integration', { action: 'integration:mail', icon: 'own' }, { shortcut: { type: 'integration', slug: 'mail', index: 0 }, trigger: 'icon', icon: 'own' }]
  ])('names %s', async (_label, action, expected) => {
    const configure = await loadApi({ ...settings, default: action })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).defaultAction).toEqual(expected)
    expect(apiOf(configure).args).toBeNull()
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['an unknown command', { action: 'command:ghost' }, 'default.action: command:ghost names no integration, command, files or service host of the directory'],
    ['a missing host of a service', { action: 'service:web:2' }, 'default.action: service:web:2 names no integration, command, files or service host of the directory'],
    ['an unknown type', { action: 'page:home' }, 'default.action: page:home names no integration, command, files or service host of the directory'],
    ['an action that is not a text', { action: 5 }, 'default.action: must be <type>:<slug>'],
    ['no action', { trigger: 'row' }, 'default.action: must be <type>:<slug>'],
    ['an unknown trigger', { action: 'command:dev', trigger: 'hover' }, 'default.trigger: must be icon, row or row-icon'],
    ['an icon without prefix', { action: 'command:dev', icon: 'folder' }, 'default.icon: must be own or an Iconify name <prefix>:<name>'],
    ['an icon that is not a text', { action: 'command:dev', icon: 5 }, 'default.icon: must be own or an Iconify name <prefix>:<name>']
  ])('refuses %s', async (_label, action, message) => {
    const configure = await loadApi({ ...settings, default: action })
    expect(apiOf(configure).defaultAction).toBeNull()
    expect(configure.warnings).toEqual([`${API}.${message}.`])
  })

  it('leaves the main command empty when the command it names does not exist', async () => {
    expect(apiOf(await loadApi({ ...settings, default: { action: 'command:ghost' } })).args).toBeNull()
  })
})

describe('directory shortcuts', () => {
  const settings = {
    extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'] } },
    files: { data: { path: 'data' } },
    loadBalancer: { web: { hosts: ['web.example.dev', 'www.example.dev'], target: 5173 } },
    integrations: { mail: { name: 'Mail', url: 'https://mail.example.dev' } }
  }

  it('reads icons and lines naming what the directory declares', async () => {
    const configure = await loadApi({ ...settings, icons: ['integration:mail', 'service:web', 'service:web:1'], lines: ['command:dev', 'files:data'] })
    expect(configure.warnings).toEqual([])
    expect(apiOf(configure).icons).toEqual([
      { type: 'integration', slug: 'mail', index: 0 },
      { type: 'service', slug: 'web', index: 0 },
      { type: 'service', slug: 'web', index: 1 }
    ])
    expect(apiOf(configure).lines).toEqual([
      { type: 'command', slug: 'dev', index: 0 },
      { type: 'files', slug: 'data', index: 0 }
    ])
  })

  it('warns about shortcuts naming nothing of the directory', async () => {
    const configure = await loadApi({ ...settings, icons: ['service:web:2', 'service:web:x', 'files:ghost', 'integration:ghost', 'page:home', 5], lines: 'command:dev' })
    expect(apiOf(configure).icons).toEqual([])
    expect(apiOf(configure).lines).toEqual([])
    expect(configure.warnings).toEqual([
      `${API}.icons[0]: service:web:2 names no integration, command, files or service host of the directory.`,
      `${API}.icons[1]: service:web:x names no integration, command, files or service host of the directory.`,
      `${API}.icons[2]: files:ghost names no integration, command, files or service host of the directory.`,
      `${API}.icons[3]: integration:ghost names no integration, command, files or service host of the directory.`,
      `${API}.icons[4]: page:home names no integration, command, files or service host of the directory.`,
      `${API}.icons[5]: must be <type>:<slug>.`,
      `${API}.lines: must be a list of <type>:<slug>.`
    ])
  })
})

describe('MCP rules of sections and directories', () => {
  it('applies the rules of a section, then of a directory, then of a command', async () => {
    const configure = await loadApi(
      { mcp: { run: 'allow' }, extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'], mcp: { input: 'allow' } } }, files: { data: { path: 'data' } } },
      { mcp: 'deny' }
    )
    expect(configure.warnings).toEqual([])
    const section = configure.projects.main
    const api = apiOf(configure)
    expect(section.mcp).toEqual(rulesOf('deny', 'sections.main'))
    expect(section.restoreRule).toEqual({ level: 'deny', from: 'sections.main' })
    expect(api.mcp).toEqual({ ...rulesOf('deny', 'sections.main'), run: { level: 'allow', from: 'projects.api' } })
    expect(api.restoreRule).toEqual({ level: 'allow', from: 'projects.api' })
    expect(api.extras.dev.mcp).toEqual({
      ...rulesOf('deny', 'sections.main'),
      run: { level: 'allow', from: 'projects.api' },
      input: { level: 'allow', from: 'projects.api.commands.dev' }
    })
    expect(api.files.data.mcp).toEqual({ ...rulesOf('deny', 'sections.main'), run: { level: 'allow', from: 'projects.api' } })
  })

  it('starts the commands of a directory from the rules of commands', async () => {
    const configure = await loadApi({ extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'] } } }, {}, { adt: { mcp: { commands: { run: 'allow' } } } })
    expect(apiOf(configure).extras.dev.mcp.run).toEqual({ level: 'allow', from: 'adt.mcp.commands' })
    expect(apiOf(configure).mcp.run).toEqual({ level: 'ask', from: 'default' })
  })

  it('warns about invalid rules of sections, directories and commands', async () => {
    const configure = await loadApi({ mcp: 'never', extras: { dev: { name: 'Dev', args: ['x'], mcp: { fly: 'allow' } } } }, { mcp: 'keys' })
    expect(configure.warnings).toEqual([
      'projects[main].mcp: keys is for the settings of files only.',
      `${API}.mcp: must be one of allow, keys, ask, deny, or levels by action (read, run, input, control, write).`,
      `${API}.extras[dev].mcp: fly is not an action (read, run, input, control, write).`
    ])
  })
})

describe('setting targets', () => {
  const shared = '/config/config.yml'
  const sections = '/config/sections.yml'
  const local = '/config/config.local.yml'

  /**
   * Gives where the settings of the configuration come from.
   * @returns The origin of the settings.
   */
  function origin (): ConfigOrigin {
    return {
      sources: {
        [configSourceKey(['adt', 'mcp', 'default'])]: [shared, sections, local],
        [configSourceKey(['adt', 'mcp', 'commands'])]: [local],
        [configSourceKey(['adt', 'mcp'])]: [sections, shared],
        [configSourceKey(['sections', 'main'])]: [sections]
      },
      localPath: local,
      sharedPath: shared
    }
  }

  it('gives the last shared file declaring a setting', async () => {
    const configure = await load({}, origin())
    expect(configure.settingTarget(['adt', 'mcp', 'default'])).toEqual({ path: ['adt', 'mcp', 'default'], declaredIn: sections })
  })

  it('gives the first shared file declaring what holds a setting declared by the personal file only', async () => {
    const configure = await load({}, origin())
    expect(configure.settingTarget(['adt', 'mcp', 'commands'])).toEqual({ path: ['adt', 'mcp', 'commands'], declaredIn: sections })
    expect(configure.settingTarget(['sections', 'main', 'mcp'])).toEqual({ path: ['sections', 'main', 'mcp'], declaredIn: sections })
  })

  it('gives the shared configuration for a setting nothing declares', async () => {
    const configure = await load({}, origin())
    expect(configure.settingTarget(['projects', 'api', 'mcp'])).toEqual({ path: ['projects', 'api', 'mcp'], declaredIn: shared })
    expect(configure.localPath).toBe(local)
  })

  it('tells the interfaces where the MCP settings are written', async () => {
    const configure = await load({}, origin())
    const { mcp } = configure.getForClient('2.0.0')
    expect(mcp.localFile).toBe(local)
    expect(Object.keys(mcp.targets)).toEqual(['default', 'commands', 'scripts', 'files', 'terminals', 'certificates', 'devtool', 'integrations', 'ownTerminals', 'shell', 'clients', 'environment'])
    expect(mcp.targets.default).toEqual({ path: ['adt', 'mcp', 'default'], declaredIn: sections })
    expect(mcp.targets.shell).toEqual({ path: ['adt', 'mcp', 'shell', 'level'], declaredIn: sections })
    expect(mcp.targets.environment).toEqual({ path: ['environment', 'mcp'], declaredIn: shared })
  })
})

describe('getForClient', () => {
  it('gives the interfaces the version, names, warnings, sidebar and MCP settings', async () => {
    const configure = await load({ adt: { displayName: 'Web Tools', ports: { server: 7000 }, mcp: { enabled: true } }, passthrough: 'all' })
    const client = configure.getForClient('1.2.3')
    expect(client).toMatchObject({
      version: '1.2.3',
      name: 'web-tools',
      displayName: 'Web Tools',
      warnings: ['passthrough: must be an array.'],
      loadBalancers: [],
      integrations: [],
      projects: {},
      sidebar: configure.adt.sidebar,
      agents: []
    })
    expect(client.mcp).toMatchObject({ enabled: true, port: 7000, certificatesByName: {}, localFile: null })
  })
})

describe('findMcpTarget', () => {
  it('finds the MCP settings the interfaces may change', async () => {
    await writeFile('api/scripts/deploy.sh', '#!/bin/sh\n', 0o755)
    const configure = await loadApi(
      { extras: { dev: { name: 'Dev', args: ['pnpm', 'dev'] } }, scripts: ['scripts'], files: { data: { path: 'data' } } },
      {},
      { loadBalancers: { 'example.dev': { crt: 'a.crt', key: 'a.key' } }, environment: { files: ['app.yml'] } }
    )
    expect(configure.warnings).toEqual([])
    for (const settingPath of [
      ['adt', 'mcp', 'default'],
      ['adt', 'mcp', 'commands'],
      ['adt', 'mcp', 'ownTerminals'],
      ['adt', 'mcp', 'shell', 'level'],
      ['adt', 'mcp', 'clients', 'level'],
      ['environment', 'mcp'],
      ['environment', 'files', '0', 'mcp'],
      ['loadBalancers', 'example.dev', 'mcp'],
      ['sections', 'main', 'mcp'],
      ['projects', 'api', 'mcp'],
      ['projects', 'api', 'commands', 'dev', 'mcp'],
      ['projects', 'api', 'scripts', '0', 'mcp'],
      ['projects', 'api', 'scripts', '0', 'scripts', 'deploy.sh', 'mcp'],
      ['projects', 'api', 'files', 'data', 'mcp']
    ]) {
      expect(configure.findMcpTarget(settingPath)).toEqual({ path: settingPath, declaredIn: null })
    }
  })

  it('finds nothing for other settings', async () => {
    const configure = await loadApi()
    expect(configure.findMcpTarget(['adt', 'mcp', 'shell'])).toBeNull()
    expect(configure.findMcpTarget(['projects', 'api', 'commands', 'ghost', 'mcp'])).toBeNull()
    expect(configure.findMcpTarget([])).toBeNull()
  })
})

describe('variables', () => {
  /**
   * Reads a section holding `api`, serving two hosts on its port `http`, and `web`, whose settings name them.
   * @param web - The settings of the directory `web`.
   * @param root - The other settings of the configuration.
   * @returns The configuration once read.
   */
  async function loadPair (web: Record<string, unknown>, root: Record<string, unknown> = {}): Promise<DevtoolConfigure> {
    return load(sectionConfig({
      api: directory('api', {
        ports: { http: 3000, debug: 9229 },
        extras: { dev: { args: ['pnpm', 'dev', '--port', '%{ADT:PORT:http}'], env: { PORT: '%{ADT:PORT:http}', INSPECT: '%{ADT:PORT:debug}' } } },
        loadBalancer: { web: { hosts: ['api.example.dev', 'docs.example.dev'], target: '%{ADT:PORT:http}' } }
      }),
      web: directory('web', web)
    }, {}, root))
  }

  it('reads the ports of a directory and replaces them in its arguments, environment and targets', async () => {
    const configure = await loadPair({})
    const api = apiOf(configure)
    expect(api.ports).toEqual({ http: 3000, debug: 9229 })
    expect(api.extras.dev.args).toEqual(['pnpm', 'dev', '--port', '3000'])
    expect(api.extras.dev.env).toEqual({ PORT: '3000', INSPECT: '9229' })
    expect(api.loadBalancer.web.targets).toEqual(['http://127.0.0.1:3000/'])
    expect(configure.warnings).toEqual([])
  })

  it('names the folder, ports and hosts of the directory itself and of the others', async () => {
    const configure = await loadPair({
      extras: {
        dev: {
          args: ['run', '%{ADT:DIR}'],
          env: {
            OWN: '%{ADT:DIR}',
            API_DIR: '%{ADT:DIR:api}',
            API_PORT: '%{ADT:PORT:api:http}',
            API_HOST: '%{ADT:HOST:api}',
            DOCS_HOST: '%{ADT:HOST:api:web:1}',
            API_URL: '%{ADT:URL:api:web}',
            DOCS_URL: '%{ADT:URL:api:web:1}'
          }
        }
      }
    })
    const web = configure.projects.main.directories.web.extras.dev
    expect(web.args).toEqual(['run', path.join(workspace, 'web')])
    expect(web.env).toEqual({
      OWN: path.join(workspace, 'web'),
      API_DIR: path.join(workspace, 'api'),
      API_PORT: '3000',
      API_HOST: 'api.example.dev',
      DOCS_HOST: 'docs.example.dev',
      API_URL: 'http://api.example.dev:6731',
      DOCS_URL: 'http://docs.example.dev:6731'
    })
    expect(configure.warnings).toEqual([])
  })

  it('builds hosts from the folders and ports of the directories, and a URL in HTTPS once a certificate is declared', async () => {
    const configure = await load(sectionConfig({
      api: directory('api', { ports: { http: 3000 }, loadBalancer: { web: { host: 'api-%{ADT:PORT:http}.example.dev', target: 3000 } } }),
      web: directory('web', { env: { API: '%{ADT:URL:api}' } })
    }, {}, { adt: { ports: { loadBalancer: 443 } }, loadBalancers: { 'example.dev': { crt: 'x', key: 'y' } } }))
    expect(apiOf(configure).loadBalancer.web.hosts).toEqual(['api-3000.example.dev'])
    expect(configure.projects.main.directories.web.env).toEqual({ API: 'https://api-3000.example.dev' })
  })

  it('replaces the variables of the integrations of the configuration, its sections and its directories', async () => {
    const configure = await loadPair(
      { integrations: { docs: { name: 'Docs', url: '%{ADT:URL:api:web:1}/web' } } },
      { integrations: { api: { name: 'API', url: '%{ADT:URL:api:web}/admin' } } }
    )
    expect(configure.integrations[0].url).toBe('http://api.example.dev:6731/admin')
    expect(configure.projects.main.directories.web.integrations[0].url).toBe('http://docs.example.dev:6731/web')
  })

  it('leaves the variables replaced when a command starts as written, without warning', async () => {
    const configure = await loadPair({ extras: { dev: { args: ['open', '%{ADT:CWD}', '%{ADT:PROMPT}'] } } })
    expect(configure.projects.main.directories.web.extras.dev.args).toEqual(['open', '%{ADT:CWD}', '%{ADT:PROMPT}'])
    expect(configure.warnings).toEqual([])
  })

  it('warns about each variable naming nothing, left as written', async () => {
    const args = [
      '%{ADT:PORT:nope}', '%{ADT:PORT:ghost:http}', '%{ADT:PORT}', '%{ADT:DIR:ghost}', '%{ADT:HOST:ghost}', '%{ADT:HOST:api:nope}',
      '%{ADT:HOST:api:web:7}', '%{ADT:HOST:api:web:x}', '%{ADT:WORKTREE:a:b:c}', '%{ADT:BRANCH:x}'
    ]
    const configure = await loadPair({ ports: { http: 4000 }, extras: { dev: { args } } })
    expect(configure.projects.main.directories.web.extras.dev.args).toEqual(args)
    const web = 'projects[main].directories[web]'
    expect(configure.warnings).toEqual([
      `${web}: %{ADT:PORT:nope} names no port.`,
      `${web}: %{ADT:PORT:ghost:http} names no project.`,
      `${web}: %{ADT:PORT} must be %{ADT:PORT:<name>} or %{ADT:PORT:<project>:<name>}.`,
      `${web}: %{ADT:DIR:ghost} names no project.`,
      `${web}: %{ADT:HOST:ghost} names no project.`,
      `${web}: %{ADT:HOST:api:nope} names no service of the project.`,
      `${web}: %{ADT:HOST:api:web:7} names no host 7.`,
      `${web}: %{ADT:HOST:api:web:x} must end with the index of a host, a number.`,
      `${web}: %{ADT:WORKTREE:a:b:c} takes at most a prefix and a suffix.`,
      `${web}: %{ADT:BRANCH:x} takes no part.`
    ])
  })

  it('warns about a host naming a host, and about a project of several services named without its service', async () => {
    const configure = await load(sectionConfig({
      api: directory('api', { loadBalancer: { a: { host: 'a.example.dev', target: 3000 }, b: { host: '%{ADT:HOST:api:a}', target: 3001 } } }),
      web: directory('web', { env: { API: '%{ADT:HOST:api}' } })
    }))
    expect(apiOf(configure).loadBalancer.b.hosts).toEqual(['%{ADT:HOST:api:a}'])
    expect(configure.warnings).toEqual([
      'projects[main].directories[api]: %{ADT:HOST:api:a} cannot name a host in a host.',
      'projects[main].directories[web]: %{ADT:HOST:api} names a project with 2 services, name one: <project>:<service>.'
    ])
  })

  it('warns about invalid ports and keeps the valid ones', async () => {
    const configure = await loadApi({ ports: { 'http': 3000, 'a:b': 3001, 'big': 70000, 'text': '3002', 'zero': 0 } })
    expect(apiOf(configure).ports).toEqual({ http: 3000 })
    expect(configure.warnings).toEqual([
      `${API}.ports.a:b: must be a name of letters, digits, -, _ or ..`,
      `${API}.ports.big: must be a port between 1 and 65535.`,
      `${API}.ports.text: must be a port between 1 and 65535.`,
      `${API}.ports.zero: must be a port between 1 and 65535.`
    ])
    expect(hasWarning(await loadApi({ ports: [3000] }), /ports: must be a map of names to ports/)).toBe(true)
  })

  it('gives a directory without ports none', async () => {
    expect(apiOf(await loadApi()).ports).toEqual({})
  })

  it('takes a name its maps do not hold, such as constructor, for a name naming nothing', async () => {
    const args = ['%{ADT:HOST:constructor}', '%{ADT:PORT:constructor}', '%{ADT:PORT:api:constructor}', '%{ADT:DIR:toString}']
    const configure = await loadPair({ extras: { dev: { args } } })
    expect(configure.projects.main.directories.web.extras.dev.args).toEqual(args)
    expect(configure.warnings).toEqual([
      'projects[main].directories[web]: %{ADT:HOST:constructor} names no project.',
      'projects[main].directories[web]: %{ADT:PORT:constructor} names no port.',
      'projects[main].directories[web]: %{ADT:PORT:api:constructor} names no port.',
      'projects[main].directories[web]: %{ADT:DIR:toString} names no project.'
    ])
  })

  it('never inserts a value holding the braces of value blocks, so a folder never becomes a command', async () => {
    await makeFolder('{{$(id)}}')
    const configure = await load(sectionConfig({
      api: directory('api'),
      odd: directory('odd', { path: '{{$(id)}}' }),
      web: directory('web', { extras: { dev: { args: ['echo', '%{ADT:DIR:odd}', '%{ADT:DIR:api}'] } } })
    }))
    expect(configure.projects.main.directories.web.extras.dev.args).toEqual(['echo', '%{ADT:DIR:odd}', path.join(workspace, 'api')])
    expect(configure.projects.main.directories.web.extras.dev.automated).toBe(false)
    expect(hasWarning(configure, /%\{ADT:DIR:odd\} gives a value holding \{ or \}/)).toBe(true)
  })
})

describe('worktrees', () => {
  let root: string

  /**
   * Runs git in a folder, without the configuration of the machine.
   * @param cwd - The folder.
   * @param args - The arguments of git.
   */
  function git (cwd: string, ...args: string[]): void {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
    execFileSync('git', args, { cwd, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' })
  }

  /**
   * Reads a configuration with the worktrees of its repositories, every port free.
   * @param raw - The raw configuration.
   * @param state - Keeps the ports given to the worktrees.
   * @returns The configuration once read.
   */
  async function loadWithWorktrees (raw: Record<string, unknown>, state = new WorktreeState(null, true, async () => true)): Promise<DevtoolConfigure> {
    const configure = new DevtoolConfigure(raw, undefined, state)
    await configure.reconfigure()
    return configure
  }

  /**
   * Builds the section `main` holding `api`, on its port `http`, and `web`, offering the worktrees of the workspace.
   * @param section - The other settings of the section.
   * @param web - The other settings of `web`.
   * @returns The raw configuration.
   */
  function worktreeConfig (section: Record<string, unknown> = {}, web: Record<string, unknown> = {}): Record<string, unknown> {
    return sectionConfig({
      api: directory('api', {
        ports: { http: 3000 },
        extras: { dev: { args: ['serve', '%{ADT:PORT:http}'], env: { ROOT: '%{ADT:ROOT}', BRANCH: '%{ADT:BRANCH}', NAME: '%{ADT:WORKTREE}' } } },
        loadBalancer: { web: { host: 'api%{ADT:WORKTREE:-}.example.dev', target: '%{ADT:PORT:http}' }, shared: { host: 'ws.example.dev', target: '%{ADT:PORT:http}' } }
      }),
      web: directory('web', { env: { API: '%{ADT:URL:api:web}' }, ...web })
    }, { worktrees: true, ...section })
  }

  beforeEach(async () => {
    root = await fs.realpath(workspace)
    await writeFile('api/.keep', '')
    await writeFile('web/.keep', '')
    git(root, 'init', '-q', '-b', 'main')
    git(root, 'add', '.')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init')
    git(root, 'worktree', 'add', '-q', path.join(root, '.worktrees', 'Feature Login'), '-b', 'feat/login')
  })

  it('copies the section into each worktree, its directories in their folders there with ports and hosts of their own', async () => {
    const configure = await loadWithWorktrees(worktreeConfig())
    const feature = path.join(root, '.worktrees', 'Feature Login')
    const copy = configure.projects['main@feature-login']
    expect(copy.worktree).toEqual({ name: 'feature-login', branch: 'feat/login', path: feature, repository: path.join(root, '.git'), base: 'main', source: root, copy: [] })
    expect(copy.path).toBe(feature)
    expect(copy.directories.api).toMatchObject({ path: path.join(feature, 'api'), ports: { http: 20000 }, repository: path.join(root, '.git') })
    expect(copy.directories.api.extras.dev.args).toEqual(['serve', '20000'])
    expect(copy.directories.api.extras.dev.env).toEqual({ ROOT: feature, BRANCH: 'feat/login', NAME: 'feature-login' })
    expect(copy.directories.api.loadBalancer.web).toMatchObject({ hosts: ['api-feature-login.example.dev'], targets: ['http://127.0.0.1:20000/'], sharedHosts: [] })
    expect(copy.directories.web.env).toEqual({ API: 'http://api-feature-login.example.dev:6731' })

    const api = apiOf(configure)
    expect(api.extras.dev.env).toEqual({ ROOT: root, BRANCH: 'main', NAME: '' })
    expect(api).toMatchObject({ repository: path.join(root, '.git'), ports: { http: 3000 } })
    expect(api.loadBalancer.web.hosts).toEqual(['api.example.dev'])
    expect(configure.projects.main.worktree).toBeNull()
    expect(configure.adt.sidebar.sections).toEqual(['main'])
    expect(configure.worktreeRepositories).toEqual([path.join(root, '.git')])
    expect(copy.mcpTarget.path).toEqual(['sections', 'main', 'mcp'])
    expect(configure.warnings).toEqual([])
  })

  it('keeps the ports given before when no port can be given, with a warning, and leaves out the projects still needing one', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-state-locked-'))
    const file = path.join(folder, 'worktrees.json')
    try {
      await loadWithWorktrees(worktreeConfig(), new WorktreeState(file, true, async () => true))
      await fs.chmod(folder, 0o500)
      const kept = await loadWithWorktrees(worktreeConfig(), new WorktreeState(file, true, async () => true))
      expect(hasWarning(kept, /^adt\.worktrees: the ports of the worktrees cannot be given, those given before are used: .*EACCES/)).toBe(true)
      expect(kept.projects['main@feature-login'].directories.api.ports).toEqual({ http: 20000 })

      await fs.chmod(folder, 0o700)
      await fs.rm(file)
      await fs.chmod(folder, 0o500)
      const unknown = await loadWithWorktrees(worktreeConfig(), new WorktreeState(file, true, async () => true))
      expect(unknown.projects['main@feature-login'].directories.api).toBeUndefined()
      expect(unknown.projects['main@feature-login'].directories.web).toBeDefined()
      expect(hasWarning(unknown, /^projects\[main\]\.directories\[api\]: no port is given yet for the worktree feature-login/)).toBe(true)
    } finally {
      await fs.chmod(folder, 0o700)
      await fs.rm(folder, { recursive: true, force: true })
    }
  })

  it('tells the hosts a worktree shares with the section, and the worktree serving each of them', async () => {
    const state = new WorktreeState(null, true, async () => true)
    const serving = { repository: path.join(root, '.git'), worktree: path.join(root, '.worktrees', 'Feature Login') }
    await state.serve(['main:api:shared:ws.example.dev', 'main:api:shared:other.example.dev', 'main:api:web:api.example.dev'], serving)
    const configure = await loadWithWorktrees(worktreeConfig(), state)
    expect(configure.projects['main@feature-login'].directories.api.loadBalancer.shared.sharedHosts).toEqual(['ws.example.dev'])
    expect(apiOf(configure).loadBalancer.shared.servedBy).toEqual({ 'ws.example.dev': 'feature-login' })
    expect(apiOf(configure).loadBalancer.web.servedBy).toEqual({})
  })

  describe('dependencies of projects', () => {
    const API_VARIABLES = { API_URL: '%{ADT:URL:api:web}', API_HOST: '%{ADT:HOST:api:web}', API_PORT: '%{ADT:PORT:api:http}', API_DIR: '%{ADT:DIR:api}', OWN: '%{ADT:DIR:web}' }

    /**
     * Builds the section `main` whose projects `web` and `app` both take values of `api`.
     * @returns The raw configuration.
     */
    function dependentConfig (): Record<string, unknown> {
      const config = worktreeConfig({}, { env: API_VARIABLES })
      const section = (config.projects as Record<string, Record<string, Record<string, unknown>>>).main
      section.directories.app = directory('app', { path: 'web', env: { API_URL: '%{ADT:URL:api:web}' } })
      return config
    }

    it('lists each value a project takes from another project once, from the copy in the same worktree by default', async () => {
      const configure = await loadWithWorktrees(dependentConfig())
      const feature = path.join(root, '.worktrees', 'Feature Login')
      const base = configure.projects.main.directories.web
      expect(base.dependencies).toEqual([
        { key: 'api:service:web', project: 'api', kind: 'service', name: 'web', value: 'api.example.dev', from: null, chosen: false, worktrees: ['feature-login'], unavailable: null },
        { key: 'api:port:http', project: 'api', kind: 'port', name: 'http', value: '3000', from: null, chosen: false, worktrees: ['feature-login'], unavailable: null },
        { key: 'api:dir', project: 'api', kind: 'dir', name: null, value: path.join(workspace, 'api'), from: null, chosen: false, worktrees: ['feature-login'], unavailable: null }
      ])
      const copy = configure.projects['main@feature-login'].directories.web
      expect(copy.dependencies.map(dependency => [dependency.key, dependency.value, dependency.from])).toEqual([
        ['api:service:web', 'api-feature-login.example.dev', 'feature-login'],
        ['api:port:http', '20000', 'feature-login'],
        ['api:dir', path.join(feature, 'api'), 'feature-login']
      ])
      expect(copy.env).toMatchObject({ API_HOST: 'api-feature-login.example.dev', API_PORT: '20000', API_DIR: path.join(feature, 'api') })
      expect(configure.warnings).toEqual([])
    })

    it('takes a value from the copy chosen for that project and that place only, the other projects and values keeping theirs', async () => {
      const state = new WorktreeState(null, true, async () => true)
      const feature = { repository: path.join(root, '.git'), worktree: path.join(root, '.worktrees', 'Feature Login') }
      await state.depend([
        { section: 'main', project: 'web', owner: feature, dependency: 'api:service:web', source: null },
        { section: 'main', project: 'web', owner: null, dependency: 'api:port:http', source: feature }
      ])
      const configure = await loadWithWorktrees(dependentConfig(), state)

      const copy = configure.projects['main@feature-login'].directories
      expect(copy.web.env).toMatchObject({ API_URL: 'http://api.example.dev:6731', API_HOST: 'api.example.dev', API_PORT: '20000' })
      expect(copy.web.dependencies[0]).toMatchObject({ key: 'api:service:web', value: 'api.example.dev', from: null, chosen: true })
      expect(copy.app.env).toEqual({ API_URL: 'http://api-feature-login.example.dev:6731' })

      const base = configure.projects.main.directories
      expect(base.web.env).toMatchObject({ API_URL: 'http://api.example.dev:6731', API_PORT: '20000', API_DIR: path.join(workspace, 'api') })
      expect(base.web.dependencies[1]).toMatchObject({ key: 'api:port:http', value: '20000', from: 'feature-login', chosen: true })
      expect(base.app.env).toEqual({ API_URL: 'http://api.example.dev:6731' })
    })

    it('gives the default value, telling the worktree chosen holds no copy of the project', async () => {
      git(root, 'worktree', 'add', '-q', path.join(root, '.worktrees', 'other'), '-b', 'other')
      await fs.rm(path.join(root, '.worktrees', 'other', 'api'), { recursive: true })
      const state = new WorktreeState(null, true, async () => true)
      const repository = path.join(root, '.git')
      await state.depend([
        { section: 'main', project: 'web', owner: null, dependency: 'api:port:http', source: { repository, worktree: path.join(root, '.worktrees', 'other') } },
        { section: 'main', project: 'web', owner: null, dependency: 'api:dir', source: { repository: '/elsewhere/.git', worktree: '/elsewhere/wt' } }
      ])
      const configure = await loadWithWorktrees(dependentConfig(), state)
      const web = configure.projects.main.directories.web
      expect(web.env).toMatchObject({ API_PORT: '3000', API_DIR: path.join(workspace, 'api') })
      expect(web.dependencies.slice(1)).toEqual([
        expect.objectContaining({ key: 'api:port:http', from: null, chosen: false, worktrees: ['feature-login'], unavailable: 'other' }),
        expect.objectContaining({ key: 'api:dir', from: null, chosen: false, unavailable: '/elsewhere/wt' })
      ])
    })
  })

  describe('hosts naming %{ADT:WORKTREE_SHARED}', () => {
    /**
     * Builds the section `main` holding `api`, whose service `web` declares the hosts given, and `web` calling it.
     * @param hosts - The hosts of the service, as written.
     * @param env - The other variables of the environment of `web`.
     * @param port - The port `http` of `api`.
     * @param root - The other settings of the configuration.
     * @returns The raw configuration.
     */
    function sharedConfig (hosts: string[], env: Record<string, string> = {}, port = 3000, root: Record<string, unknown> = {}): Record<string, unknown> {
      return sectionConfig({
        api: directory('api', {
          ports: { http: port },
          extras: { dev: { args: ['serve'], env: { NAME: '%{ADT:WORKTREE_SHARED:-}' } } },
          loadBalancer: { web: { hosts, target: '%{ADT:PORT:http}' } }
        }),
        web: directory('web', { env: { HOST: '%{ADT:HOST:api:web}', URL: '%{ADT:URL:api:web}', ...env } })
      }, { worktrees: true }, root)
    }

    it('gives the host once in the section, and in a worktree its own host first, then the host of the section, shared', async () => {
      const configure = await loadWithWorktrees(sharedConfig(['api%{ADT:WORKTREE_SHARED:-}.example.dev']))
      expect(apiOf(configure).loadBalancer.web).toMatchObject({ hosts: ['api.example.dev'], sharedHosts: [], servedBy: {} })
      expect(apiOf(configure).extras.dev.env).toEqual({ NAME: '' })
      expect(configure.projects.main.directories.web.env).toMatchObject({ HOST: 'api.example.dev', URL: 'http://api.example.dev:6731' })

      const copy = configure.projects['main@feature-login'].directories
      expect(copy.api.loadBalancer.web).toMatchObject({ hosts: ['api-feature-login.example.dev', 'api.example.dev'], sharedHosts: ['api.example.dev'] })
      expect(copy.api.extras.dev.env).toEqual({ NAME: '-feature-login' })
      expect(copy.web.env).toMatchObject({ HOST: 'api-feature-login.example.dev', URL: 'http://api-feature-login.example.dev:6731' })
      expect(configure.warnings).toEqual([])
    })

    it('keeps one host per declaration for the variables, adds each host of the section once and keeps prefixes and suffixes', async () => {
      const configure = await loadWithWorktrees(sharedConfig(['api%{ADT:WORKTREE_SHARED:-}.example.dev', 'api.example.dev', '%{ADT:WORKTREE_SHARED::-}docs.example.dev'], { LAST: '%{ADT:HOST:api:web:2}' }))
      expect(apiOf(configure).loadBalancer.web.hosts).toEqual(['api.example.dev', 'api.example.dev', 'docs.example.dev'])
      const copy = configure.projects['main@feature-login'].directories
      expect(copy.api.loadBalancer.web).toMatchObject({
        hosts: ['api-feature-login.example.dev', 'api.example.dev', 'feature-login-docs.example.dev', 'docs.example.dev'],
        sharedHosts: ['api.example.dev', 'docs.example.dev']
      })
      expect(copy.web.env).toMatchObject({ LAST: 'feature-login-docs.example.dev' })
      expect(configure.projects.main.directories.web.env).toMatchObject({ LAST: 'docs.example.dev' })
    })

    it('routes each host of the section to the section until the worktree serves it, and back once given back', async () => {
      const servers: http.Server[] = []
      const answering = async (body: string): Promise<number> => {
        const server = http.createServer((_request, response) => {
          response.end(body)
        })
        servers.push(server)
        await new Promise<void>(resolve => {
          server.listen(0, '127.0.0.1', resolve)
        })
        return (server.address() as AddressInfo).port
      }
      const proxy = new DevtoolProxy()
      try {
        const sectionPort = await answering('section')
        const worktreePort = await answering('worktree')
        const ask = async (host: string): Promise<string> => new Promise((resolve, reject) => {
          http.get({ host: '127.0.0.1', port: proxy.address()!.port, path: '/', headers: { host } }, response => {
            let text = ''
            response.on('data', (chunk: Buffer) => (text += chunk.toString()))
            response.on('end', () => resolve(text))
          }).on('error', reject)
        })
        const state = new WorktreeState(null, true, async () => true)
        const raw = sharedConfig(['api%{ADT:WORKTREE_SHARED:-}.example.dev', 'docs%{ADT:WORKTREE_SHARED:-}.example.dev'], {}, sectionPort, { adt: { worktrees: { ports: `${worktreePort}-${worktreePort}` } } })
        const route = async (): Promise<string[]> => {
          proxy.reload((await loadWithWorktrees(raw, state)).runtimeConfig)
          if (!proxy.listening) {
            proxy.listen(0)
          }
          return [await ask('api.example.dev'), await ask('docs.example.dev'), await ask('api-feature-login.example.dev')]
        }

        expect(await route()).toEqual(['section', 'section', 'worktree'])
        await state.serve(['main:api:web:api.example.dev'], { repository: path.join(root, '.git'), worktree: path.join(root, '.worktrees', 'Feature Login') })
        expect(await route()).toEqual(['worktree', 'section', 'worktree'])
        await state.serve(['main:api:web:api.example.dev'], null)
        expect(await route()).toEqual(['section', 'section', 'worktree'])
      } finally {
        await proxy.close()
        await Promise.all(servers.map(async server => new Promise(resolve => {
          server.close(resolve)
        })))
      }
    })
  })

  it('leaves out of the worktrees a project with worktrees: false, a project missing from a worktree and a section without worktrees', async () => {
    await makeFolder('docs')
    const raw = worktreeConfig({}, { worktrees: false })
    const section = toRecordOf(raw.projects).main
    toRecordOf(section.directories).docs = directory('docs')
    toRecordOf(raw.projects).other = { name: 'Other', path: workspace, directories: { api2: directory('api2', { path: 'api' }) } }
    const configure = await loadWithWorktrees(raw)
    expect(Object.keys(configure.projects['main@feature-login'].directories)).toEqual(['api'])
    expect(configure.projects['other@feature-login']).toBeUndefined()
    expect(configure.projects.other.directories.api2.repository).toBeNull()
  })

  it('stamps what each worktree has checked out, giving a worktree whose files are not checked out yet the projects whose folder is already there', async () => {
    const pending = path.join(root, '.worktrees', 'pending')
    const admin = path.join(root, '.git', 'worktrees', 'pending')
    const feature = path.join(root, '.git', 'worktrees', 'Feature-Login')
    git(root, 'worktree', 'add', '-q', '--no-checkout', '--detach', pending, 'HEAD')
    await fs.mkdir(path.join(pending, 'api'))
    const reading = await loadWithWorktrees(worktreeConfig())
    expect(Object.keys(reading.worktreeCheckouts).sort()).toEqual([path.join(root, '.git'), feature, admin].sort())
    expect(Object.keys(reading.projects['main@pending'].directories)).toEqual(['api'])

    git(pending, 'reset', '-q', '--hard')
    const read = await loadWithWorktrees(worktreeConfig())
    expect(read.worktreeCheckouts[admin]).not.toBe(reading.worktreeCheckouts[admin])
    expect(read.worktreeCheckouts[feature]).toBe(reading.worktreeCheckouts[feature])
    expect(Object.keys(read.projects['main@pending'].directories)).toEqual(['api', 'web'])
  })

  it('reads no worktree without a place keeping their ports', async () => {
    const configure = await load(worktreeConfig())
    expect(Object.keys(configure.projects)).toEqual(['main'])
    expect(configure.worktreeRepositories).toEqual([])
  })

  it('leaves a project out of a worktree when no port of the range is left for it', async () => {
    const configure = await loadWithWorktrees({ ...worktreeConfig(), adt: { worktrees: { ports: '3000-3000' } } })
    expect(configure.projects['main@feature-login'].directories.api).toBeUndefined()
    expect(configure.projects['main@feature-login'].directories.web).toBeDefined()
    expect(configure.warnings).toEqual(['projects[main].directories[api]: no port of adt.worktrees.ports is left for the worktree feature-login, the project is left out of it.'])
  })

  it('leaves the pull requests and issues of a project to the project itself, and keeps its other integrations in the worktree', async () => {
    const configure = await loadWithWorktrees(worktreeConfig({}, {
      integrations: {
        pulls: { name: 'Pulls', type: 'pullRequests', url: 'https://github.com/example/app' },
        admin: { name: 'Admin', url: '%{ADT:URL:api:web}/admin' }
      }
    }))
    expect(configure.projects['main@feature-login'].directories.web.integrations.map(integration => [integration.slug, integration.url])).toEqual([['admin', 'http://api-feature-login.example.dev:6731/admin']])
    expect(configure.projects.main.directories.web.integrations.map(integration => integration.slug)).toEqual(['pulls', 'admin'])
  })

  it('warns about invalid worktree settings and port ranges', async () => {
    const configure = await loadWithWorktrees({ ...worktreeConfig({ worktrees: 'yes' }, { worktrees: 'no' }), adt: { worktrees: { ports: '9-2' } } })
    expect(configure.warnings).toEqual(expect.arrayContaining([
      'adt.worktrees.ports: must be <from>-<to>, ports between 1 and 65535, 20000-29999 is used.',
      'projects[main].worktrees: must be true, false or { copy: [ <patterns> ] }.',
      'projects[main].directories[web].worktrees: must be false, leaving the project out of the worktrees, or true.'
    ]))
    expect(configure.adt.worktrees.ports).toEqual({ from: 20000, to: 29999 })
  })

  it('reads the patterns of the local files copied to the worktrees, leaving out the invalid ones', async () => {
    const configure = await loadWithWorktrees(worktreeConfig({ worktrees: { copy: ['services/*/.env', '../secret'] } }))
    expect(configure.projects['main@feature-login'].worktree?.copy).toEqual(['services/*/.env'])
    expect(hasWarning(configure, /projects\[main\]\.worktrees\.copy: "\.\.\/secret"/)).toBe(true)
  })

  it('leaves out a branch holding characters a shell reads', async () => {
    git(root, 'checkout', '-q', '-b', 'fix$(id);x')
    const configure = await loadWithWorktrees(worktreeConfig())
    expect(apiOf(configure).extras.dev.env.BRANCH).toBe('%{ADT:BRANCH}')
    expect(hasWarning(configure, /%\{ADT:BRANCH\} names a branch holding characters a shell reads/)).toBe(true)
  })

  it('copies to a worktree the local files of each section only, as its own worktrees.copy lists them', async () => {
    await makeFolder('docs')
    const raw = worktreeConfig({ worktrees: { copy: ['api/.env'] } })
    toRecordOf(raw.projects).other = { name: 'Other', path: workspace, worktrees: { copy: ['web/.env'] }, directories: { docs: directory('docs') } }
    await writeFile('docs/.keep', '')
    git(root, 'add', '.')
    git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'docs')
    git(path.join(root, '.worktrees', 'Feature Login'), 'merge', '-q', '--ff-only', 'main')
    const configure = await loadWithWorktrees(raw)
    expect(configure.projects['main@feature-login'].worktree?.copy).toEqual(['api/.env'])
    expect(configure.projects['other@feature-login'].worktree?.copy).toEqual(['web/.env'])
  })

  it('never routes to a worktree a host another service of the section serves, warning that what calls it reaches that service', async () => {
    const configure = await loadWithWorktrees(sectionConfig({
      api: directory('api', { ports: { http: 3000 }, loadBalancer: { api: { hosts: ['api%{ADT:WORKTREE:-}.example.dev', 'docs.example.dev'], target: '%{ADT:PORT:http}' } } }),
      web: directory('web', { worktrees: false, loadBalancer: { web: { hosts: ['web.example.dev', 'api-feature-login.example.dev'], target: 5173 } } })
    }, { worktrees: true }))
    const copy = configure.projects['main@feature-login'].directories.api.loadBalancer.api
    expect(copy.hosts).toEqual(['docs.example.dev'])
    expect(copy.sharedHosts).toEqual(['docs.example.dev'])
    expect(configure.warnings).toContain('projects[main@feature-login].directories[api].services[api]: api-feature-login.example.dev is a host of another service of the sections, the worktree does not serve it and what calls it reaches that service.')
  })

  it('warns once when git cannot run, leaving the worktrees, branch and root out', async () => {
    const pathVariable = process.env.PATH
    process.env.PATH = path.join(root, 'no-git')
    try {
      const configure = await loadWithWorktrees(worktreeConfig())
      expect(Object.keys(configure.projects)).toEqual(['main'])
      expect(configure.warnings.filter(warning => warning.startsWith('git: '))).toHaveLength(1)
    } finally {
      process.env.PATH = pathVariable
    }
  })
})

describe('home page', () => {
  /**
   * Reads a configuration with the integration `mail`, and the projects `api`, with a command, and `absent`, whose
   * folder is missing.
   * @param home - The raw home page.
   * @returns The blocks and the warnings about them.
   */
  async function loadHome (home: unknown): Promise<{ home: HomeBlock[], warnings: string[] }> {
    const extras = { seed: { args: ['./seed.sh'] } }
    const configure = await load(sectionConfig({ api: directory('api', { extras }), absent: directory('absent', { extras }) }, {}, { integrations: { mail: { name: 'Mail', url: 'https://mail.example.dev' } }, adt: { home } }))
    return { home: configure.adt.home, warnings: configure.warnings.filter(warning => warning.startsWith('adt.home')) }
  }

  it('shows what needs attention, what runs, every integration and the pull requests of the person unless it is declared', async () => {
    const { home } = await loadHome(undefined)
    expect(home.map(block => block.type)).toEqual(['attention', 'running', 'links', 'pullRequests'])
    expect(home[2]).toMatchObject({ links: null })
    expect(home[3]).toMatchObject({ filters: [{ slug: 'review-requested' }, { slug: 'mine' }] })
    expect((await loadHome([])).warnings).toEqual(['adt.home: must be a map of blocks, the default blocks are shown.'])
    expect((await loadHome({})).home).toEqual([])
  })

  it('reads the blocks in order, several of a type each with its own filters and places', async () => {
    const { home, warnings } = await loadHome({
      tools: { type: 'links', name: 'Tools', links: ['integration:mail', 'command:api/seed', 'command:absent/seed'] },
      reviews: { type: 'pullRequests', size: 'half', limit: 10, only: ['section:main', 'project:elsewhere'], ignore: ['project:api'], filters: { ready: { name: 'Ready', labels: ['ready'], reviewer: true } } },
      mine: { type: 'issues' }
    })
    expect(warnings).toEqual([])
    expect(home).toMatchObject([
      { slug: 'tools', type: 'links', name: 'Tools', links: [{ type: 'integration', slug: 'mail' }, { type: 'command', projectSlug: 'main', directorySlug: 'api', slug: 'seed' }] },
      { slug: 'reviews', name: null, size: 'half', limit: 10, only: [{ type: 'section', slug: 'main' }, { type: 'project', slug: 'elsewhere' }], ignore: [{ type: 'project', slug: 'api' }], filters: [{ slug: 'ready', name: 'Ready', criteria: { states: ['open'], labels: ['ready'], reviewer: true } }] },
      { slug: 'mine', size: 'full', limit: null, only: null, ignore: [], filters: [{ slug: 'assigned' }, { slug: 'mine' }] }
    ])
  })

  it('warns about what a block cannot take, a wrong place never showing everything', async () => {
    const { home, warnings } = await loadHome({
      unknown: { type: 'charts' },
      running: { type: 'running', filters: {}, limit: 0, only: ['api'] },
      tools: { type: 'links', size: 'wide', only: ['project:api'], links: ['integration:nothing', 'command:api/nothing', 'mail'] },
      reviews: { type: 'pullRequests', filters: { ready: { name: 'Ready', badge: true } } }
    })
    expect(home).toMatchObject([
      { slug: 'running', limit: null, only: [] },
      { slug: 'tools', size: 'full', only: null, links: [] },
      { slug: 'reviews', filters: [{ slug: 'review-requested' }, { slug: 'mine' }] }
    ])
    expect(warnings.map(warning => warning.split(': ')[0])).toEqual([
      'adt.home.unknown.type',
      'adt.home.running.filters', 'adt.home.running.limit', 'adt.home.running.only[0]',
      'adt.home.tools.only', 'adt.home.tools.size', 'adt.home.tools.links[0]', 'adt.home.tools.links[1]', 'adt.home.tools.links[2]',
      'adt.home.reviews.filters.ready.badge', 'adt.home.reviews.filters'
    ])
  })
})

describe('bootstrap', () => {
  const SETUP = { name: 'Set up', args: ['./setup.sh'], env: { CHANNEL: 'stable' }, prompt: true, shell: '/bin/zsh', killSignal: 'SIGINT', unless: ['test', '-d', 'ready'] }

  /**
   * Reads a configuration whose project `api` has the commands of a setup.
   * @param bootstrap - The raw bootstrap.
   * @param root - The other settings of the configuration.
   * @returns The configuration once read.
   */
  async function loadBootstrap (bootstrap: unknown, root: Record<string, unknown> = {}): Promise<DevtoolConfigure> {
    const extras = {
      'setup': SETUP,
      'check': { args: ['./check.sh'], env: { CHECKED: '1' } },
      'channel': { args: ['./channel.sh', { name: 'channel', choices: ['stable', 'beta'] }] },
      'server': { args: ['./server.sh'], detached: true },
      'tools/lint': { args: ['./lint.sh'] }
    }
    return load(sectionConfig({ api: directory('api', { env: { NODE_ENV: 'development' }, extras }), absent: directory('absent', { extras }) }, {}, { workspace, ...root, bootstrap }))
  }

  it('checks nothing unless it is declared', async () => {
    expect((await load(sectionConfig({}))).bootstrap).toEqual([])
  })

  it('reads the commands of a project with what they declare, the check by a command running as that command does', async () => {
    const configure = await loadBootstrap({ tools: { action: 'command:api/setup', check: 'command:api/check', startup: true, cron: '0 9 * * *' } })
    expect(configure.warnings.filter(warning => warning.startsWith('bootstrap'))).toEqual([])
    expect(configure.bootstrap).toMatchObject([{
      slug: 'tools',
      name: 'Set up',
      startup: true,
      cron: '0 9 * * *',
      confirm: true,
      prompt: true,
      action: { target: { projectSlug: 'main', directorySlug: 'api', slug: 'setup' }, args: ['./setup.sh'], env: { NODE_ENV: 'development', CHANNEL: 'stable' }, cwd: path.join(workspace, 'api'), shell: '/bin/zsh', killSignal: 'SIGINT', automation: { unless: ['test', '-d', 'ready'] } },
      check: { target: { slug: 'check' }, args: ['./check.sh'], env: { NODE_ENV: 'development', CHECKED: '1' }, cwd: path.join(workspace, 'api') }
    }])
  })

  it('reads command lines of its own, run in its folder with its environment, the workspace and a terminal by default', async () => {
    const setup = await makeFolder('setup')
    const configure = await loadBootstrap({
      tools: { name: 'Tools', path: 'setup', env: { TOKEN: '{{ $(printf token) }}' }, action: ['node', 'install.mjs', 2], check: ['node', 'check.mjs'], cron: '@daily', confirm: false, prompt: true },
      plain: { action: ['./install.sh'], check: 'command:api/check', startup: true, cron: null, env: null }
    })
    expect(configure.warnings.filter(warning => warning.startsWith('bootstrap'))).toEqual([])
    expect(configure.bootstrap).toMatchObject([
      { name: 'Tools', confirm: false, prompt: true, action: { target: null, args: ['node', 'install.mjs', '2'], env: { TOKEN: '{{ $(printf token) }}' }, cwd: setup }, check: { target: null, args: ['node', 'check.mjs'], env: { TOKEN: '{{ $(printf token) }}' }, cwd: setup } },
      { name: 'plain', cron: null, confirm: true, prompt: false, action: { cwd: workspace, env: {} }, check: { target: { slug: 'check' }, cwd: path.join(workspace, 'api') } }
    ])
    expect(configure.bootstrap[0].check.automation).not.toBeNull()
  })

  it('runs a check given as a command line where the command of its project runs, and takes the settings of the entry first', async () => {
    const [entry] = (await loadBootstrap({ tools: { name: 'Tools', action: 'command:api/tools/lint', check: ['./check.sh'], startup: true, prompt: true } })).bootstrap
    expect(entry).toMatchObject({ name: 'Tools', prompt: true, action: { target: { directorySlug: 'api', slug: 'tools/lint' } }, check: { target: null, cwd: path.join(workspace, 'api'), env: { NODE_ENV: 'development' } } })
  })

  it('ignores without a word the entries of a project that is not on this machine, taken once it is there', async () => {
    const configure = await loadBootstrap({
      unknown: { action: 'command:nowhere/setup', check: ['true'], startup: true },
      absent: { action: 'command:absent/setup', check: ['true'], startup: true },
      check: { action: ['true'], check: 'command:absent/check', startup: true }
    })
    expect(configure.bootstrap).toEqual([])
    expect(configure.warnings.filter(warning => warning.startsWith('bootstrap'))).toEqual([])

    await makeFolder('absent')
    await configure.reconfigure()
    expect(configure.bootstrap.map(entry => entry.slug)).toEqual(['absent', 'check'])
  })

  it('ignores with a warning the entries that cannot work', async () => {
    const valid = { action: ['true'], check: ['true'], startup: true }
    const configure = await loadBootstrap({
      command: { ...valid, action: 'command:api/nothing' },
      form: { ...valid, action: 'setup' },
      action: { check: ['true'], startup: true },
      check: { action: ['true'], startup: true },
      detached: { ...valid, action: 'command:api/server' },
      input: { ...valid, check: 'command:api/channel' },
      cron: { ...valid, cron: 'every day' },
      date: { ...valid, cron: '2030-01-01T09:00:00' },
      never: { ...valid, startup: false, cron: null },
      folder: { ...valid, path: 'nowhere' },
      env: { ...valid, env: { CHANNEL: 'stable', PORT: 3000 } }
    })
    expect(configure.bootstrap).toEqual([])
    const warnings = configure.warnings.filter(warning => warning.startsWith('bootstrap'))
    expect(warnings.map(warning => warning.split(':')[0])).toEqual(['bootstrap.command.action', 'bootstrap.form.action', 'bootstrap.action.action', 'bootstrap.check.check', 'bootstrap.detached.action', 'bootstrap.input.check', 'bootstrap.cron.cron', 'bootstrap.date.cron', 'bootstrap.never', 'bootstrap.folder.path', 'bootstrap.env.env'])
    expect(warnings.at(-1)).toContain('PORT')
  })

  it('keeps an action whose inputs have to be typed, and warns about the settings it does not use', async () => {
    const configure = await loadBootstrap({ channel: { action: 'command:api/channel', check: ['true'], startup: true, path: 'setup', env: { A: '1' } } })
    expect(configure.bootstrap.map(entry => entry.slug)).toEqual(['channel'])
    expect(configure.warnings.filter(warning => warning.startsWith('bootstrap'))).toHaveLength(2)
  })
})

describe('dependency keys', () => {
  it('names each dependency apart, whatever the slugs of the projects and services hold', () => {
    expect(dependencyKey({ project: 'api', kind: 'service', name: 'v1/dir' })).not.toBe(dependencyKey({ project: 'api/service/v1', kind: 'dir', name: null }))
    expect(dependencyKey({ project: 'api', kind: 'port', name: 'http' })).toBe('api:port:http')
  })

  it('keeps the dependencies of each project of each section apart, whatever their slugs hold', async () => {
    const configure = await load({
      projects: {
        'a/b': { name: 'AB', path: workspace, directories: { c: directory('c', { path: '.', env: { PORT: '%{ADT:PORT:api:http}' } }) } },
        'a': { name: 'A', path: workspace, directories: { 'b/c': directory('b/c', { path: '.' }), 'api': directory('api', { path: '.', ports: { http: 3000 } }) } }
      }
    })
    expect(configure.projects['a/b'].directories.c.dependencies.map(dependency => dependency.key)).toEqual(['api:port:http'])
    expect(configure.projects.a.directories['b/c'].dependencies).toEqual([])
  })
})

/**
 * Gives a value of a raw configuration as a map.
 * @param value - The value.
 * @returns The map.
 */
function toRecordOf (value: unknown): Record<string, Record<string, unknown>> {
  return value as Record<string, Record<string, unknown>>
}

import { ref } from 'vue'
import router from '@/router'
import { type AgentDefinition, type AppearanceSettings, type ClientConfigPayload, defaultAppearance, type EditorSettings, type HomeBlock, type IntegrationDefinition, type LoadBalancerAddress, type ProjectDefinition, type SidebarSettings, type StreamUpdatePayload, type TerminalSettings, type WsPayloadMap } from '@appsys-sas/devtool-shared'
import { CommandStreamStore } from './command-stream'
import { CommandStreamOutputStore } from './command-stream-output'
import type { WsConfigPayload } from '@/types'

const HIDDEN_SIDEBAR: SidebarSettings = { environment: false, configs: false, git: false, login: false, worktrees: false, sort: 'config', order: [], sections: [], icons: [], lines: [] }
const DEFAULT_LOAD_BALANCER: LoadBalancerAddress = { port: 443, secure: true }
const DEFAULT_TERMINALS: TerminalSettings = { history: 8 * 1024 * 1024, scrollback: 10_000, colors: 'palette' }

class ConfigStore {
  /** The identifier of the devtool, such as the name of its MCP server, kept while disconnected. */
  name = ref('appsys-devtool')

  /** The name of the devtool shown to people, kept while disconnected. */
  displayName = ref('AppSys Devtool')

  /** When the configuration was last received, to fetch again what it may have changed. */
  loadedAt = ref(0)

  warnings = ref<string[]>([])

  loadBalancers = ref<string[]>([])

  /** How the load balancer serving the hosts of the projects is reached. */
  loadBalancer = ref<LoadBalancerAddress>({ ...DEFAULT_LOAD_BALANCER })

  integrations = ref<IntegrationDefinition[]>([])

  projects = ref<Record<string, ProjectDefinition> | null>(null)

  sidebar = ref<SidebarSettings>({ ...HIDDEN_SIDEBAR })

  /** The blocks of the home page, in the order shown, none before the configuration is received. */
  home = ref<HomeBlock[]>([])

  /** How the repositories of the Git page are ordered and grouped, and where `adt.git` is declared. */
  git = ref<ClientConfigPayload['git']>({ sort: 'config', order: [], groups: [], target: { path: ['adt', 'git', 'sort'], declaredIn: null } })

  /** The MCP server and the rules of agents, null before the configuration is received. */
  mcp = ref<ClientConfigPayload['mcp'] | null>(null)

  /** The AI agents the interface starts, in the order of the configuration. */
  agents = ref<AgentDefinition[]>([])

  /** How much output of the terminals is kept, and where their colors come from, the colors staying while disconnected. */
  terminals = ref<TerminalSettings>({ ...DEFAULT_TERMINALS })

  /** Where the colors of the editor come from, kept while disconnected. */
  editor = ref<EditorSettings>({ colors: 'palette' })

  /** The palettes offered, kept while disconnected so the colors shown stay. */
  appearance = ref<AppearanceSettings>(defaultAppearance())

  commandStreams = ref<CommandStreamStore[]>([])

  commandStreamsOutput: Record<string, CommandStreamOutputStore> = {}

  /**
   * Takes the configuration sent by the server, or forgets it but for the colors shown.
   * @param config The configuration, null to go back to the state before any is received.
   */
  loadConfig (config: WsConfigPayload | null): void {
    if (!config) {
      this.warnings.value = []
      this.loadBalancers.value = []
      this.loadBalancer.value = { ...DEFAULT_LOAD_BALANCER }
      this.integrations.value = []
      this.projects.value = null
      this.sidebar.value = { ...HIDDEN_SIDEBAR }
      this.home.value = []
      this.mcp.value = null
      this.agents.value = []
      this.terminals.value = { ...DEFAULT_TERMINALS, colors: this.terminals.value.colors }
      return
    }

    this.loadedAt.value = Date.now()
    this.name.value = config.name
    this.displayName.value = config.displayName
    this.warnings.value = config.warnings
    this.loadBalancers.value = config.loadBalancers
    this.loadBalancer.value = config.loadBalancer
    this.integrations.value = config.integrations
    this.projects.value = config.projects
    this.sidebar.value = config.sidebar
    this.home.value = config.home
    this.git.value = config.git ?? this.git.value
    this.mcp.value = config.mcp
    this.agents.value = config.agents
    this.terminals.value = config.terminals
    this.editor.value = config.editor
    this.appearance.value = config.appearance
  }

  /**
   * Forgets the configuration and the terminals, the views of their output told to free what they hold.
   */
  reset (): void {
    this.loadConfig(null)
    this.commandStreams.value = []
    for (const output of Object.values(this.commandStreamsOutput)) {
      output.dispose()
    }
    this.commandStreamsOutput = {}
  }

  /**
   * Takes the state of a terminal, creating its stores the first time, its output followed once a view shows it.
   * @param data The state of the terminal.
   */
  streamUpdate (data: StreamUpdatePayload): void {
    let stream = this.commandStreams.value.find(item => item.slug === data.slug)
    if (!stream) {
      stream = new CommandStreamStore()
      stream.update(data)
      this.commandStreams.value.push(stream)

      const project = data.projectSlug ? this.projects.value?.[data.projectSlug] : null
      const directory = data.directorySlug && project ? project.directories[data.directorySlug] : null
      const defaultNotificationName = directory?.name ?? project?.name ?? null

      this.commandStreamsOutput[data.slug] = new CommandStreamOutputStore(defaultNotificationName, () => this.terminals.value.history)
      this.commandStreamsOutput[data.slug].update({
        slug: data.slug,
        name: data.name,
        projectSlug: data.projectSlug,
        directorySlug: data.directorySlug,
        primary: data.primary,
        notifications: data.notifications
      })
      return
    }

    stream.update(data)
    this.commandStreamsOutput[data.slug]?.update({
      slug: data.slug,
      name: data.name,
      projectSlug: data.projectSlug,
      directorySlug: data.directorySlug,
      primary: data.primary,
      notifications: data.notifications
    })
  }

  /**
   * Forgets a closed terminal, the views of its output told to free what they hold.
   * @param data The terminal.
   * @param data.slug Its slug.
   */
  streamRemove (data: { slug: string }): void {
    this.commandStreams.value = this.commandStreams.value.filter(stream => stream.slug !== data.slug)
    this.commandStreamsOutput[data.slug]?.dispose()
    delete this.commandStreamsOutput[data.slug]
  }

  /**
   * Opens the page of a terminal: the one of its directory, of its section, or its own page when it belongs to none.
   * @param data The terminal.
   * @param data.streamSlug Its slug.
   */
  streamRedirect ({ streamSlug }: { streamSlug: string }): void {
    const stream = this.commandStreams.value.find(item => item.slug === streamSlug)
    if (!stream) {
      return
    }
    if (stream.projectSlug === null) {
      void router.push({ name: 'stream', params: { streamSlug } })
      return
    }
    if (stream.directorySlug) {
      void router.push({
        name: 'directory-stream',
        params: {
          projectSlug: stream.projectSlug,
          directorySlug: stream.directorySlug,
          streamSlug
        }
      })
      return
    }

    void router.push({
      name: 'project-stream',
      params: { projectSlug: stream.projectSlug, streamSlug }
    })
  }

  /**
   * Takes output of a terminal followed by the interface, marking the terminal unread when its page is not shown.
   * @param data The terminal and its output.
   */
  streamOutput (data: WsPayloadMap['streamOutput']): void {
    if (this.commandStreamsOutput[data.slug]?.receive(data.output, data.initial, data.more, data.subscription)) {
      this.markUnread(data.slug)
    }
  }

  /**
   * Takes the news that a terminal not followed by the interface wrote output, marking it unread when its page is
   * not shown.
   * @param data The terminal and the error it wrote, if any.
   */
  streamActivity (data: WsPayloadMap['streamActivity']): void {
    if (this.commandStreamsOutput[data.slug]?.activity(data.stderr)) {
      this.markUnread(data.slug)
    }
  }

  /**
   * Marks a terminal as having output not seen yet.
   * @param streamSlug The terminal.
   */
  private markUnread (streamSlug: string): void {
    const commandStream = this.commandStreams.value.find(stream => stream.slug === streamSlug)
    if (commandStream && !commandStream.unread) {
      commandStream.unread = true
    }
  }

  markAsRead (streamSlug: string): void {
    const commandStream = this.commandStreams.value.find(stream => stream.slug === streamSlug)
    if (commandStream?.unread) {
      commandStream.unread = false
    }
  }

  getProject (projectSlug: string): ProjectDefinition | null {
    const project = this.projects.value?.[projectSlug] ?? null
    if (!project) {
      void router.push({ name: 'dashboard' })
      return null
    }
    return project
  }

  getDirectory (projectSlug: string, directorySlug: string): { project: ProjectDefinition, directory: ProjectDefinition['directories'][string] } | null {
    const project = this.getProject(projectSlug)
    if (!project) {
      return null
    }

    const directory = project.directories[directorySlug]
    if (!directory) {
      void router.push({ name: 'project', params: { projectSlug } })
      return null
    }

    return {
      project,
      directory
    }
  }

  getAllCommandStreams (): CommandStreamStore[] {
    return this.commandStreams.value
  }

  getDirectoryStreamPrimary (projectSlug: string, directorySlug: string): string | null {
    const stream = this.commandStreams.value.find(
      item => item.projectSlug === projectSlug && item.directorySlug === directorySlug && item.primary === true
    )
    return stream?.slug ?? null
  }

  getCommandStream (streamSlug: string, projectSlug: string | null, directorySlug: string | null): CommandStreamStore | null {
    const stream = this.commandStreams.value.find(item => item.slug === streamSlug)
    if (stream) {
      return stream
    }

    if (directorySlug && projectSlug) {
      void router.push({ name: 'directory', params: { projectSlug, directorySlug } })
    } else if (projectSlug) {
      void router.push({ name: 'project', params: { projectSlug } })
    } else {
      void router.push({ name: 'dashboard' })
    }

    return null
  }

  getCommandStreamsOutput (streamSlug: string): CommandStreamOutputStore | null {
    return this.commandStreamsOutput[streamSlug] ?? null
  }
}

export default new ConfigStore()

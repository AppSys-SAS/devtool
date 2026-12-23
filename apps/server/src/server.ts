import { createHash, randomUUID } from 'node:crypto'
import { existsSync, type FSWatcher, watch } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { type ConfigFileState, resolveConfigFolder } from '@appsys-sas/devtool-config'
import { listGitWorktrees, readWorktreeContent, removeGitWorktree, stampCheckout, stampCheckouts, WORKTREE_HEAD_FILE, WORKTREE_INDEX_FILE, WORKTREE_LOGS_FOLDER, WORKTREES_FOLDER } from '@appsys-sas/devtool-git'
import { SKILLS_FOLDER } from '@appsys-sas/devtool-skills'
import type { DependencySource, DirectoryDependency, DirectoryExtra, FilePayload, FileTreePayload, GitOrdering, McpMessagePayload, PortOwner, ProjectDefinition, RuntimeConfig, SidebarOrderChange, SortMode, WorktreeFilesApproval, WorktreeFilesPayload, WorktreeRemovalPayload, WorktreeServing } from '@appsys-sas/devtool-shared'
import { logger, SORT_MODES } from '@appsys-sas/devtool-shared'
import type { WebSocket } from 'ws'
import { DevtoolAuthSession } from './auth-session.js'
import { DevtoolBootstrap } from './bootstrap.js'
import { automationValues, type CommandAutomation } from './command-automation.js'
import { DevtoolCertificates } from './certificates.js'
import { type CommandStreamHooks, DevtoolCommandStream } from './command-stream.js'
import { acceptsMcpLevel, writeMcpLevel, writeSetting } from './config-edit.js'
import { agentAutomationKey, DevtoolConfigure, serviceKey, WORKTREE_SEPARATOR } from './configure.js'
import type { ServiceHeadersReader } from './service-headers.js'
import { DevtoolEnvironment } from './environment.js'
import { applyAgentChange, changeUnlessConfigChanges, keepNothing, removeCreatedFiles, sameConfigFiles, UndoError } from './config-guard.js'
import { DevtoolFileSpaces, type FileSpace } from './file-spaces.js'
import { DevtoolHttp } from './http.js'
import { type DevtoolIdentity, INSTANCE_FORMAT, InstanceRegistry, localUiUrlOf, uiUrlOf } from './instance-registry.js'
import { LoadBalancerThread } from './lb-thread-client.js'
import { DevtoolMcp, type McpFileChange, type McpFileSpace, type McpLevelChange, type McpServerHost, type McpUiMessage } from '@appsys-sas/devtool-mcp'
import { listPortOwners } from './ports.js'
import { DevtoolForgeItems } from './forge-items.js'
import { ForgeLocalStore } from './forge-local.js'
import { GitMediaShelf } from './git-media.js'
import { DevtoolGitPage, fingerprint } from './git-page.js'
import { SecretPrompts } from './secret-prompts.js'
import { isInFolder, realPathOf } from './utils.js'
import { copyWorktreeFiles, listWorktreeFiles, type WorktreeFilesPlace } from './worktree-files.js'
import { type DependencyChange, parseSharedHostKey, type ServingChange, type ServingWorktree, sharedHostKey, WorktreeState } from './worktree-state.js'
import type {
  AgentStartPayload,
  CommandStreamCreatePayload,
  CommandStreamInputPayload,
  CommandStreamPortConflictPayload,
  CommandStreamResizePayload,
  CommandStreamUpdatePayload,
  ConfigProvider,
  ConnectionMessage
} from './types.js'

const SCRIPT_CHANGE_DELAY_MS = 300
/** The file of the configuration folder keeping the ports given to the git worktrees. */
export const WORKTREE_STATE_FILE = 'worktrees.json'
/** How long the terminals of a worktree get to stop and close: their stop, its kill and a margin. */
const CLOSE_DEADLINE_MS = 30_000

/** A folder watched for the worktrees of a repository. */
interface WatchedFolder {
  /** The folder. */
  folder: string
  /** Tells whether a change of an entry, named by its path in the folder, matters. */
  matches: (name: string) => boolean
  /** Runs when an entry that matters changes. */
  changed: () => void
}

/**
 * Describes a file asked for in a file space that does not exist.
 * @param spaceId The identifier of the space.
 * @param filePath The path of the file.
 * @returns The file, with the error.
 */
function unknownSpaceFile (spaceId: string, filePath: string): FilePayload {
  return { space: spaceId, path: filePath, content: null, binary: false, updatedAt: null, saved: false, conflict: false, error: `${spaceId} is not a file space` }
}

export class DevtoolServer implements McpServerHost {
  private readonly configProvider: ConfigProvider

  readonly version: string

  readonly skillsFolder = SKILLS_FOLDER

  private configWrapper: DevtoolConfigure

  public config: RuntimeConfig

  /** Reads the headers and cookies the services add to the requests they forward, by service key. */
  public serviceHeaders: Record<string, ServiceHeadersReader> = {}

  public http: DevtoolHttp

  private lb: LoadBalancerThread | null

  private commandStreams: DevtoolCommandStream[]

  readonly authSession: DevtoolAuthSession

  readonly environment: DevtoolEnvironment

  private readonly secretPrompts: SecretPrompts

  readonly certificates: DevtoolCertificates

  /** What the machine needs, checked and proposed. */
  private readonly bootstrap: DevtoolBootstrap

  readonly forgeItems: DevtoolForgeItems
  /** What the forges do not keep about their items: the texts being written and the files marked viewed. */
  readonly forgeLocal = new ForgeLocalStore()
  /** The versions of the media of the diffs, served at addresses of their own. */
  private readonly gitMedia = new GitMediaShelf()

  readonly fileSpaces = new DevtoolFileSpaces()

  /** The repositories of the Git page and the changes asked for in them. */
  readonly gitPage: DevtoolGitPage

  private readonly mcp: DevtoolMcp

  private _scriptWatchers: FSWatcher[] = []

  /** Watch the repositories whose worktrees hold copies of sections. */
  private _worktreeWatchers: FSWatcher[] = []
  /** The terminals being stopped and closed, with why each could not be, null once it is, never closed twice at once. */
  private _closingStreams?: Map<DevtoolCommandStream, Promise<string | null>>
  /** The folders of the worktrees being removed, where no command starts. */
  private _removingWorktrees?: Set<string>

  /** Keeps the ports given to the git worktrees and the worktree serving each service, between two runs. */
  readonly worktreeState = new WorktreeState(path.join(resolveConfigFolder(), WORKTREE_STATE_FILE))

  private readonly _instances = new InstanceRegistry()

  private readonly _startedAt = new Date().toISOString()

  /** The configuration the load balancer serves, which gives the interface addresses listed; null before it starts. */
  private _servedConfig: RuntimeConfig | null = null

  /** Counts the applications of a configuration, numbering each one. */
  private _applies = 0

  /** The number of the application whose configuration is served, an older one never replacing it. */
  private _servedApply = 0

  /** The last change of files of a person or an agent, or read of the configuration, the next one waiting for it. */
  private _fileChanges: Promise<void> = Promise.resolve()

  /** The files the configuration was read from when it was read last, null before. */
  private _readConfigFiles: ConfigFileState[] | null = null

  private _scriptChangeTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * @param configProvider Loads the configuration.
   * @param version Version of the devtool.
   */
  private constructor (configProvider: ConfigProvider, version: string) {
    this.configProvider = configProvider
    this.version = version
    this.configWrapper = new DevtoolConfigure({})
    this.config = this.configWrapper.runtimeConfig
    this.http = null as unknown as DevtoolHttp
    this.lb = null
    this.commandStreams = []
    this.secretPrompts = new SecretPrompts(async (type, data) => this.http.sendToWsConnections(type, data))
    this.environment = new DevtoolEnvironment(
      payload => this.http.sendToWsConnections('environment', payload),
      async label => this.secretPrompts.ask(label),
      async place => this.serializeFileChange(place)
    )
    this.authSession = new DevtoolAuthSession(async payload => {
      if (!payload.pendingLoginUrl) {
        Object.values(this.serviceHeaders).forEach(source => source.forget())
        await this.lb?.refresh()
        this.refreshEnvironment()
      }
      await this.http.sendToWsConnections('authSession', payload)
    })
    this.certificates = new DevtoolCertificates({
      publish: async payload => {
        await this.http?.sendToWsConnections('certificates', payload)
      },
      run: (data, hooks) => this.newCommandStream(data, hooks),
      reload: () => this.reconfigure(),
      synchronizedPaths: files => this.environment.synchronizedPaths(files),
      refreshEnvironment: async () => this.environment.refresh()
    })
    this.bootstrap = new DevtoolBootstrap({
      publish: async tasks => {
        await this.http?.sendToWsConnections('bootstrap', tasks)
      },
      run: async (data, hooks) => this.newCommandStream(data, hooks),
      streams: () => this.commandStreams,
      readAuth: async value => this.authSession.value(value)
    })
    this.forgeItems = new DevtoolForgeItems({
      publish: async payload => {
        await this.http?.sendToWsConnections('forgeItems', payload)
      },
      readAuth: async value => this.authSession.value(value),
      media: this.gitMedia
    })
    this.gitPage = new DevtoolGitPage({
      config: () => this.config,
      publish: async payload => {
        await this.http.sendToWsConnections('gitRepositories', payload)
      },
      forgeProtected: async key => this.forgeItems.protectedBranches(key),
      forgeAvatars: async (key, authors) => this.forgeItems.avatars(key, authors),
      media: this.gitMedia
    })
    this.mcp = new DevtoolMcp(this)
  }

  /**
   * Gives the terminals of the server.
   * @returns The command streams, in the order they were started.
   */
  get streams (): readonly DevtoolCommandStream[] {
    return this.commandStreams
  }

  /**
   * Sends a payload to one interface, or to every interface.
   * @param type The type of the payload.
   * @param data The payload.
   * @param ws The connection of the interface, every connection when absent.
   */
  async publish (type: string, data: unknown, ws?: WebSocket): Promise<void> {
    await this.http?.sendToWsConnections(type, data, ws ?? null)
  }

  /**
   * Counts the open interfaces.
   * @returns Their number.
   */
  interfaces (): number {
    return this.http?.clientCount() ?? 0
  }

  /**
   * Lists the processes listening on a port of this machine.
   * @param port The port.
   * @returns Their identifiers and commands.
   */
  async portOwners (port: number): Promise<PortOwner[]> {
    return listPortOwners(port)
  }

  /**
   * Shows a message of an agent in every interface.
   * @param message The message.
   */
  async notifyUser (message: McpMessagePayload): Promise<void> {
    await this.publish('mcpMessage', message)
  }

  /**
   * Writes the levels of MCP settings changed from an interface, one after the other and each in turn with
   * the other changes of files, to the personal override or to the file declaring each, then reloads the
   * configuration once; each failure is shown in the interfaces.
   * @param changes The settings, their actions, their new levels and the files written.
   */
  async setMcpLevels (changes: McpLevelChange[]): Promise<void> {
    for (const change of changes) {
      try {
        const target = this.configWrapper.findMcpTarget(change.path)
        if (!target) {
          throw new Error(`${change.path.join('.')} is not an MCP setting`)
        }
        if (change.level !== null && !acceptsMcpLevel(target.path, change.action, change.level)) {
          throw new Error(`${change.level} does not fit ${target.path.join('.')}${change.action ? `.${change.action}` : ''}`)
        }
        const file = change.file === 'local' ? this.configWrapper.localPath : target.declaredIn
        if (!file) {
          throw new Error(change.file === 'local' ? 'no personal override is loaded' : 'no configuration file declares it')
        }
        await this.serializeFileChange(async () => writeMcpLevel(file, target.path, change.action, change.level))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await this.notifyUser({ id: randomUUID(), client: 'devtool', message: `Permission not changed: ${message}`, level: 'error', date: Date.now() })
      }
    }
    await this.reconfigure()
  }

  /**
   * Writes how the sections, or the content of some sections, are ordered, changed from an interface, in
   * turn with the other changes of files, to the personal override or to the file declaring each, then
   * reloads the configuration once; each failure is shown in the interfaces.
   * @param changes The lists ordered, their modes and orders, and the files written.
   */
  private async setSidebarOrder (changes: SidebarOrderChange[]): Promise<void> {
    for (const change of changes) {
      try {
        if (change.section !== null && !this.config.projects[change.section]) {
          throw new Error(`${change.section} is not a section`)
        }
        if (!SORT_MODES.includes(change.sort) || (change.order !== null && !(Array.isArray(change.order) && change.order.every(key => typeof key === 'string')))) {
          throw new Error(`${change.sort} is not a way to order the sidebar`)
        }
        const base = change.section === null ? ['adt', 'sidebar'] : ['sections', change.section]
        const file = change.file === 'local' ? this.configWrapper.localPath : this.configWrapper.settingTarget([...base, 'sort']).declaredIn
        if (!file) {
          throw new Error(change.file === 'local' ? 'no personal override is loaded' : 'no configuration file declares it')
        }
        await this.serializeFileChange(async () => {
          await writeSetting(file, [...base, 'sort'], change.sort)
          await writeSetting(file, [...base, 'order'], change.order)
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await this.notifyUser({ id: randomUUID(), client: 'devtool', message: `Order not changed: ${message}`, level: 'error', date: Date.now() })
      }
    }
    await this.reconfigure()
  }

  /**
   * Writes how the repositories of the Git page are ordered and grouped, changed from an interface, in turn with the
   * other changes of files, to the personal override or to the file declaring `adt.git`, then reloads the
   * configuration; a failure is shown in the interfaces.
   * @param ordering The mode, the order chosen by hand and the groups.
   * @param target The file written.
   */
  private async setGitOrder (ordering: GitOrdering, target: 'local' | 'declared'): Promise<void> {
    try {
      const value = ordering as { sort?: unknown, order?: unknown, groups?: unknown } | null
      const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every(entry => typeof entry === 'string')
      const sort = value?.sort
      if (!value || typeof sort !== 'string' || !SORT_MODES.includes(sort as SortMode) || !strings(value.order)) {
        throw new Error('not a way to order the repositories')
      }
      const groups = Array.isArray(value.groups) ? (value.groups as { name?: unknown, repositories?: unknown }[]) : null
      const names = groups?.map(group => (typeof group?.name === 'string' ? group.name.trim() : ''))
      if (!groups || !names || names.some(name => !name) || new Set(names).size !== names.length || !groups.every(group => strings(group.repositories))) {
        throw new Error('the groups must each have a name of their own and a list of repositories')
      }
      const file = target === 'local' ? this.configWrapper.localPath : this.configWrapper.settingTarget(['adt', 'git', 'sort']).declaredIn
      if (!file) {
        throw new Error(target === 'local' ? 'no personal override is loaded' : 'no configuration file declares it')
      }
      await this.serializeFileChange(async () => {
        await writeSetting(file, ['adt', 'git', 'sort'], value.sort)
        await writeSetting(file, ['adt', 'git', 'order'], value.sort === 'manual' ? value.order : null)
        await writeSetting(file, ['adt', 'git', 'groups'], groups.length ? groups.map((group, index) => ({ name: names[index], repositories: group.repositories })) : null)
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await this.notifyUser({ id: randomUUID(), client: 'devtool', message: `Order of the repositories not changed: ${message}`, level: 'error', date: Date.now() })
    }
    await this.reconfigure()
  }

  /**
   * Answers a request of an agent to the MCP server.
   * @param req The request.
   * @param res Its response.
   */
  async onMcpRequest (req: IncomingMessage, res: ServerResponse): Promise<void> {
    await this.mcp.handle(req, res)
  }

  /**
   * Answers a request for a version of a medium of a diff.
   * @param req The request.
   * @param res Its response.
   */
  async onGitMediaRequest (req: IncomingMessage, res: ServerResponse): Promise<void> {
    await this.gitMedia.serve(req, res)
  }

  /**
   * Loads the configuration, starts the server and lists it among the devtools running on the machine until
   * the process exits or a stop signal ends it.
   * @param configProvider Loads the configuration.
   * @param version Version of the devtool.
   * @param loadBalancer Whether the load balancer runs in this process.
   * @returns The running server.
   */
  static async run (configProvider: ConfigProvider, version: string, loadBalancer: boolean): Promise<DevtoolServer> {
    const instance = new DevtoolServer(configProvider, version)
    await instance.loadConfig()
    instance.createHttp()
    if (loadBalancer) {
      await instance.createLB()
    }
    await instance.listen()
    instance._servedConfig = instance.config
    instance._instances.closeOnExit()
    void instance._instances.prune()
    void instance.publishInstance()
    instance.certificates.start()
    const pulled = instance.environment
      .refresh()
      .then(() => instance.environment.pullAtStartup())
      .catch((error: unknown) => {
        logger.warn('Server', 'Environment', `Not described or pulled at startup: ${error instanceof Error ? error.message : String(error)}`)
      })
    if (instance.environment.pullsAtStartup) {
      void pulled.then(() => instance.bootstrap.start())
    } else {
      instance.bootstrap.start()
    }
    return instance
  }

  /**
   * Sends a new interface the configuration, the CDN sign-in state, the development environment, the bootstrap, the
   * certificates, the pull requests and issues, the command streams and the agents, then tells it the
   * state is complete; the pull requests and issues are read from the first interface on.
   * @param ws The connection of the interface.
   */
  async onNewConnection (ws: WebSocket): Promise<void> {
    await this.http.sendToWsConnections('config', this.configWrapper.getForClient(this.version), ws)
    await this.http.sendToWsConnections('authSession', await this.authSession.status(), ws)
    await this.http.sendToWsConnections('environment', this.environment.state(), ws)
    for (const request of this.secretPrompts.waiting()) {
      await this.http.sendToWsConnections('secretRequest', request, ws)
    }
    await this.http.sendToWsConnections('bootstrap', this.bootstrap.state(), ws)
    await this.http.sendToWsConnections('certificates', this.certificates.state(), ws)
    await this.http.sendToWsConnections('forgeItems', this.forgeItems.state(), ws)
    this.forgeItems.start()
    for (const stream of this.commandStreams) {
      await stream.sendUpdate(ws)
    }
    await this.mcp.sendTo(ws)
    await this.http.sendToWsConnections('ready', null, ws)
  }

  /**
   * Stops sending the output of the terminals to an interface whose connection closed.
   * @param ws The connection of the interface.
   */
  onConnectionClose (ws: WebSocket): void {
    for (const stream of this.commandStreams) {
      stream.unsubscribe(ws)
    }
  }

  /**
   * Handles a message of an interface.
   * @param type The type of the message.
   * @param data Its payload.
   * @param ws The connection of the interface.
   */
  async onConnectionMessage (type: string, data: unknown, ws: WebSocket): Promise<void> {
    const message = { type, data } as ConnectionMessage

    if (message.type.startsWith('mcp')) {
      await this.mcp.onMessage(message as McpUiMessage)
      return
    }

    if (message.type === 'reconfigure') {
      await this.reconfigure()
      return
    }

    if (message.type === 'authLogin') {
      void this.authSession.login()
      return
    }

    if (message.type === 'authLogout') {
      await this.authSession.logout()
      return
    }

    if (message.type === 'secretAnswer') {
      await this.secretPrompts.answer(message.data.id, typeof message.data.value === 'string' ? message.data.value : null)
      return
    }

    if (message.type === 'bootstrapRun') {
      await this.bootstrap.run(message.data.slug, message.data.inputs ?? [])
      return
    }

    if (message.type === 'bootstrapLater') {
      this.bootstrap.postpone(message.data.slugs)
      return
    }

    if (message.type === 'bootstrapPropose') {
      this.bootstrap.proposeAll()
      return
    }

    if (message.type === 'bootstrapCheck') {
      this.bootstrap.checkAll()
      return
    }

    if (message.type === 'certificateRenew') {
      await this.certificates.renew(message.data.name, message.data.tag)
      return
    }

    if (message.type === 'forgeItemsRefresh') {
      await this.forgeItems.refresh(message.data.key)
      return
    }

    if (message.type === 'forgeListRead') {
      await this.forgeItems.list(message.data.key, message.data.id, message.data.query, message.data.after ?? null, payload => this.http.sendToWsConnections('forgeList', payload, ws))
      return
    }

    if (message.type === 'forgeItemRead') {
      await this.forgeItems.item(message.data.key, message.data.number, payload => this.http.sendToWsConnections('forgeItem', payload, ws))
      return
    }

    if (message.type === 'forgeAction') {
      await this.forgeItems.act(message.data.key, message.data.number, message.data.id, message.data.action, {
        action: payload => this.http.sendToWsConnections('forgeAction', payload, ws),
        item: payload => this.http.sendToWsConnections('forgeItem', payload, ws),
        timeline: payload => this.http.sendToWsConnections('forgeTimeline', payload, ws),
        pipelines: payload => this.http.sendToWsConnections('forgePipelines', payload, ws)
      })
      return
    }

    if (message.type === 'forgeNoteVersionsRead') {
      await this.http.sendToWsConnections('forgeNoteVersions', await this.forgeItems.noteVersions(message.data.key, message.data.noteId), ws)
      return
    }

    if (message.type === 'forgeCommitRequestsRead') {
      await this.http.sendToWsConnections('forgeCommitRequests', await this.forgeItems.commitRequests(message.data.key, Number(message.data.id), message.data.sha), ws)
      return
    }

    if (message.type === 'forgeIssueFormRead') {
      await this.http.sendToWsConnections('forgeIssueForm', await this.forgeItems.issueForm(message.data.key, Number(message.data.id)), ws)
      return
    }

    if (message.type === 'forgeIssueCreate') {
      await this.http.sendToWsConnections('forgeIssueCreated', await this.forgeItems.createIssue(message.data.key, Number(message.data.id), message.data.input), ws)
      return
    }

    if (message.type === 'forgePullRequestFormRead') {
      const { key, id, source, target } = message.data
      await this.http.sendToWsConnections('forgePullRequestForm', await this.forgeItems.pullRequestForm(key, Number(id), source ?? null, target ?? null), ws)
      return
    }

    if (message.type === 'forgePullRequestCreate') {
      const { key, id, input, number } = message.data
      await this.http.sendToWsConnections('forgePullRequestCreated', await this.forgeItems.createPullRequest(key, Number(id), input, number ?? null), ws)
      return
    }

    if (message.type === 'forgeArtifactsRead') {
      const { key, id, target, pipelineId } = message.data
      await this.http.sendToWsConnections('forgeArtifacts', await this.forgeItems.artifacts(key, Number(id), target, String(pipelineId)), ws)
      return
    }

    if (message.type === 'forgeArtifactAddressRead') {
      const { key, id, pipelineId, artifactId } = message.data
      await this.http.sendToWsConnections('forgeArtifactAddress', this.forgeItems.artifactAddress(key, Number(id), String(pipelineId), String(artifactId)), ws)
      return
    }

    if (message.type === 'forgeIssueBranchCreate') {
      const { key, id, number } = message.data
      await this.http.sendToWsConnections('forgeIssueBranchCreated', await this.forgeItems.createIssueBranch(key, Number(id), number), ws)
      return
    }

    if (message.type === 'forgeUserRead') {
      await this.http.sendToWsConnections('forgeUser', await this.forgeItems.user(message.data.key, message.data.username), ws)
      return
    }

    if (message.type === 'forgeTargetRead') {
      await this.http.sendToWsConnections('forgeTarget', await this.forgeItems.target(message.data.key, message.data.target), ws)
      return
    }

    if (message.type === 'forgeMarkdownRead') {
      await this.http.sendToWsConnections('forgeMarkdown', await this.forgeItems.markdown(message.data.key, message.data.id, String(message.data.text)), ws)
      return
    }

    if (message.type === 'forgeUpload') {
      const { key, id, name, mime, data } = message.data
      await this.http.sendToWsConnections('forgeUpload', await this.forgeItems.upload(key, id, String(name), String(mime), String(data)), ws)
      return
    }

    if (message.type === 'forgePipelinesRead') {
      await this.forgeItems.pipelines(message.data.key, message.data.target, payload => this.http.sendToWsConnections('forgePipelines', payload, ws), message.data.count)
      return
    }

    if (message.type === 'forgeWorkflowsRead') {
      await this.http.sendToWsConnections('forgeWorkflows', await this.forgeItems.workflows(message.data.key, Number(message.data.id), String(message.data.branch)), ws)
      return
    }

    if (message.type === 'forgePipelineAction') {
      const { key, target, id, action } = message.data
      await this.forgeItems.actOnPipelines(key, target, Number(id), action, {
        action: payload => this.http.sendToWsConnections('forgeAction', payload, ws),
        pipelines: payload => this.http.sendToWsConnections('forgePipelines', payload, ws)
      })
      return
    }

    if (message.type === 'forgeReportsRead') {
      const { key, number, pipelineId } = message.data
      await this.forgeItems.reports(key, Number(number), typeof pipelineId === 'string' ? pipelineId : null, payload => this.http.sendToWsConnections('forgeReports', payload, ws))
      return
    }

    if (message.type === 'forgeFindingsRead') {
      const { key, id, number, pipelineId, after } = message.data
      const read = await this.forgeItems.findings(key, Number(id), Number(number), String(pipelineId), typeof after === 'string' ? after : null)
      await this.http.sendToWsConnections('forgeFindings', read, ws)
      return
    }

    if (message.type === 'forgeTestCasesRead') {
      const { key, id, number, pipelineId, jobs, after } = message.data
      const read = await this.forgeItems.testCases(key, Number(id), Number(number), String(pipelineId), Array.isArray(jobs) ? jobs.map(String) : [], typeof after === 'string' ? after : null)
      await this.http.sendToWsConnections('forgeTestCases', read, ws)
      return
    }

    if (message.type === 'forgeJobLogRead') {
      await this.forgeItems.jobLog(message.data.key, message.data.target, message.data.job, payload => this.http.sendToWsConnections('forgeJobLog', payload, ws))
      return
    }

    if (message.type === 'forgeOptionsRead') {
      await this.http.sendToWsConnections('forgeOptions', await this.forgeItems.options(message.data.key, message.data.id, message.data.field, message.data.search, message.data.after, message.data.kinds), ws)
      return
    }

    if (message.type === 'forgeTimelineRead') {
      await this.forgeItems.timeline(message.data.key, message.data.number, message.data.before ?? null, payload => this.http.sendToWsConnections('forgeTimeline', payload, ws))
      return
    }

    if (message.type === 'agentStart') {
      await this.startAgent(message.data)
      return
    }

    if (message.type === 'forgeChangesRead') {
      const target = message.data.target ?? null
      const kept = this.forgeItems.keptChanges(message.data.key, message.data.number, target)
      if (kept) {
        await this.http.sendToWsConnections('forgeChanges', kept, ws)
      }
      await this.http.sendToWsConnections('forgeChanges', await this.forgeItems.changes(message.data.key, message.data.number, target), ws)
      return
    }

    if (message.type === 'forgeDiffRead') {
      const { key, number, target, path: file } = message.data
      await this.http.sendToWsConnections('forgeDiff', await this.forgeItems.diff(key, number, target ?? null, file), ws)
      return
    }

    if (message.type === 'forgeLocalRead' || message.type === 'forgeDraftWrite' || message.type === 'forgeViewedWrite') {
      await this.onForgeLocalMessage(message, ws)
      return
    }

    if (message.type === 'gitOrderSet') {
      await this.setGitOrder(message.data.ordering, message.data.file)
      return
    }

    if (message.type.startsWith('git')) {
      await this.onGitMessage(message, ws)
      return
    }

    if (message.type === 'sidebarSetOrder') {
      await this.setSidebarOrder(message.data.changes)
      return
    }

    if (message.type === 'worktreeFiles') {
      await this.http.sendToWsConnections('worktreeFiles', await this.worktreeFiles(message.data.section, message.data.approved ?? null), ws)
      return
    }

    if (message.type === 'worktreeRemove') {
      const { section, removal } = message.data
      if (removal) {
        void this.removeWorktreeTracked(section, removal)
          .then(async outcome => this.http.sendToWsConnections('worktreeRemoval', outcome, ws))
          .catch((error: unknown) => logger.warn('Server', 'Worktrees', `Removal of ${removal.path} not told: ${error instanceof Error ? error.message : String(error)}`))
        return
      }
      const path = this.config.projects[section]?.worktree?.path
      const removing = path !== undefined && this.removingWorktree(path) !== null
      await this.http.sendToWsConnections('worktreeRemoval', removing ? { section, path, branch: '', changes: [], ignored: 0, fingerprint: '', running: [], removable: false, removed: false, error: 'The worktree is being removed' } : await this.worktreeRemoval(section), ws)
      return
    }

    if (message.type === 'worktreeServe') {
      const { section, directory, service, hosts, worktree } = message.data
      const result = await this.serveFromWorktree(section, directory, service, hosts, worktree).catch(async (error: unknown) => {
        const failure = `Not served: ${error instanceof Error ? error.message : String(error)}`
        logger.warn('Server', 'Worktrees', failure)
        await this.notifyUser({ id: randomUUID(), client: 'devtool', message: failure, level: 'error', date: Date.now() })
        return null
      })
      const key = serviceKey(section, directory, service)
      const changed = Object.entries(result?.servedBy ?? {}).filter(([, servedBy]) => servedBy !== worktree)
      let note: string | null = null
      if (result && !result.applied) {
        note = `${key}: kept for the load balancer running apart, which serves it once it reads it and logs its own failures`
      } else if (changed.length) {
        note = `${key}: ${changed.map(([host, servedBy]) => `${host} served by ${servedBy ?? section}`).join(', ')}, another change applied since`
      }
      if (note) {
        await this.notifyUser({ id: randomUUID(), client: 'devtool', message: note, level: 'info', date: Date.now() })
      }
      return
    }

    if (message.type === 'worktreeDepend') {
      const { section, directory, sources } = message.data
      await this.dependOn(section, directory, sources).catch(async (error: unknown) => {
        const failure = `${section}/${directory}: ${error instanceof Error ? error.message : String(error)}`
        logger.warn('Server', 'Worktrees', failure)
        await this.notifyUser({ id: randomUUID(), client: 'devtool', message: failure, level: 'error', date: Date.now() })
      })
      return
    }

    if (message.type === 'envRefresh') {
      this.refreshEnvironment()
      return
    }

    if (message.type === 'envPullConfig') {
      if (await this.environment.pullSharedConfig()) {
        await this.reconfigure()
      }
      return
    }

    if (message.type === 'envTables') {
      await this.http.sendToWsConnections('environmentTables', await this.environment.tables(message.data.path), ws)
      return
    }

    if (message.type === 'envKeys') {
      await this.http.sendToWsConnections('environmentKeys', await this.environment.keys(message.data.path), ws)
      return
    }

    if (message.type === 'envRun') {
      const { revision } = message.data
      this.environment.run(message.data.action, message.data.targets, [], Number.isInteger(revision) ? revision : -1).catch((error: unknown) => {
        logger.warn('Server', 'Environment', `Run failed: ${error instanceof Error ? error.message : String(error)}`)
      })
      return
    }

    if (message.type === 'envCancel') {
      this.environment.cancel(message.data.run, message.data.index)
      return
    }

    if (message.type === 'envDismissRun') {
      await this.environment.dismissRun(message.data.run)
      return
    }

    if (message.type === 'filesList') {
      await this.sendFileTree(message.data.space, ws)
      return
    }

    if (message.type === 'fileRead') {
      const space = this.fileSpaces.get(message.data.space)
      await this.http.sendToWsConnections('file', space ? await space.read(message.data.path) : unknownSpaceFile(message.data.space, message.data.path), ws)
      return
    }

    if (message.type === 'fileWrite') {
      await this.writeFile(message.data.space, message.data.path, message.data.content, message.data.baseUpdatedAt, ws)
      return
    }

    if (message.type === 'fileCreate' || message.type === 'fileRemove' || message.type === 'fileRename') {
      const { data } = message
      const error = await this.changeFiles(data.space, space =>
        'kind' in data ? space.create(data.path, data.kind) : 'from' in data ? space.rename(data.from, data.to) : space.remove(data.path)
      )
      if (error) {
        await this.sendFileTree(data.space, ws, error)
      }
      return
    }

    if (message.type === 'newCommandStream') {
      await this.newCommandStream(message.data)
      return
    }

    if (message.type === 'newCommandDetached') {
      await this.newCommandDetached(message.data)
      return
    }

    if (message.type === 'updateCommandStream') {
      await this.updateCommandStream(message.data)
      return
    }

    if (message.type === 'portConflict') {
      await this.resolvePortConflict(message.data)
      return
    }

    if (message.type === 'streamInput') {
      this.streamInput(message.data)
      return
    }

    if (message.type === 'streamResize') {
      this.streamResize(message.data)
      return
    }

    if (message.type === 'streamClear') {
      await this.commandStreams.find(item => item.slug === message.data.streamSlug)?.clearOutput()
      return
    }

    if (message.type === 'streamSubscribe') {
      this.commandStreams.find(item => item.slug === message.data.streamSlug)?.subscribe(ws)
      return
    }

    if (message.type === 'streamUnsubscribe') {
      this.commandStreams.find(item => item.slug === message.data.streamSlug)?.unsubscribe(ws)
      return
    }

    if (message.type === 'streamAck') {
      this.commandStreams.find(item => item.slug === message.data.streamSlug)?.acknowledge(ws, message.data.subscription, message.data.characters)
      return
    }

    logger.warn('Server', 'WS', `Unknown message type ${type}`)
    ws.send(JSON.stringify({ type: 'error', data: { message: `Unknown WS action type: ${type}` } }))
  }

  /**
   * Handles a message about what the devtool keeps of an item of a forge: a read is answered to the interface asking,
   * a change to every interface, so that each window holds the same texts and marks; why it failed goes to the
   * interface asking only.
   * @param message The message.
   * @param ws The connection of the interface.
   */
  private async onForgeLocalMessage (message: Extract<ConnectionMessage, { type: 'forgeLocalRead' | 'forgeDraftWrite' | 'forgeViewedWrite' }>, ws: WebSocket): Promise<void> {
    const { key, number } = message.data
    if (typeof key !== 'string' || !Number.isInteger(number)) {
      return
    }
    try {
      if (message.type === 'forgeLocalRead') {
        await this.http.sendToWsConnections('forgeLocal', await this.forgeLocal.read(key, number), ws)
        return
      }
      const changed = message.type === 'forgeDraftWrite'
        ? await this.forgeLocal.writeDraft(key, number, String(message.data.slot), typeof message.data.text === 'string' ? message.data.text : null)
        : await this.forgeLocal.writeViewed(key, number, String(message.data.path), typeof message.data.fingerprint === 'string' ? message.data.fingerprint : null)
      await this.http.sendToWsConnections('forgeLocal', changed)
    } catch (error) {
      logger.warn('Server', 'Forges', `${key}#${number}: ${error instanceof Error ? error.message : String(error)}`)
      await this.http.sendToWsConnections('forgeLocal', { key, number, drafts: {}, viewed: {}, error: error instanceof Error ? error.message : String(error) }, ws)
    }
  }

  /**
   * Handles a message of the Git page: the reads are answered to the interface asking, a change of a checkout tells it
   * why it was refused, and the repository changed is read again and sent to every interface; a command started from
   * the page sends the repositories itself when it starts and when it ends.
   * @param message The message.
   * @param ws The connection of the interface.
   */
  private async onGitMessage (message: ConnectionMessage, ws: WebSocket): Promise<void> {
    const git = this.gitPage
    const send = async (type: string, payload: unknown): Promise<void> => this.http.sendToWsConnections(type, payload, ws)
    switch (message.type) {
      case 'gitRead':
        return send('gitRepositories', message.data?.kept === true ? await git.keptRepositories() : await git.repositories())
      case 'gitBranchesRead':
        return send('gitBranches', await git.branches(message.data.repository))
      case 'gitBranchListRead':
        return send('gitBranchList', await git.branchList(message.data.repository))
      case 'gitBranchLostRead':
        return send('gitBranchLost', await git.branchLost(message.data.repository, message.data.branches))
      case 'gitStashListRead':
        return send('gitStashList', await git.stashList(message.data.repository))
      case 'gitStashFilesRead':
        return send('gitStashFiles', await git.stashFiles(message.data.repository, message.data.stash))
      case 'gitBlameRead':
        return send('gitBlame', await git.blame(message.data.repository, message.data.checkout, message.data.path, message.data.commit ?? null))
      case 'gitFileHistoryRead':
        return send('gitFileHistory', await git.fileHistory(message.data.repository, message.data.request, message.data.start, message.data.path, message.data.after ?? null))
      case 'gitOpen':
        return send('gitResult', await git.open(message.data.repository, message.data.checkout, message.data.path, message.data.target))
      case 'gitConflictRead':
        return send('gitConflict', await git.conflict(message.data.repository, message.data.checkout, message.data.path))
      case 'gitConflictPromptRead':
        return send('gitConflictPrompt', await git.conflictPrompt(message.data.repository, message.data.checkout))
      case 'gitDiffRead':
        return send('gitDiff', await git.diff(message.data.target))
      case 'gitCommitFilesRead':
        return send('gitCommitFiles', await git.commitFiles(message.data.repository, message.data.base, message.data.tip))
      case 'gitSyncRead':
        return send('gitSync', await git.sync(message.data.repository, message.data.checkout, message.data.direction))
      case 'gitTreeRead':
        return send('gitTree', await git.tree(message.data.repository, message.data.request, message.data.skip, message.data.after, message.data.filter))
      case 'gitTreeOrderRead':
        return send('gitTreeOrder', await git.treeOrder(message.data.repository, message.data.request, message.data.filter))
      case 'gitAuthorsRead':
        return send('gitAuthors', await git.authors(message.data.repository))
      case 'gitAvatarsRead':
        return send('gitAvatars', await git.avatars(message.data.repository, message.data.authors))
      case 'gitRequestDownloadRead':
        return send('gitRequestDownload', await git.requestDownload(message.data))
      case 'gitReflogRead':
        return send('gitReflog', await git.reflog(message.data.repository, message.data.checkout))
      case 'gitStage':
      case 'gitDiscard':
      case 'gitStageLines':
      case 'gitSaveFile':
      case 'gitRun': {
        const result = message.type === 'gitStage'
          ? await git.stage(message.data.repository, message.data.checkout, message.data.paths, message.data.staged)
          : message.type === 'gitDiscard'
            ? await git.discard(message.data.repository, message.data.checkout, message.data.paths)
            : message.type === 'gitStageLines'
              ? await git.stageLines(message.data.repository, message.data.checkout, message.data.path, message.data.action, message.data.changes, message.data.seen, message.data.edited ?? null)
              : message.type === 'gitSaveFile'
                ? await git.saveFile(message.data.repository, message.data.checkout, message.data.path, message.data.content, message.data.written)
                : await git.run(message.data)
        await send('gitResult', result)
        if (message.type === 'gitSaveFile') {
          const { repository, checkout, path: file, content } = message.data
          await send('gitSaved', { repository, checkout, path: file, written: result.error === null ? fingerprint(content) : null })
        }
        if (message.type !== 'gitRun') {
          await this.http.sendToWsConnections('gitRepositories', await git.checkoutChanged(message.data.repository, message.data.checkout))
        }
        return
      }
      case 'gitActionStop':
      case 'gitActionDismiss':
        return git.action(message.data.repository, message.data.place, message.type === 'gitActionStop')
      default:
        logger.warn('Server', 'WS', `Unknown message type ${message.type}`)
    }
  }

  /**
   * Describes the development environment again in the background and publishes it.
   */
  private refreshEnvironment (): void {
    this.environment.refresh().catch((error: unknown) => {
      logger.warn('Server', 'Environment', `Not described: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /**
   * Sends the files of a space to one interface, or to every interface.
   * @param spaceId The identifier of the space.
   * @param ws The connection of the interface, every connection when omitted.
   * @param error Why a change of the files was refused, if it was.
   */
  private async sendFileTree (spaceId: string, ws?: WebSocket, error: string | null = null): Promise<void> {
    const space = this.fileSpaces.get(spaceId)
    const tree: FileTreePayload = space
      ? await space.tree()
      : { space: spaceId, root: '', exists: false, editable: false, entries: [], agentSkills: null, error: `${spaceId} is not a file space` }
    await this.http.sendToWsConnections('fileTree', error ? { ...tree, error } : tree, ws)
  }

  /**
   * Writes a file through its space as it stands once the write runs in turn, and reads the configuration again
   * when the files it is read from changed, applies it, a failure being reported, then sends the new state of the
   * file to the interface that asked and, once written, the files of its space to every interface before running
   * what the space does after a write.
   * @param spaceId The identifier of the space.
   * @param filePath The path of the file.
   * @param content Its new content.
   * @param baseUpdatedAt Last change of the file the content was edited from.
   * @param ws The connection of the interface.
   */
  private async writeFile (spaceId: string, filePath: string, content: string, baseUpdatedAt: string | null, ws: WebSocket): Promise<void> {
    const { file, reloaded } = await this.serializeFileChange(async () => {
      const space = this.fileSpaces.get(spaceId)
      const refusal = space ? this.writeRefusal(space) : null
      if (refusal !== null) {
        return { file: { ...unknownSpaceFile(spaceId, filePath), error: refusal }, reloaded: false }
      }
      const before = await this.fileSpaces.configSnapshot()
      const written = space ? await space.write(filePath, content, baseUpdatedAt) : unknownSpaceFile(spaceId, filePath)
      return { file: written, reloaded: written.saved && await this.reloadWhenConfigChanged(before) }
    })
    if (reloaded) {
      await this.applyConfig().catch((error: unknown) => this.reportConfigFailure('applied', error))
    }
    await this.http.sendToWsConnections('file', file, ws)
    if (file.saved) {
      await this.afterFileWrite(spaceId, filePath)
    }
  }

  /**
   * Runs a change of files of a person or an agent, or a read of the configuration, once the ones asked
   * before it ended, so that no two of them, nor the checks of the configuration around them, overlap.
   * @param change The change.
   * @returns What the change gives.
   */
  private async serializeFileChange<T> (change: () => Promise<T>): Promise<T> {
    const run = this._fileChanges.then(change)
    this._fileChanges = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Sends the files of a space to every interface once one of them was written, then runs what the
   * space does after a write.
   * @param spaceId The identifier of the space.
   * @param filePath The path of the file written.
   */
  async afterFileWrite (spaceId: string, filePath: string): Promise<void> {
    await this.sendFileTree(spaceId)
    await this.fileSpaces.get(spaceId)?.afterWrite?.(filePath)
  }

  /**
   * Reads the configuration again when the files it is read from changed, from a change of files running in
   * turn, leaving it to be applied once that change ends; a configuration that cannot be read is reported and
   * the one in use kept.
   * @param before The files the configuration was read from before a change.
   * @returns Whether the configuration was read again.
   */
  private async reloadWhenConfigChanged (before: ConfigFileState[]): Promise<boolean> {
    if (sameConfigFiles(before, await this.fileSpaces.configSnapshot())) {
      return false
    }
    try {
      await this.loadConfig()
    } catch (error) {
      this.reportConfigFailure('read', error)
      return false
    }
    return true
  }

  /**
   * Shows in the interfaces and the logs why the configuration could not be read or applied, giving only the
   * first line of the cause, never the lines of a file it may quote.
   * @param step What could not be done.
   * @param error Why.
   */
  private reportConfigFailure (step: 'read' | 'applied', error: unknown): void {
    const message = `Configuration not ${step}: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`
    logger.warn('Server', 'Config', message)
    this.notifyUser({ id: randomUUID(), client: 'devtool', message, level: 'error', date: Date.now() }).catch((failure: unknown) => {
      logger.warn('Server', 'Config', `Not sent: ${failure instanceof Error ? failure.message : String(failure)}`)
    })
  }

  /**
   * Changes the files and folders of a space for a person, through the space as it stands once the change runs
   * in turn, reads the configuration again when the files it is read from changed and applies it, then sends
   * the files of the space to every interface.
   * @param spaceId The identifier of the space.
   * @param change Changes the files of the space.
   * @returns Why the change was refused, null once done.
   */
  async changeFiles (spaceId: string, change: (space: FileSpace) => Promise<unknown>): Promise<string | null> {
    const { error, reloaded } = await this.serializeFileChange(async () => {
      const space = this.fileSpaces.get(spaceId)
      if (!space) {
        return { error: `${spaceId} is not a file space`, reloaded: false }
      }
      const refusal = this.writeRefusal(space)
      if (refusal !== null) {
        return { error: refusal, reloaded: false }
      }
      const before = await this.fileSpaces.configSnapshot()
      try {
        await change(space)
      } catch (failure) {
        return { error: failure instanceof Error ? failure.message : String(failure), reloaded: false }
      }
      return { error: null, reloaded: await this.reloadWhenConfigChanged(before) }
    })
    if (reloaded) {
      await this.applyConfig().catch((error: unknown) => this.reportConfigFailure('applied', error))
    }
    if (!error) {
      await this.sendFileTree(spaceId)
    }
    return error
  }

  /**
   * Makes a change of files of an agent in a space as agents see it, once the change runs in turn and only while the
   * space is still the one the change was allowed for, undone and refused when it changes the files the configuration
   * of the devtool is read from, the configuration then read again when the files restored differ from those read
   * last, and applied without the answer waiting for it; a change that cannot be fully undone is shown as a warning
   * of the configuration, naming the paths left.
   * @param spaceId The identifier of the space.
   * @param change The change.
   * @param allowed The space as it stood when the change was allowed.
   * @returns The file written for a write, or the refusal once the change is undone.
   * @throws {Error} When the space is unknown or was replaced by a reload since, the change fails, or it cannot be
   * undone.
   */
  async changeAsAgent (spaceId: string, change: McpFileChange, allowed: McpFileSpace): Promise<{ refused: false, file: FilePayload | null } | { refused: true, reason: 'config' | 'unreadable' }> {
    try {
      const { outcome, reloaded } = await this.serializeFileChange(async () => {
        const space = this.fileSpaces.getForAgents(spaceId)
        if (!space) {
          throw new Error(`${spaceId} is not a file space`)
        }
        if (space !== allowed) {
          throw new Error(`${spaceId} changed with the configuration since this change was allowed, ask for it again`)
        }
        const refusal = this.writeRefusal(space)
        if (refusal !== null) {
          throw new Error(refusal)
        }
        const changed = await changeUnlessConfigChanges(async () => this.fileSpaces.configSnapshot(), async () => applyAgentChange(space, change))
        const read = changed.refused && changed.reason === 'config' && await this.reloadWhenConfigChanged(this._readConfigFiles ?? [])
        return { outcome: changed, reloaded: read }
      })
      if (reloaded) {
        this.applyConfig().catch((error: unknown) => this.reportConfigFailure('applied', error))
      }
      return outcome.refused ? outcome : { refused: false, file: outcome.result }
    } catch (error) {
      if (error instanceof UndoError) {
        logger.error('Files', spaceId, error.message)
        if (this.configWrapper.addNewWarning('files', `a change of an agent could not be undone: ${error.problems.join('; ')}`)) {
          this.republishConfig()
        }
      }
      throw error
    }
  }

  /**
   * Watches the folders of scripts of the configuration, reloading it shortly after a file is added,
   * removed or renamed in one of them.
   */
  private watchScriptFolders (): void {
    for (const watcher of this._scriptWatchers) {
      watcher.close()
    }

    const folders = new Set(
      Object.values(this.config.projects).flatMap(project => Object.values(project.directories).flatMap(directory => directory.scripts.map(folder => folder.path)))
    )
    this._scriptWatchers = [...folders].map(folder =>
      watch(folder, event => {
        if (event === 'rename') {
          this.reconfigureSoon('Scripts')
        }
      }).on('error', error => logger.warn('Server', 'Scripts', `${folder}: ${error.message}`))
    )
  }

  /**
   * Watches the repositories whose worktrees hold copies of sections, reloading the configuration shortly after a
   * worktree is added or removed, git listing each worktree as a folder of `worktrees` in the folder of the repository,
   * and once what a worktree has checked out is no longer what it was when read: another branch or commit, or files
   * checked out since, as the files git keeps in that folder tell it. Once watched, the worktrees of each repository
   * read are stamped again, for a worktree added, removed or changed in between.
   * @param repositories The folders of the repositories, shared by their worktrees.
   * @param checkouts What each worktree had checked out when read, stamped by the folder git keeps it in.
   */
  private watchWorktrees (repositories: string[], checkouts: Record<string, string>): void {
    for (const watcher of this._worktreeWatchers) {
      watcher.close()
    }
    const reload = (): void => {
      this.reconfigureSoon('Worktrees')
    }
    const watched: WatchedFolder[] = []
    for (const repository of repositories) {
      watched.push({ folder: repository, matches: name => name.split(path.sep)[0] === WORKTREES_FOLDER && name.split(path.sep).length <= 2, changed: reload })
      const worktrees = path.join(repository, WORKTREES_FOLDER)
      if (existsSync(worktrees)) {
        watched.push({ folder: worktrees, matches: name => !name.includes(path.sep), changed: reload })
      }
    }
    for (const [folder, stamp] of Object.entries(checkouts)) {
      const compare = (): void => {
        void stampCheckout(folder).then(now => {
          if (now !== stamp) {
            reload()
          }
        })
      }
      watched.push({ folder, matches: name => name === WORKTREE_HEAD_FILE || name === WORKTREE_INDEX_FILE, changed: compare })
      const logs = path.join(folder, WORKTREE_LOGS_FOLDER)
      if (existsSync(logs)) {
        watched.push({ folder: logs, matches: name => name === WORKTREE_HEAD_FILE, changed: compare })
      }
    }
    this._worktreeWatchers = watched.flatMap(({ folder, matches, changed }) => {
      try {
        return [watch(folder, (_event, name) => {
          if (name && matches(name)) {
            changed()
          }
        }).on('error', error => logger.warn('Server', 'Worktrees', `${folder}: ${error.message}`))]
      } catch (error) {
        logger.warn('Server', 'Worktrees', `${folder} cannot be watched: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
    })
    for (const repository of repositories.filter(candidate => Object.hasOwn(checkouts, candidate))) {
      const read = Object.keys(checkouts).filter(folder => folder === repository || path.dirname(folder) === path.join(repository, WORKTREES_FOLDER))
      void stampCheckouts(repository).then(now => {
        if (read.length !== Object.keys(now).length || Object.entries(now).some(([folder, stamp]) => checkouts[folder] !== stamp)) {
          reload()
        }
      }, (error: unknown) => {
        logger.warn('Server', 'Worktrees', `${repository}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  }

  /**
   * Lists the local files a worktree is missing, from the working tree of the sections themselves, as the copy of a
   * section in the worktree names them, or copies those approved, between the folders they were approved between.
   * @param section The copy of a section in the worktree.
   * @param approved The files to copy and their folders, as listed when the copy was approved; null to list them only.
   * The copy runs in turn with the changes of files, reading the worktree as it then stands: it is refused once the
   * copy of the section names other folders, the files it now lists given with the refusal, while the worktree is
   * being removed or once it is gone, and copies no file outside the approved ones.
   * @param asAgent Whether an agent copies them: a copy changing the files the configuration is read from is then undone and refused.
   * @returns The files, or why they could not be listed or copied.
   */
  async worktreeFiles (section: string, approved: WorktreeFilesApproval | null, asAgent = false): Promise<WorktreeFilesPayload> {
    return approved ? this.serializeFileChange(async () => this.worktreeFilesNow(section, approved, asAgent)) : this.worktreeFilesNow(section, null, asAgent)
  }

  /**
   * Lists or copies the local files of a worktree as the configuration read last places it, see {@link worktreeFiles}.
   * @param section The copy of a section in the worktree.
   * @param approved The files to copy and their folders; null to list them only.
   * @param asAgent Whether an agent copies them.
   * @returns The files, or why they could not be listed or copied.
   */
  private async worktreeFilesNow (section: string, approved: WorktreeFilesApproval | null, asAgent: boolean): Promise<WorktreeFilesPayload> {
    const worktree = this.config.projects[section]?.worktree
    const empty: WorktreeFilesPayload = { section, source: worktree?.source ?? '', worktree: worktree?.path ?? '', missing: [], present: [], copied: [], failed: [], error: null }
    if (!worktree) {
      return { ...empty, error: `${section} is not the copy of a section in a worktree` }
    }
    const removing = this.removingWorktree(worktree.path)
    if (approved && (removing !== null || !existsSync(worktree.path))) {
      return { ...empty, error: removing === null ? `${worktree.path} is gone: nothing is copied` : `the worktree ${removing} is being removed: nothing is copied` }
    }
    const moved = approved !== null && (approved.source !== worktree.source || approved.worktree !== worktree.path)
    const place: WorktreeFilesPlace = {
      source: worktree.source,
      worktree: worktree.path,
      patterns: worktree.copy,
      skipped: [...new Set(Object.values(this.config.projects).flatMap(project => (project.worktree?.repository === worktree.repository ? [project.worktree.path] : [])))]
    }
    try {
      if (!approved || moved) {
        const listed = { ...empty, ...(await listWorktreeFiles(place)) }
        return moved ? { ...listed, error: `${section} names other folders since the copy was allowed: ask again` } : listed
      }
      if (!asAgent) {
        return { ...empty, ...(await copyWorktreeFiles(place, { only: approved.files })) }
      }
      const guarded = await changeUnlessConfigChanges(async () => this.fileSpaces.configSnapshot(), async () => {
        const written = new Map<string, string>()
        const report = await copyWorktreeFiles(place, { only: approved.files, written })
        const created = [...written].map(([file, hash]) => ({ path: path.join(place.worktree, file), hash }))
        return { result: report, keep: keepNothing, undo: async () => removeCreatedFiles(created) }
      })
      if (guarded.refused) {
        return { ...empty, error: guarded.reason === 'config' ? 'the copy changed the files the configuration is read from: it is undone' : 'a file of the configuration cannot be read: nothing is copied' }
      }
      return { ...empty, ...guarded.result }
    } catch (error) {
      return { ...empty, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Tells what removing a worktree would lose and stop: the changes it holds, the files git ignores in it and the
   * commands running in it.
   * @param section The copy of a section in the worktree.
   * @returns What removing it would lose and stop, or why it cannot be removed.
   */
  async worktreeRemoval (section: string): Promise<WorktreeRemovalPayload> {
    const worktree = this.config.projects[section]?.worktree
    const removal: WorktreeRemovalPayload = { section, path: worktree?.path ?? '', branch: worktree?.branch ?? '', changes: [], ignored: 0, fingerprint: '', running: [], removable: false, removed: false, error: null }
    if (!worktree) {
      return { ...removal, error: `${section} is not the copy of a section in a worktree` }
    }
    removal.running = this.streamsInWorktree(worktree.path).filter(stream => stream.running).map(stream => stream.name)
    try {
      if ((await listGitWorktrees(worktree.source)).some(listed => listed.path === worktree.path && listed.locked)) {
        return { ...removal, error: `${worktree.path} is locked: unlock it with git worktree unlock, then ask again` }
      }
      return { ...removal, ...(await readWorktreeContent(worktree.path)), removable: true }
    } catch (error) {
      return { ...removal, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Removes a worktree with its files, the changes it holds included, keeping its branch, as long as it holds what
   * was shown: no command starts in it, no local file is copied to it and no service is served from it from the first
   * reading to the end; the commands running in it are stopped and their terminals closed first, then the shared hosts
   * it serves are given back to their sections and applied, then, in turn with the changes of files, it is read again,
   * removed and the configuration read again, so that nothing written in it before is lost without being shown;
   * the removal is refused whenever one of these steps finds something else than what was shown or fails, the shared
   * hosts then served from it again, and while another removal of the worktree runs.
   * @param section The copy of a section in the worktree.
   * @param shown The folder, the fingerprint and the commands running the worktree had when its removal was asked.
   * @returns What was removed, or what it now holds and why it was not removed.
   */
  async removeWorktree (section: string, shown: Pick<WorktreeRemovalPayload, 'path' | 'fingerprint' | 'running'>): Promise<WorktreeRemovalPayload> {
    const configured = this.config.projects[section]?.worktree?.path
    const marks = configured === undefined ? [] : [...new Set([configured, realPathOf(configured)])]
    const removing = this._removingWorktrees ??= new Set<string>()
    if (marks.some(mark => removing.has(mark))) {
      return { ...(await this.worktreeRemoval(section)), error: 'The worktree is already being removed' }
    }
    for (const mark of marks) {
      removing.add(mark)
    }
    try {
      const removal = await this.worktreeRemoval(section)
      if (!removal.removable) {
        return removal
      }
      if (removal.path !== shown.path) {
        return { ...removal, error: `${section} names another folder since its removal was asked: check what is lost again` }
      }
      if (removal.fingerprint !== shown.fingerprint || JSON.stringify(removal.running) !== JSON.stringify(shown.running)) {
        return { ...removal, error: 'The worktree changed since what it holds was shown: check what is lost again' }
      }
      const source = this.config.projects[section]?.worktree?.source
      if (!source) {
        return { ...removal, removable: false, error: `${section} is not the copy of a section in a worktree` }
      }
      const failures = await this.closeStreams(this.streamsInWorktree(shown.path))
      if (failures.length) {
        return { ...(await this.worktreeRemoval(section)), error: `Not removed, these commands could not be stopped: ${failures.join('; ')}` }
      }
      const given = await this.giveBackSharedHosts(shown.path)
      if (given.error !== null) {
        return { ...(await this.worktreeRemoval(section)), error: `Not removed, the load balancer cannot stop serving its shared hosts: ${given.error}` }
      }
      const outcome = await this.serializeFileChange(async (): Promise<WorktreeRemovalPayload> => {
        const stopped = await this.worktreeRemoval(section)
        if (stopped.removable && stopped.path !== shown.path) {
          return { ...stopped, error: `${section} names another folder since its removal was asked: check what is lost again` }
        }
        if (!stopped.removable || stopped.running.length || stopped.fingerprint !== shown.fingerprint) {
          return { ...stopped, error: stopped.error ?? 'The worktree changed while its commands stopped: check what is lost again' }
        }
        try {
          await removeGitWorktree(source, shown.path)
        } catch (error) {
          return { ...stopped, removable: false, error: error instanceof Error ? error.message : String(error) }
        }
        const read = await this.loadConfig().then(() => null, (error: unknown) => error instanceof Error ? error.message : String(error))
        return { ...stopped, removable: false, removed: true, error: read && `Removed, but the configuration could not be read: ${read}` }
      }).catch(async (error: unknown) => ({ ...(await this.worktreeRemoval(section)), error: error instanceof Error ? error.message : String(error) }))
      if (!outcome.removed) {
        const failures = await this.restoreSharedHosts(shown.path, given.changes)
        return failures.length ? { ...outcome, error: `${outcome.error ?? 'Not removed'}; its shared hosts are not served from it again: ${failures.join('; ')}` } : outcome
      }
      if (outcome.error) {
        return outcome
      }
      const applied = await this.applyConfig().then(() => null, (error: unknown) => error instanceof Error ? error.message : String(error))
      return { ...outcome, error: applied && `Removed, but the configuration could not be applied: ${applied}` }
    } finally {
      for (const mark of marks) {
        removing.delete(mark)
      }
    }
  }

  /**
   * Removes a worktree as {@link removeWorktree} does, its checkout on the Git page showing the removal while it runs
   * and its error once it fails; an error no checkout shows, its worktree removed or never shown, is told to every
   * interface.
   * @param section The copy of a section in the worktree.
   * @param shown The folder, the fingerprint and the commands running the worktree had when its removal was asked.
   * @returns What was removed, or what it now holds and why it was not removed.
   */
  private async removeWorktreeTracked (section: string, shown: Pick<WorktreeRemovalPayload, 'path' | 'fingerprint' | 'running'>): Promise<WorktreeRemovalPayload> {
    const done: { outcome: WorktreeRemovalPayload | null } = { outcome: null }
    const tracked = await this.gitPage.track(shown.path, 'Remove the worktree', async () => {
      done.outcome = await this.removeWorktree(section, shown)
      return done.outcome.error
    })
    const result: WorktreeRemovalPayload = done.outcome ?? { section, path: shown.path, branch: '', changes: [], ignored: 0, fingerprint: '', running: [], removable: false, removed: false, error: tracked.error }
    if (tracked.error !== null && (!tracked.shown || result.removed)) {
      await this.notifyUser({ id: randomUUID(), client: 'devtool', message: `Worktree ${shown.path} ${result.removed ? 'removed, with an error' : 'not removed'}: ${tracked.error}`, level: 'error', date: Date.now() })
    }
    return result
  }

  /**
   * Gives the shared hosts a worktree serves, whatever links lead to it, back to their sections and applies the
   * configuration, putting the choices back when it cannot be applied.
   * @param folder The folder of the worktree.
   * @returns The changes made, to put back if the worktree is kept, or why the hosts could not be given back.
   */
  private async giveBackSharedHosts (folder: string): Promise<{ changes: ServingChange[], error: string | null }> {
    const real = realPathOf(folder)
    let changes: ServingChange[] = []
    try {
      changes = await this.worktreeState.giveBack((_key, serving) => realPathOf(serving.worktree) === real)
      if (changes.length) {
        await this.reconfigure()
      }
      return { changes, error: null }
    } catch (error) {
      const failures = await this.restoreSharedHosts(folder, changes)
      return { changes: [], error: `${error instanceof Error ? error.message : String(error)}${failures.length ? `; not served from it again: ${failures.join('; ')}` : ''}` }
    }
  }

  /**
   * Makes a worktree serve again the shared hosts given back from it, host by host, unless another change was made
   * since, then applies the configuration once any was served again.
   * @param folder The folder of the worktree.
   * @param changes The changes that gave them back.
   * @returns Why each host, or the configuration, could not be served again, empty once all are.
   */
  private async restoreSharedHosts (folder: string, changes: ServingChange[]): Promise<string[]> {
    const failures: string[] = []
    let restored = false
    for (const { key, previous, revision } of changes) {
      try {
        restored = await this.worktreeState.putBack(key, previous, revision) || restored
      } catch (error) {
        failures.push(`${key}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (restored) {
      await this.reconfigure().catch((error: unknown) => {
        failures.push(`the configuration: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    for (const failure of failures) {
      logger.warn('Server', 'Worktrees', `${folder} cannot serve its shared hosts again: ${failure}`)
    }
    return failures
  }

  /**
   * Lists the terminals of a worktree: those of the copies of the sections in it, and those running in its folder.
   * @param folder The folder of the worktree.
   * @returns The terminals.
   */
  private streamsInWorktree (folder: string): DevtoolCommandStream[] {
    const real = realPathOf(folder)
    return this.commandStreams.filter(stream => (stream.projectSlug !== null && this.config.projects[stream.projectSlug]?.worktree?.path === folder)
      || isInFolder(real, realPathOf(stream.cwd))
      || (stream.launchedIn !== null && isInFolder(real, stream.launchedIn)))
  }

  /**
   * Tells why no command may start in a folder: it lies in a worktree being removed, whatever links lead to it.
   * @param folder The folder the command runs in.
   * @returns Why it may not start, null when it may.
   */
  startRefusal (folder: string): string | null {
    const removing = this.removingWorktree(folder)
    return removing === null ? null : `Not started: the worktree ${removing} is being removed`
  }

  /**
   * Tells why nothing may be written in a space of files: it lies in a worktree being removed, or in a worktree the
   * configuration read last names whose folder is gone, which a write would create again.
   * @param space The space.
   * @returns Why nothing may be written, null when it may.
   */
  private writeRefusal (space: FileSpace): string | null {
    const removing = this.removingWorktree(space.root)
    if (removing !== null) {
      return `the worktree ${removing} is being removed: nothing is written in it`
    }
    const gone = Object.values(this.config.projects).find(project => project.worktree && isInFolder(project.worktree.path, space.root) && !existsSync(project.worktree.path))
    return gone?.worktree ? `the worktree ${gone.worktree.path} is gone: nothing is written in it` : null
  }

  /**
   * Finds the worktree being removed a folder lies in, by its path or the links leading to it.
   * @param folder The folder.
   * @returns The real path of the worktree, null when the folder lies in none being removed.
   */
  private removingWorktree (folder: string): string | null {
    const real = realPathOf(folder)
    return [...this._removingWorktrees ?? []].find(worktree => isInFolder(worktree, real) || isInFolder(worktree, folder)) ?? null
  }

  /**
   * Stops the commands of the copies of sections in worktrees that are gone, their copy left the configuration and
   * their folder the disk, and closes their terminals.
   */
  private async closeStreamsOfGoneWorktrees (): Promise<void> {
    await this.closeStreams(this.commandStreams.filter(stream => stream.projectSlug?.includes(WORKTREE_SEPARATOR) === true && !this.config.projects[stream.projectSlug] && !existsSync(stream.cwd)))
  }

  /**
   * Stops commands and closes their terminals, waiting for those already being closed rather than closing them again,
   * a failure logged without stopping the others, and a terminal still running after {@link CLOSE_DEADLINE_MS}
   * counted as failed, its close going on.
   * @param streams The terminals.
   * @returns Why each terminal that could not be stopped and closed could not, empty once all are.
   */
  private async closeStreams (streams: DevtoolCommandStream[]): Promise<string[]> {
    const closing = this._closingStreams ??= new Map<DevtoolCommandStream, Promise<string | null>>()
    const results = await Promise.all(streams.map(async stream => {
      let close = closing.get(stream)
      if (!close) {
        close = (async (): Promise<string | null> => {
          try {
            await stream.update({ action: 'stop' })
            await stream.update({ action: 'close' })
            return null
          } catch (error) {
            const failure = `${stream.name}: ${error instanceof Error ? error.message : String(error)}`
            logger.warn('Server', 'Worktrees', failure)
            return failure
          } finally {
            closing.delete(stream)
          }
        })()
        closing.set(stream, close)
      }
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<string>(resolve => {
        timer = setTimeout(() => resolve(`${stream.name}: still running ${CLOSE_DEADLINE_MS / 1000} s after it was asked to stop`), CLOSE_DEADLINE_MS)
      })
      try {
        return await Promise.race([close, late])
      } finally {
        clearTimeout(timer)
      }
    }))
    return results.filter(failure => failure !== null)
  }

  /**
   * Makes the copy of a service in a worktree serve hosts it shares with the service of the section itself, or gives
   * them back to the section, then applies the configuration. When it cannot be applied, the choice of the
   * configuration the load balancer of this process serves is put back for each host, or the choice kept before when
   * the load balancer runs apart, unless another change of the host was made since.
   * @param section The section itself.
   * @param directory The directory of the service.
   * @param service The slug of the service.
   * @param hosts The hosts, null for every host the copy shares when serving, every host a worktree serves when
   * giving back.
   * @param worktree The name of the worktree, null to give the hosts back.
   * @param folder When given, the folder the worktree was allowed with, the change being refused once its name names
   * another folder.
   * @returns Who serves each host changed in the configuration the load balancer serves, another change made
   * meanwhile showing, and whether the load balancer of this process applied it; false when no load balancer runs in
   * this process, the choice then kept for a load balancer running apart, which applies it as it reads it.
   * @throws When the copy of the service in the worktree does not share a host, or the load balancer fails.
   */
  async serveFromWorktree (section: string, directory: string, service: string, hosts: string[] | null, worktree: string | null, folder?: string): Promise<WorktreeServing> {
    const key = serviceKey(section, directory, service)
    const rule = this.config.projects[section]?.directories[directory]?.loadBalancer[service]
    if (!rule) {
      throw new Error(`${key} names no service`)
    }
    let changes: ServingChange[]
    if (worktree !== null) {
      const copy = Object.values(this.config.projects).find(project => project.worktree?.base === section && project.worktree.name === worktree)
      const shared = (copy?.directories[directory]?.loadBalancer[service]?.sharedHosts ?? []).map(host => host.toLowerCase())
      if (!copy?.worktree || !shared.length) {
        throw new Error(`${key} has no copy in the worktree ${worktree} sharing its hosts`)
      }
      const unshared = hosts?.find(host => !shared.includes(host.toLowerCase()))
      if (unshared !== undefined) {
        throw new Error(`${key} has no copy in the worktree ${worktree} sharing ${unshared}`)
      }
      if (folder !== undefined && copy.worktree.path !== folder) {
        throw new Error(`the worktree ${worktree} names another folder since it was allowed: ask again`)
      }
      if (this.removingWorktree(copy.worktree.path) !== null) {
        throw new Error(`the worktree ${worktree} is being removed`)
      }
      changes = await this.worktreeState.serve((hosts ?? shared).map(host => sharedHostKey(key, host)), { repository: copy.worktree.repository, worktree: copy.worktree.path })
    } else if (hosts) {
      const unknown = hosts.find(host => !rule.hosts.some(candidate => candidate.toLowerCase() === host.toLowerCase()))
      if (unknown !== undefined) {
        throw new Error(`${key} has no host ${unknown}`)
      }
      changes = await this.worktreeState.serve(hosts.map(host => sharedHostKey(key, host)), null)
    } else {
      changes = await this.worktreeState.giveBack(candidate => parseSharedHostKey(candidate)?.service === key)
    }
    try {
      await this.reconfigure()
    } catch (error) {
      for (const change of changes) {
        try {
          await this.worktreeState.putBack(change.key, this.lb ? this.servingServed(section, directory, service, parseSharedHostKey(change.key)!.host) : change.previous, change.revision)
        } catch (restoreError) {
          logger.warn('Server', 'Worktrees', `${change.key} cannot be put back: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`)
        }
      }
      await this.reconfigure().catch((restoreError: unknown) => {
        logger.warn('Server', 'Worktrees', `${key} cannot be put back: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`)
      })
      throw error
    }
    const servedBy = this.servedConfig().projects[section]?.directories[directory]?.loadBalancer[service]?.servedBy ?? {}
    return {
      applied: this.lb !== null,
      servedBy: Object.fromEntries(changes.map(change => parseSharedHostKey(change.key)!.host).map(host => [host, Object.hasOwn(servedBy, host) ? servedBy[host] : null]))
    }
  }

  /**
   * Gives the worktree serving a shared host of a service in the configuration the load balancer serves.
   * @param section The section itself.
   * @param directory The directory of the service.
   * @param service The slug of the service.
   * @param host The host, lower case.
   * @returns The worktree, null when the section serves it itself.
   */
  private servingServed (section: string, directory: string, service: string, host: string): ServingWorktree | null {
    const served = this.servedConfig()
    const servedBy = served.projects[section]?.directories[directory]?.loadBalancer[service]?.servedBy ?? {}
    const name = Object.hasOwn(servedBy, host) ? servedBy[host] : null
    const copy = name === null ? undefined : Object.values(served.projects).find(project => project.worktree?.base === section && project.worktree.name === name)
    return copy?.worktree ? { repository: copy.worktree.repository, worktree: copy.worktree.path } : null
  }

  /**
   * Chooses the copies of the projects dependencies of a directory come from, then reads the configuration again;
   * choosing the default of a dependency, the copy in the same worktree or the sections themselves without one,
   * forgets its choice. Every change is checked before any is made: one refused leaves them all as they were.
   * @param section The section holding the directory, the copy of a section in a worktree included.
   * @param directory The directory.
   * @param sources The dependencies and where each comes from.
   * @returns Each dependency as the configuration read again lists it, null when it no longer does.
   * @throws When the directory does not list a dependency, a worktree holds no copy of its project or one of the
   * worktrees is being removed, the choices cannot be kept, or the load balancer fails to apply the configuration.
   */
  async dependOn (section: string, directory: string, sources: DependencySource[]): Promise<(DirectoryDependency | null)[]> {
    const project = this.config.projects[section] as ProjectDefinition | undefined
    const owner = project?.worktree ?? null
    if (owner && this.removingWorktree(owner.path) !== null) {
      throw new Error(`the worktree ${owner.name} is being removed`)
    }
    const changes = sources.map(({ dependency, worktree, folder }): DependencyChange => {
      const listed = project?.directories[directory]?.dependencies.find(candidate => candidate.key === dependency)
      if (!listed) {
        throw new Error(`${section}/${directory} takes nothing named ${dependency}`)
      }
      const source = worktree === null ? null : this.dependencySource(listed.project, worktree, folder)
      const fallback = owner && listed.worktrees.includes(owner.name) ? owner.name : null
      return {
        section: owner?.base ?? section,
        project: directory,
        owner: owner ? { repository: owner.repository, worktree: owner.path } : null,
        dependency,
        source: worktree === fallback ? undefined : source
      }
    })
    await this.worktreeState.depend(changes)
    await this.reconfigure()
    const dependencies = this.config.projects[section]?.directories[directory]?.dependencies ?? []
    return sources.map(({ dependency }) => dependencies.find(candidate => candidate.key === dependency) ?? null)
  }

  /**
   * Finds the worktree whose copy of a project a dependency is to come from.
   * @param project The slug of the project.
   * @param worktree The name of the worktree.
   * @param folder When given, the folder the worktree was allowed with.
   * @returns The worktree.
   * @throws When the worktree holds no copy of the project, is in another folder or is being removed.
   */
  private dependencySource (project: string, worktree: string, folder?: string): ServingWorktree {
    const copy = Object.values(this.config.projects).find(candidate => candidate.worktree?.name === worktree && Object.hasOwn(candidate.directories, project))?.worktree
    if (!copy) {
      throw new Error(`the worktree ${worktree} holds no copy of ${project}`)
    }
    if (folder !== undefined && copy.path !== folder) {
      throw new Error(`the worktree ${worktree} names another folder since it was allowed: ask again`)
    }
    if (this.removingWorktree(copy.path) !== null) {
      throw new Error(`the worktree ${worktree} is being removed`)
    }
    return { repository: copy.repository, worktree: copy.path }
  }

  /**
   * Reads the configuration again shortly, once a burst of changes ends.
   * @param origin Names what changed in the log of a failure.
   */
  private reconfigureSoon (origin: string): void {
    if (this._scriptChangeTimer) {
      clearTimeout(this._scriptChangeTimer)
    }
    this._scriptChangeTimer = setTimeout(() => {
      this.reconfigure().catch((error: unknown) => {
        logger.warn('Server', origin, error instanceof Error ? error.message : String(error))
      })
    }, SCRIPT_CHANGE_DELAY_MS)
  }

  /**
   * Finds what the server does on its own around a command of the configuration.
   * @param projectSlug The project of the command.
   * @param directorySlug Its directory.
   * @param commandSlug The command.
   * @returns The automation, null when the command declares none.
   */
  commandAutomation (projectSlug: string, directorySlug: string, commandSlug: string): CommandAutomation | null {
    return this.configWrapper.automations[`${projectSlug}/${directorySlug}/${commandSlug}`] ?? null
  }

  /**
   * Gives what a command of the configuration is as the configuration read last declares it, its automation
   * included, hashed so that it tells versions apart without showing their values.
   * @param projectSlug The project of the command.
   * @param directorySlug Its directory.
   * @param commandSlug The command.
   * @returns Its fingerprint, null when the configuration declares no such command.
   */
  commandFingerprint (projectSlug: string, directorySlug: string, commandSlug: string): string | null {
    const command = this.config.projects[projectSlug]?.directories[directorySlug]?.extras[commandSlug] as DirectoryExtra | undefined
    if (!command) {
      return null
    }
    const automation = automationValues(this.commandAutomation(projectSlug, directorySlug, commandSlug))
    return createHash('sha256').update(JSON.stringify({ command, automation })).digest('hex')
  }

  /**
   * Forgets a closed terminal.
   * @param streamSlug The slug of the terminal.
   */
  removeCommandStream (streamSlug: string): void {
    this.commandStreams = this.commandStreams.filter(stream => stream.slug !== streamSlug)
    this.mcp.streamsChanged()
  }

  /**
   * Reads the configuration again in turn with the changes of files, so that it is never read in the middle
   * of one, then applies it.
   */
  async reconfigure (): Promise<void> {
    await this.serializeFileChange(async () => this.loadConfig())
    await this.applyConfig()
  }

  /**
   * Lists the devtool as the configuration read last says, without waiting for the file to be written, applies
   * it to the load balancer when it runs in this process, lists the interface addresses it serves once applied,
   * unless a later application was applied already, and sends the configuration to the interfaces, outside of the
   * turn of the changes of files as the load balancer may wait for its connections to end. The interfaces get the
   * configuration even when the load balancer cannot take it, then each terminal whose command the configuration now
   * gives other values than those it took, or again the same ones. The commands of worktrees that are gone are
   * stopped alongside, and the Git page reads its repositories again, its checkouts following the configuration.
   * @returns Resolves once applied, rejects with the failure of the load balancer, if any.
   */
  private async applyConfig (): Promise<void> {
    const config = this.config
    const apply = ++this._applies
    void this.publishInstance()
    this.closeStreamsOfGoneWorktrees().catch((error: unknown) => {
      logger.warn('Server', 'Worktrees', error instanceof Error ? error.message : String(error))
    })
    let loadBalancerFailure: { error: unknown } | null = null
    try {
      if (this.lb && (await this.lb.reload(config, this.serviceHeaders))) {
        await this.lb.recreate()
      }
    } catch (error) {
      loadBalancerFailure = { error }
    }
    if (!loadBalancerFailure && apply > this._servedApply) {
      this._servedApply = apply
      this._servedConfig = config
      void this.publishInstance()
    }
    await this.http.sendToWsConnections('config', this.configWrapper.getForClient(this.version))
    this.gitPage.refreshShown()
    for (const stream of this.commandStreams) {
      await stream.configChanged()
    }
    await this.authSession.publish()
    if (loadBalancerFailure) {
      throw loadBalancerFailure.error
    }
  }

  /**
   * Gives the configuration the load balancer serves: the last one it took, else the configuration read.
   * @returns The configuration.
   */
  servedConfig (): RuntimeConfig {
    return this._servedConfig ?? this.config
  }

  /**
   * Tells who the devtool is and where its interface opens, as the load balancer serves it, unless
   * `adt.exposeToDesktop` keeps it out of the devtools listed on the machine.
   * @returns Its process, names, version, start time and interface addresses, null when it is not listed or does
   * not listen yet.
   */
  identity (): DevtoolIdentity | null {
    const serverPort = this.http.port()
    if (!this.config.adt.exposeToDesktop || serverPort === null) {
      return null
    }
    const served = this.servedConfig()
    return {
      format: INSTANCE_FORMAT,
      pid: process.pid,
      name: this.config.adt.name,
      displayName: this.config.adt.displayName,
      version: this.version,
      startedAt: this._startedAt,
      uiUrl: uiUrlOf(served, serverPort),
      localUrl: localUiUrlOf(served.adt.uiPath, serverPort)
    }
  }

  /**
   * Lists the devtool among the devtools running on the machine, or stops listing it, as `adt.exposeToDesktop` says.
   * @returns Resolves once written, never rejecting.
   */
  private publishInstance (): Promise<void> {
    const identity = this.identity()
    const serverPort = this.http.port()
    return this._instances.publish(identity && serverPort !== null ? { ...identity, serverPort } : null)
  }

  /**
   * Sends the configuration to every interface again, such as once a warning is added to it.
   */
  private republishConfig (): void {
    this.publish('config', this.configWrapper.getForClient(this.version)).catch((error: unknown) => {
      logger.warn('Server', 'Config', `Not sent: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /**
   * Starts a command in a terminal and keeps it among the streams of the server.
   * @param data The command.
   * @param hooks What the server adds to a command it starts itself.
   * @returns The terminal.
   */
  async newCommandStream (data: CommandStreamCreatePayload, hooks: CommandStreamHooks = {}): Promise<DevtoolCommandStream> {
    return DevtoolCommandStream.create(this, data, false, hooks, stream => {
      this.commandStreams.push(stream)
      this.bootstrap.watch(stream)
      this.mcp.streamsChanged()
    })
  }

  /**
   * Starts an agent of the configuration run by a command in a terminal of a project, of one of its directories, or
   * of a repository of the Git page or one of its checkouts, its prompt given once the value blocks of the command
   * are read, and shows the terminal to the interface.
   * @param data The agent, the project and directory, the prompt and the terminal.
   */
  private async startAgent (data: AgentStartPayload): Promise<void> {
    const agent = this.config.adt.agents.find(item => item.slug === data.agent)
    const project = data.projectSlug === null ? undefined : this.config.projects[data.projectSlug]
    const repository = data.projectSlug === null && data.repository ? (await this.gitPage.find()).find(candidate => candidate.id === data.repository && candidate.commonDir !== '') : undefined
    const checkout = repository && data.checkout ? repository.worktrees.find(worktree => !worktree.bare && worktree.path === data.checkout) : undefined
    if (!agent?.args || !(project || repository) || (project && data.directorySlug !== null && !project.directories[data.directorySlug]) || (data.checkout && !checkout)) {
      logger.warn('Server', 'Agents', `No agent ${data.agent} run by a command in ${data.projectSlug ?? data.repository ?? ''}/${data.directorySlug ?? data.checkout ?? ''}`)
      return
    }
    await this.newCommandStream(
      {
        projectSlug: project ? data.projectSlug : null,
        directorySlug: project ? data.directorySlug : null,
        args: agent.args,
        env: agent.env,
        name: data.name,
        options: { redirect: true, values: { PROMPT: data.prompt }, ...(repository ? { cwd: checkout?.path ?? repository.path } : {}) }
      },
      { automation: this.configWrapper.automations[agentAutomationKey(agent.slug)] ?? null }
    )
  }

  /**
   * Starts a command outside of any terminal, leaving it running on its own.
   * @param data The command.
   */
  async newCommandDetached (data: CommandStreamCreatePayload): Promise<void> {
    await DevtoolCommandStream.create(this, data, true)
  }

  private async updateCommandStream (data: CommandStreamUpdatePayload): Promise<void> {
    const stream = this.commandStreams.find(item => item.slug === data.streamSlug)
    if (!stream) {
      throw new Error('Command stream not found')
    }
    await stream.update({
      action: data.action,
      options: data.options
    })
  }

  /**
   * Stops the processes holding the port a command could not use, or forgets the conflict.
   * @param data The stream of the command and what to do.
   */
  private async resolvePortConflict (data: CommandStreamPortConflictPayload): Promise<void> {
    if (data.action !== 'kill' && data.action !== 'killAndRestart' && data.action !== 'dismiss') {
      return
    }
    await this.commandStreams.find(item => item.slug === data.streamSlug)?.resolvePortConflict(data.action)
  }

  /**
   * Types what an interface sent into a terminal.
   * @param data The terminal and the typed text.
   */
  private streamInput (data: CommandStreamInputPayload): void {
    const stream = this.commandStreams.find(item => item.slug === data.streamSlug)
    if (!stream) {
      return
    }
    stream.writeInput(data.data)
  }

  /**
   * Resizes a terminal to the size of its view in an interface.
   * @param data The terminal and its new columns and rows.
   */
  private streamResize (data: CommandStreamResizePayload): void {
    const stream = this.commandStreams.find(item => item.slug === data.streamSlug)
    if (!stream) {
      return
    }
    stream.resize(data.cols, data.rows)
  }

  /**
   * Loads the configuration and hands it to the CDN session, the bootstrap, the readers of the headers and cookies of
   * the services, the environment, the certificates, the pull requests and issues, the file spaces and the MCP
   * server, noting the files it was read from, then watches its folders of scripts.
   */
  private async loadConfig (): Promise<void> {
    const readFiles = await this.fileSpaces.configSnapshot()
    const nextConfig = await this.configProvider()
    const configWrapper = new DevtoolConfigure(nextConfig.raw, nextConfig.origin, this.worktreeState)
    await configWrapper.reconfigure()
    this.configWrapper = configWrapper
    this.config = configWrapper.runtimeConfig
    this.authSession.configure(nextConfig.raw.auth)
    this.bootstrap.configure(configWrapper.bootstrap, this.config.adt.cacheDir)
    this.serviceHeaders = configWrapper.serviceHeaderSources(async value => this.authSession.value(value), () => this.republishConfig())
    this.environment.configure(nextConfig.raw)
    await this.certificates.configure(this.config, this.configWrapper.automations)
    this.forgeItems.configure(this.config, this.configWrapper.automations, this.configWrapper.integrationTokens)
    this.forgeLocal.configure(this.config.adt.cacheDir)
    this.fileSpaces.configure(nextConfig.raw, nextConfig.files, this.config.projects, () => Promise.resolve(this.refreshEnvironment()))
    this._readConfigFiles = readFiles
    await this.mcp.configure()
    this.watchScriptFolders()
    this.watchWorktrees(configWrapper.worktreeRepositories, configWrapper.worktreeCheckouts)

    if (nextConfig.loadedPaths.length) {
      logger.info('Server', 'Config', `Loaded: ${nextConfig.loadedPaths.join(', ')}`)
    } else {
      logger.warn('Server', 'Config', 'No config file found')
    }
  }

  /**
   * Creates the HTTP server of the interfaces.
   */
  private createHttp (): void {
    this.http = DevtoolHttp.create(this)
  }

  private async createLB (): Promise<void> {
    this.lb = await LoadBalancerThread.create(this)
  }

  /**
   * Starts listening on the server port, and on the load balancer port when it runs in this process, then reads the
   * repositories of the Git page ahead of its first opening.
   */
  private async listen (): Promise<void> {
    await this.http.listen()
    await this.lb?.listen()
    this.gitPage.preload().catch((error: unknown) => {
      logger.warn('Git', 'repositories', error instanceof Error ? error.message : String(error))
    })
  }
}

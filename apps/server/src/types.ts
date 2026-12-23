import type { ConfigSources, RawConfig } from '@appsys-sas/devtool-config'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpUiMessage } from '@appsys-sas/devtool-mcp'
import type { CommandInputValue, DependencySource, EnvironmentAction, FileEntryPayload, ForgeAction, ForgeChangesTarget, ForgePipelineAction, ForgePipelineTarget, ForgeTarget, GitActionRequest, GitAvatarAuthor, GitDiffTarget, GitFileHistoryCursor, GitHistoryStart, GitLineChange, GitLinesAction, GitOpenTarget, GitOrdering, GitRequestDownloadRequest, GitTreeFilter, PortConflictAction, RuntimeConfig, SidebarOrderChange, WorktreeFilesApproval, WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
import type { WebSocket } from 'ws'
import type { ServiceHeadersReader } from './service-headers.js'
import type { EnvironmentTarget } from './environment.js'
import type { DevtoolIdentity } from './instance-registry.js'

export interface ServerBootstrapOptions {
  serverPort?: number
  loadBalancerPort?: number
  /** Port of the DNS, replacing `dns.port` of the configuration. */
  dnsPort?: number
  ssl?: string | null
  uiPath?: string | null
  configPaths?: string[]
  loadBalancer?: boolean
}

export interface LoadBalancerContext {
  config: RuntimeConfig
  /** Reads the headers and cookies the services add to the requests they forward, by service key. */
  serviceHeaders: Record<string, ServiceHeadersReader>
}

/** Where the settings of a configuration come from. */
export interface ConfigOrigin {
  /** The files declaring each setting, in the order they are merged. */
  sources: ConfigSources
  /** The personal override, loaded last, null when none is loaded. */
  localPath: string | null
  /** The first configuration file loaded besides the override, null when there is none. */
  sharedPath: string | null
}

/** The files the configuration of the devtool is read from. */
export interface DevtoolConfigFiles {
  /** The configuration files given, existing or not. */
  paths: string[]
  /** The files each configuration file loaded reads through its includes, by absolute path. */
  included: Record<string, string[]>
}

/** Loads the configuration: its merged settings, the files loaded, the files it is read from, and where its settings come from. */
export type ConfigProvider = () => Promise<{ raw: RawConfig, loadedPaths: string[], files: DevtoolConfigFiles, origin: ConfigOrigin }>

export interface CommandStreamCreatePayload {
  projectSlug?: string | null
  directorySlug?: string | null
  primary?: boolean
  args: string[]
  env?: Record<string, string> | null
  shell?: string | null
  killSignal?: string | null
  name?: string | null
  notifications?: boolean
  options?: {
    cwd?: string
    redirect?: boolean
    tag?: string
    /** A command of the directory in the configuration, whose arguments and automation are used. */
    command?: string
    /** The values typed for the inputs of the command, in order. */
    inputs?: CommandInputValue[]
    /** Runs the command of the configuration bringing back the folder of a missing project, or of its missing directory. */
    restore?: boolean
    /** Runs the command of the configuration bringing back a missing repository of `adt.git.repositories`, named by its folder. */
    restoreRepository?: string
    /** The agent starting the command, absent for a person. */
    origin?: string
    /** The values of the variables `%{ADT:<NAME>}` of its arguments, replaced once their value blocks are read. */
    values?: Record<string, string>
  }
}

/** Asks to start an agent of the configuration with a prompt, in a terminal of a project or of one of its directories. */
export interface AgentStartPayload {
  /** The slug of the agent. */
  agent: string
  /** The project the agent works in, null for a repository of the Git page. */
  projectSlug: string | null
  /** The directory the agent works in, null for the project itself. */
  directorySlug: string | null
  /** The repository of the Git page the agent works in, by identifier, when no project is given. */
  repository?: string | null
  /** The checkout of that repository the agent works in, by folder, its main working tree when none is given. */
  checkout?: string | null
  prompt: string
  /** The name of the terminal. */
  name: string
}

export interface CommandStreamUpdatePayload {
  streamSlug: string
  action: 'start' | 'stop' | 'restart' | 'close'
  options?: {
    args?: string[]
  }
}

export interface CommandStreamInputPayload {
  streamSlug: string
  data: string
}

/** A terminal whose output is cleared, for every interface and agent. */
export interface CommandStreamClearPayload {
  streamSlug: string
}

export interface CommandStreamResizePayload {
  streamSlug: string
  cols: number
  rows: number
}

/** A terminal an interface starts or stops showing. */
export interface CommandStreamSubscribePayload {
  streamSlug: string
}

/** Output of a terminal an interface has shown. */
export interface CommandStreamAckPayload {
  streamSlug: string
  /** The subscription the output was sent for. */
  subscription: number
  /** The characters shown. */
  characters: number
}

/** Asks to free the port a command could not use, or to forget the conflict. */
export interface CommandStreamPortConflictPayload {
  streamSlug: string
  action: PortConflictAction
}

export type ConnectionMessage
  = | {
    type: 'reconfigure'
    data: Record<string, never>
  }
  | {
    type: 'authLogin'
    data: Record<string, never>
  }
  | {
    type: 'authLogout'
    data: Record<string, never>
  }
  | {
    type: 'secretAnswer'
    data: { id: string, value: string | null }
  }
  | {
    type: 'bootstrapRun'
    /** `inputs`: the values typed for the inputs of its command, in order. */
    data: { slug: string, inputs?: CommandInputValue[] }
  }
  | {
    type: 'bootstrapLater'
    data: { slugs: string[] }
  }
  | {
    type: 'bootstrapPropose'
    data: Record<string, never>
  }
  | {
    type: 'bootstrapCheck'
    data: Record<string, never>
  }
  | {
    type: 'certificateRenew'
    data: { name: string, tag: string | null }
  }
  | {
    type: 'forgeItemsRefresh'
    data: { key: string }
  }
  | {
    type: 'forgeListRead'
    /** `id`: numbers the read, given back with the page; `after`: where the page starts, absent for the first page. */
    data: { key: string, id: number, query: unknown, after?: string | null }
  }
  | {
    type: 'forgeItemRead'
    data: { key: string, number: number }
  }
  | {
    type: 'forgeMarkdownRead'
    data: { key: string, id: number, text: string }
  }
  | {
    type: 'forgeUserRead'
    data: { key: string, username: string }
  }
  | {
    type: 'forgeTargetRead'
    data: { key: string, target: ForgeTarget }
  }
  | {
    type: 'forgeNoteVersionsRead'
    data: { key: string, noteId: string }
  }
  | {
    type: 'forgeCommitRequestsRead'
    data: { key: string, id: number, sha: string }
  }
  | {
    type: 'forgeIssueFormRead'
    data: { key: string, id: number }
  }
  | {
    type: 'forgeIssueCreate'
    data: { key: string, id: number, input: unknown }
  }
  | {
    /** `source`: the source branch, null before one is chosen. `target`: the target branch, null for the default one. */
    type: 'forgePullRequestFormRead'
    data: { key: string, id: number, source: unknown, target: unknown }
  }
  | {
    /** `number`: the pull request opened before whose fields are set again, null to open one. */
    type: 'forgePullRequestCreate'
    data: { key: string, id: number, input: unknown, number: unknown }
  }
  | {
    /** `number`: the issue the branch is for. */
    type: 'forgeIssueBranchCreate'
    data: { key: string, id: number, number: unknown }
  }
  | {
    type: 'forgeArtifactsRead'
    data: { key: string, id: number, target: ForgePipelineTarget, pipelineId: string }
  }
  | {
    type: 'forgeArtifactAddressRead'
    data: { key: string, id: number, pipelineId: string, artifactId: string }
  }
  | {
    type: 'forgeUpload'
    /** `data`: the content of the file, in base64. */
    data: { key: string, id: number, name: string, mime: string, data: string }
  }
  | {
    type: 'forgePipelinesRead'
    /** `count`: how many of the last pipelines are read, by default as many as read last. */
    data: { key: string, target: ForgePipelineTarget, count?: number }
  }
  | {
    type: 'forgeWorkflowsRead'
    /** `id`: numbers the read, given back with the workflows. */
    data: { key: string, id: number, branch: string }
  }
  | {
    type: 'forgePipelineAction'
    /** `target`: whose pipelines are read again once done. `id`: numbers the action, given back with its end. */
    data: { key: string, target: ForgePipelineTarget, id: number, action: ForgePipelineAction }
  }
  | {
    type: 'forgeJobLogRead'
    data: { key: string, target: ForgePipelineTarget, job: string }
  }
  | {
    type: 'forgeReportsRead'
    data: { key: string, number: number, pipelineId: unknown }
  }
  | {
    type: 'forgeFindingsRead'
    data: { key: string, id: number, number: number, pipelineId: string, after: unknown }
  }
  | {
    type: 'forgeTestCasesRead'
    data: { key: string, id: number, number: number, pipelineId: string, jobs: unknown, after: unknown }
  }
  | {
    type: 'forgeAction'
    /** `id`: numbers the action, given back with its end. */
    data: { key: string, number: number, id: number, action: ForgeAction }
  }
  | {
    type: 'forgeOptionsRead'
    /**
     * `id`: numbers the read, given back with the suggestions. `after`: where the page starts, as the page before it
     * gave it. `kinds`: for references, the kinds of items suggested.
     */
    data: { key: string, id: number, field: unknown, search: unknown, after?: unknown, kinds?: unknown }
  }
  | {
    type: 'forgeTimelineRead'
    /** `before`: where the events read start, as a previous part gave it, absent for the last events. */
    data: { key: string, number: number, before?: string | null }
  }
  | {
    type: 'agentStart'
    data: AgentStartPayload
  }
  | {
    /** `target`: which of its changes, null or absent for the whole pull request. */
    type: 'forgeChangesRead'
    data: { key: string, number: number, target?: ForgeChangesTarget | null }
  }
  | {
    type: 'forgeDiffRead'
    data: { key: string, number: number, target?: ForgeChangesTarget | null, path: string }
  }
  | {
    type: 'forgeLocalRead'
    data: { key: string, number: number }
  }
  | {
    /** `text`: null or blank to forget the text. */
    type: 'forgeDraftWrite'
    data: { key: string, number: number, slot: string, text: string | null }
  }
  | {
    /** `fingerprint`: null to forget the mark. */
    type: 'forgeViewedWrite'
    data: { key: string, number: number, path: string, fingerprint: string | null }
  }
  | {
    type: 'gitRead'
    /** Whether the repositories as read last are enough at once, read again behind. */
    data: { kept?: boolean }
  }
  | {
    type: 'gitBranchesRead' | 'gitBranchListRead' | 'gitStashListRead'
    data: { repository: string }
  }
  | {
    type: 'gitStashFilesRead'
    data: { repository: string, stash: string }
  }
  | {
    /** `checkout`: the checkout whose file on disk is blamed, null with `commit`, the commit the file is read in. */
    type: 'gitBlameRead'
    data: { repository: string, checkout: string | null, path: string, commit?: string | null }
  }
  | {
    /** `request`: echoed by the page; `after`: where the page starts, as the page before told it, null for the first. */
    type: 'gitFileHistoryRead'
    data: { repository: string, request: number, start: GitHistoryStart, path: string, after: GitFileHistoryCursor | null }
  }
  | {
    /** Opens a file of a checkout in the file manager or VS Code. */
    type: 'gitOpen'
    data: { repository: string, checkout: string, path: string, target: GitOpenTarget }
  }
  | {
    type: 'gitConflictRead'
    data: { repository: string, checkout: string, path: string }
  }
  | {
    type: 'gitConflictPromptRead'
    data: { repository: string, checkout: string }
  }
  | {
    type: 'gitBranchLostRead'
    data: { repository: string, branches: string[] }
  }
  | {
    type: 'gitDiffRead'
    data: { target: GitDiffTarget }
  }
  | {
    /** `base`: the commit the range starts after, null for the first parent of `tip`. */
    type: 'gitCommitFilesRead'
    data: { repository: string, base: string | null, tip: string }
  }
  | {
    type: 'gitSyncRead'
    data: { repository: string, checkout: string, direction: 'push' | 'pull' }
  }
  | {
    /** `after`: the last commit read before the page, null for the first page; `request`: echoed by the page. */
    type: 'gitTreeRead'
    data: { repository: string, request: number, skip: number, after: string | null, filter: GitTreeFilter }
  }
  | {
    type: 'gitTreeOrderRead'
    data: { repository: string, request: number, filter: GitTreeFilter }
  }
  | {
    type: 'gitAuthorsRead'
    data: { repository: string }
  }
  | {
    type: 'gitAvatarsRead'
    data: { repository: string, authors: GitAvatarAuthor[] }
  }
  | {
    type: 'gitRequestDownloadRead'
    data: GitRequestDownloadRequest
  }
  | {
    type: 'gitReflogRead'
    data: { repository: string, checkout: string }
  }
  | {
    /** `staged`: whether the changes go in the index, else out of it. */
    type: 'gitStage'
    data: { repository: string, checkout: string, paths: string[], staged: boolean }
  }
  | {
    /** `paths`: the changes someone confirmed throwing away, as shown. */
    type: 'gitDiscard'
    data: { repository: string, checkout: string, paths: string[] }
  }
  | {
    /** `seen`: the fingerprint of the diff the lines were chosen in. */
    type: 'gitStageLines'
    data: { repository: string, checkout: string, path: string, action: GitLinesAction, changes: GitLineChange[], seen: string, edited?: string | null }
  }
  | {
    /** `written`: the fingerprint of the text of the file the edit started from, as its diff gave it. */
    type: 'gitSaveFile'
    data: { repository: string, checkout: string, path: string, content: string, written: string }
  }
  | {
    type: 'gitRun'
    data: GitActionRequest
  }
  | {
    /** `place`: the folder of a checkout, or `branches` or `stash` for those tabs. */
    type: 'gitActionStop' | 'gitActionDismiss'
    data: { repository: string, place: string }
  }
  | {
    type: 'sidebarSetOrder'
    data: { changes: SidebarOrderChange[] }
  }
  | {
    /** How the repositories of the Git page are ordered and grouped, written to the personal override or where declared. */
    type: 'gitOrderSet'
    data: { ordering: GitOrdering, file: 'local' | 'declared' }
  }
  | {
    /** `approved`: copies the files approved between the folders approved, else only lists the files missing. */
    type: 'worktreeFiles'
    data: { section: string, approved?: WorktreeFilesApproval | null }
  }
  | {
    /** `removal`: the folder, fingerprint and commands of the worktree when shown, the worktree being removed when given, else only read. */
    type: 'worktreeRemove'
    data: { section: string, removal?: Pick<WorktreeRemovalPayload, 'path' | 'fingerprint' | 'running'> }
  }
  | {
    /** `worktree`: the worktree serving shared hosts of the service, null to give them back; `hosts`: those hosts, null for every one. */
    type: 'worktreeServe'
    data: { section: string, directory: string, service: string, hosts: string[] | null, worktree: string | null }
  }
  | {
    /** `sources`: where dependencies of the directory are to come from, all changed or none. */
    type: 'worktreeDepend'
    data: { section: string, directory: string, sources: DependencySource[] }
  }
  | {
    type: 'envRefresh'
    data: Record<string, never>
  }
  | {
    type: 'envPullConfig'
    data: Record<string, never>
  }
  | {
    type: 'envTables'
    data: { path: string }
  }
  | {
    type: 'envKeys'
    data: { path: string }
  }
  | {
    type: 'envRun'
    data: { action: EnvironmentAction, targets: EnvironmentTarget[], revision: number }
  }
  | {
    type: 'envCancel'
    data: { run: string, index: number | null }
  }
  | {
    type: 'envDismissRun'
    data: { run: string }
  }
  | {
    type: 'filesList'
    data: { space: string }
  }
  | {
    type: 'fileRead'
    data: { space: string, path: string }
  }
  | {
    type: 'fileWrite'
    data: { space: string, path: string, content: string, baseUpdatedAt: string | null }
  }
  | {
    type: 'fileCreate'
    data: { space: string, path: string, kind: FileEntryPayload['kind'] }
  }
  | {
    type: 'fileRemove'
    data: { space: string, path: string }
  }
  | {
    type: 'fileRename'
    data: { space: string, from: string, to: string }
  }
  | {
    type: 'newCommandStream'
    data: CommandStreamCreatePayload
  }
  | {
    type: 'updateCommandStream'
    data: CommandStreamUpdatePayload
  }
  | {
    type: 'newCommandDetached'
    data: CommandStreamCreatePayload
  }
  | {
    type: 'streamInput'
    data: CommandStreamInputPayload
  }
  | {
    type: 'streamResize'
    data: CommandStreamResizePayload
  }
  | {
    type: 'streamClear'
    data: CommandStreamClearPayload
  }
  | {
    type: 'streamSubscribe' | 'streamUnsubscribe'
    data: CommandStreamSubscribePayload
  }
  | {
    type: 'streamAck'
    data: CommandStreamAckPayload
  }
  | {
    type: 'portConflict'
    data: CommandStreamPortConflictPayload
  }
  | McpUiMessage

export interface ServerContextLike {
  config: RuntimeConfig
  /** The configuration the load balancer serves: the last one it took, which a later one failing to apply leaves in place. */
  servedConfig(): RuntimeConfig
  identity(): DevtoolIdentity | null
  onNewConnection(ws: WebSocket): Promise<void>
  onConnectionMessage(type: string, data: unknown, ws: WebSocket): Promise<void>
  onConnectionClose(ws: WebSocket): void
  onMcpRequest(req: IncomingMessage, res: ServerResponse): Promise<void>
  /** Answers a request for a version of a medium of a diff. */
  onGitMediaRequest(req: IncomingMessage, res: ServerResponse): Promise<void>
}

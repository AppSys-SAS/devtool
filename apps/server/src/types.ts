import type { ConfigSources, RawConfig } from '@appsys-sas/devtool-config'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpUiMessage } from '@appsys-sas/devtool-mcp'
import type { CommandInputValue, EnvironmentAction, FileEntryPayload, PortConflictAction, RuntimeConfig, SidebarOrderChange, WorktreeFilesApproval, WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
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
  projectSlug: string
  /** The directory the agent works in, null for the project itself. */
  directorySlug: string | null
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
    type: 'certificateRenew'
    data: { name: string, tag: string | null }
  }
  | {
    type: 'forgeItemsRefresh'
    data: { key: string }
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
    type: 'sidebarSetOrder'
    data: { changes: SidebarOrderChange[] }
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
    /** `dependency`: the key of a dependency of the directory; `worktree`: the worktree whose copy gives it, null for the sections themselves. */
    type: 'worktreeDepend'
    data: { section: string, directory: string, dependency: string, worktree: string | null }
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
}

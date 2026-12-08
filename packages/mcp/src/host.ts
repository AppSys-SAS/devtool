import type { EventEmitter } from 'node:events'
import type {
  CertificatePayload,
  CommandInputValue,
  DirectoryDependency,
  ForgeItemsPayload,
  EnvironmentKeysPayload,
  EnvironmentPayload,
  EnvironmentTablesPayload,
  FileEntryPayload,
  FilePayload,
  FileTreePayload,
  WorktreeFilesApproval,
  WorktreeFilesPayload,
  WorktreeServing,
  McpAction,
  McpAnswer,
  McpLevel,
  McpMessagePayload,
  PortConflict,
  PortConflictAction,
  PortOwner,
  RuntimeConfig,
  StreamOutdated,
  StreamOutputLine
} from '@appsys-sas/devtool-shared'

/** What a terminal tells its listeners: each piece of output, each change of state, and its closing. */
export interface McpTerminalEvents {
  output: [StreamOutputLine]
  update: []
  close: []
}

/** A terminal of the devtool, as the tools of agents see and drive it. */
export interface McpTerminal {
  readonly slug: string
  readonly name: string
  /** The agent that started it, null when a person did. */
  readonly origin: string | null
  /** The command of the configuration it runs, null for any other command. */
  readonly command: string | null
  readonly projectSlug: string | null
  readonly directorySlug: string | null
  /** Whether it is the main terminal of its project. */
  readonly primary: boolean
  readonly running: boolean
  readonly exitCode: number | null
  readonly cwd: string
  readonly args: string[]
  readonly runningArgs: string[] | null
  /** How the configuration changed its command since it was started, null when it did not. */
  readonly outdated: StreamOutdated | null
  readonly portConflict: PortConflict | null
  /** The output kept, the oldest pieces dropped beyond a limit. */
  readonly output: StreamOutputLine[]
  /** How many pieces of output were dropped from the start of `output`. */
  readonly outputStart: number
  readonly size: { cols: number, rows: number }
  readonly events: EventEmitter<McpTerminalEvents>
  screen(): Promise<string>
  writeInput(data: string): void
  update(update: { action: 'start' | 'stop' | 'restart' | 'close' }): Promise<void>
  resize(cols: number, rows: number): void
  resolvePortConflict(action: PortConflictAction): Promise<void>
}

/** A command the tools of agents start in a terminal. */
export interface McpCommandStart {
  projectSlug: string | null
  directorySlug: string | null
  primary?: boolean
  args: string[]
  env?: Record<string, string>
  shell?: string | null
  killSignal?: string | null
  name: string
  notifications: boolean
  options: {
    command?: string
    inputs?: CommandInputValue[]
    origin?: string
    cwd?: string
    restore?: boolean
  }
}

/** A space of files of the devtool. */
export interface McpFileSpace {
  readonly root: string
  /** Whether files and folders can be created, renamed and removed. */
  readonly editable: boolean
  tree(): Promise<FileTreePayload>
  read(filePath: string): Promise<FilePayload>
  write(filePath: string, content: string, baseUpdatedAt: string | null): Promise<FilePayload>
  /**
   * Creates an empty file or a folder.
   * @param filePath The path of the file or folder in the space.
   * @param kind Whether a file or a folder is created.
   * @returns What the space tells of the creation, which agents do not use.
   */
  create(filePath: string, kind: FileEntryPayload['kind']): Promise<unknown>
  remove(filePath: string): Promise<void>
  rename(from: string, to: string): Promise<void>
}

/** A change of the files of a space an agent asks for. */
export type McpFileChange
  = { action: 'write', path: string, content: string, baseUpdatedAt: string | null }
    | { action: 'create', path: string, kind: FileEntryPayload['kind'] }
    | { action: 'rename', path: string, to: string }
    | { action: 'remove', path: string }

/** The spaces of files of the devtool. */
export interface McpFileSpaces {
  /** The identifier of the space of the configuration files of the environment. */
  readonly configsSpace: string
  /**
   * Finds a space as agents see it, the files the configuration of the devtool includes left out.
   * @param id The identifier of the space.
   * @returns The space, null when there is none.
   */
  getForAgents(id: string): McpFileSpace | null
  /**
   * Tells whether a file of a space is one the configuration of the devtool is read from now, whatever the space.
   * @param spaceId The identifier of the space.
   * @param filePath The path of the file in the space.
   * @returns True for a file the configuration of the devtool reads.
   */
  holdsDevtoolConfig(spaceId: string, filePath: string): Promise<boolean>
}

/** The environment of the devtool synchronized with its backends. */
export interface McpEnvironment {
  state(): EnvironmentPayload
  keys(path: string): Promise<EnvironmentKeysPayload>
  tables(path: string): Promise<EnvironmentTablesPayload>
  run(direction: 'pull' | 'push', targets: { path: string, tables: string[] | null }[], skipped: { path: string, detail: string }[], revision: number): Promise<void>
  pullSharedConfig(): Promise<boolean>
}

/** The certificates of the load balancer. */
export interface McpCertificates {
  state(): CertificatePayload[]
  renew(name: string, tag: string | null): Promise<void>
}

/** The pull requests and issues read for the integrations of the sections and projects, open and in the states their filters and actions name. */
export interface McpForgeItems {
  state(): ForgeItemsPayload[]
}

/** What the tools of agents use from the devtool server. */
export interface McpHost {
  readonly config: RuntimeConfig
  readonly streams: readonly McpTerminal[]
  readonly fileSpaces: McpFileSpaces
  readonly environment: McpEnvironment
  readonly certificates: McpCertificates
  readonly forgeItems: McpForgeItems
  newCommandStream(data: McpCommandStart, hooks?: { onExit?: (exitCode: number) => void }): Promise<McpTerminal>
  newCommandDetached(data: McpCommandStart): Promise<void>
  /**
   * Makes a change of files of an agent, undone and refused when it changes the files the configuration of the
   * devtool is read from.
   * @param spaceId The identifier of the space.
   * @param change The change.
   * @param allowed The space as it stood when the change was allowed, the change failing once a reload replaced it.
   * @returns The file written for a write, or the refusal: undone for changing the configuration (`config`), or not
   * made while the configuration cannot be read (`unreadable`).
   */
  changeAsAgent(spaceId: string, change: McpFileChange, allowed: McpFileSpace): Promise<{ refused: false, file: FilePayload | null } | { refused: true, reason: 'config' | 'unreadable' }>
  afterFileWrite(spaceId: string, filePath: string): Promise<void>
  reconfigure(): Promise<void>
  notifyUser(message: McpMessagePayload): Promise<void>
  portOwners(port: number): Promise<PortOwner[]>
  /**
   * Lists the local files a worktree is missing, from the working tree of the sections themselves, or copies those
   * approved, between the folders they were approved between.
   * @param section The copy of a section in the worktree.
   * @param approved The files to copy and their folders, as listed when the copy was approved; null to list them only.
   * The copy is refused once the copy of the section names other folders, the files it now lists given with the refusal,
   * and copies no file outside the approved ones.
   * @param asAgent Whether an agent copies them: a copy changing the files the configuration is read from is undone and refused.
   * @returns The files, or why they could not be listed or copied.
   */
  worktreeFiles(section: string, approved: WorktreeFilesApproval | null, asAgent?: boolean): Promise<WorktreeFilesPayload>
  /**
   * Makes the copy of a service in a worktree serve hosts it shares with the service of the section itself, or gives
   * them back to the section; when it cannot be applied, the choice the load balancer served is put back.
   * @param section The section itself.
   * @param directory The directory of the service.
   * @param service The slug of the service.
   * @param hosts The hosts, null for every host the copy shares when serving, every host a worktree serves when
   * giving back.
   * @param worktree The name of the worktree, null to give the hosts back.
   * @param folder When given, the folder the worktree was allowed with, the change being refused once its name names
   * another folder.
   * @returns Who serves each host changed in the configuration applied, and whether the load balancer of the devtool
   * applied it.
   */
  serveFromWorktree(section: string, directory: string, service: string, hosts: string[] | null, worktree: string | null, folder?: string): Promise<WorktreeServing>

  /**
   * Chooses the copy of the project a dependency of a directory comes from, choosing the default forgetting the choice.
   * @param section The section holding the directory, the copy of a section in a worktree included.
   * @param directory The directory.
   * @param dependency The key of the dependency, as the directory lists it.
   * @param worktree The name of the worktree whose copy gives it, null for the sections themselves.
   * @param folder When given, the folder the worktree was allowed with, the change being refused once its name names
   * another folder.
   * @returns The dependency as the configuration read again lists it, null when it no longer does.
   */
  dependOn(section: string, directory: string, dependency: string, worktree: string | null, folder?: string): Promise<DirectoryDependency | null>

  /**
   * Gives what a command of the configuration is as the configuration read last declares it, its automation
   * included, in a form telling it apart from any other version of it without showing its values.
   * @param section The section holding the command.
   * @param directory The directory holding it.
   * @param command The slug of the command.
   * @returns Its fingerprint, null when the configuration declares no such command.
   */
  commandFingerprint(section: string, directory: string, command: string): string | null
}

/** A level of an MCP setting changed from an interface, written to the personal override or the file declaring it. */
export interface McpLevelChange {
  path: string[]
  /** The action changed, null for a setting being a level itself. */
  action: McpAction | null
  /** The new level, null to remove it so that it is inherited. */
  level: McpLevel | null
  file: 'local' | 'declared'
}

/** What an interface asks about the agents: answers, grants, accepted agents, sessions, history, levels. */
export type McpUiMessage
  = | { type: 'mcpAnswer', data: { id: string, answer: McpAnswer, inputs?: CommandInputValue[] | null } }
    | { type: 'mcpRevoke', data: { key: string | null, scope: 'session' | 'always', session?: string | null } }
    | { type: 'mcpGrant', data: { historyId: string, scope: 'session' | 'always' } }
    | { type: 'mcpClient', data: { name: string, decision: 'always' | 'forget' } }
    | { type: 'mcpDisconnect', data: { session: string } }
    | { type: 'mcpClearHistory', data: Record<string, never> }
    | { type: 'mcpSetLevels', data: { changes: McpLevelChange[] } }

/** What the MCP server needs from the devtool server, beyond what its tools use. */
export interface McpServerHost extends McpHost {
  readonly version: string
  /** The folder of the agent skills shipped with the devtool. */
  readonly skillsFolder: string
  /**
   * Sends a payload to one interface, or to every interface.
   * @param type The type of the payload.
   * @param data The payload.
   * @param connection The interface, every interface when absent.
   */
  publish(type: string, data: unknown, connection?: unknown): Promise<void>
  /** Counts the open interfaces. */
  interfaces(): number
  /** Writes the levels of MCP settings changed from an interface, in order. */
  setMcpLevels(changes: McpLevelChange[]): Promise<void>
}

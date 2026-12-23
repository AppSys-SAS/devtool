import type { ForgeChangesPayload, ForgeCommit, ForgeDiffPayload, ForgeFileChange, GitAuthorsPayload, GitAvatarsPayload, GitBlamePayload, GitBranchesPayload, GitBranchListPayload, GitBranchLostPayload, GitCommitFilesPayload, GitConflictPayload, GitFileHistoryPayload, GitConflictPromptPayload, GitReflogPayload, GitStashFilesPayload, GitStashListPayload, GitDiffPayload, GitRepositoriesPayload, GitResultPayload, GitSyncPayload, GitTreeOrderPayload, GitTreePayload } from './git.js'
import type { HomeBlock } from './home.js'
import type { AppearanceSettings, EditorSettings, PaletteColors } from './palettes.js'

/** Who reaches a host through the load balancer: clients of this machine only, or any client. */
export type HostAccess = 'local' | 'network'

export interface AdtDefinition {
  /** Highest HTTP version negotiated by the TLS listener. */
  httpVersion?: 1 | 2
  /** The identifier of the devtool, such as the name of its MCP server. */
  name: string
  /** The name shown to people, such as the name of its app and of its interface. */
  displayName: string
  /** The image of its icon, null for the default one. */
  icon: string | null
  host: string | null
  /** The interface, from the startup options only: a folder of static files or the URL of a server. */
  uiPath?: string
  /** Folder of the files the devtool rebuilds or keeps between runs, given to the commands as `APPSYS_DEVTOOL_CACHE_DIR`. */
  cacheDir: string
  shell: string | null
  ports: {
    server: number
    loadBalancer: number
    /** The port browsers reach the load balancer on, such as the port of a proxy forwarding to it; null for the port of the load balancer. */
    public: number | null
  }
  notifications: boolean
  /** Whether the devtool lists itself among the devtools running on the machine, for desktop applications. */
  exposeToDesktop: boolean
  /** Who reaches the interface of the devtool. */
  access: HostAccess
  sidebar: SidebarSettings
  /** The blocks of the home page, in the order shown. */
  home: HomeBlock[]
  /** What agents may do through the MCP server of the devtool. */
  mcp: McpSettings
  /** The AI agents the interface starts, in the order of the configuration. */
  agents: AgentDefinition[]
  terminals: TerminalSettings
  editor: EditorSettings
  /** The palettes of colors offered to the interfaces. */
  appearance: AppearanceSettings
  worktrees: WorktreeSettings
  git: GitSettings
}

/** The repositories the Git page shows besides those of the projects, and those it hides. */
export interface GitSettings {
  /** Repositories shown even when no project is in them, or whose integrations replace those of their projects. */
  repositories: GitRepositorySetting[]
  /** Folders of repositories never shown, as the configuration resolves them. */
  ignore: string[]
  /** Whether the list of the page shows a repository its projects do not say it of, null for those git is on for. */
  list: boolean | null
  /** The prompt an agent resolving conflicts is started with, its variables not replaced yet. */
  conflictPrompt: string
  /** How the repositories are ordered in the list of the page, within each group. */
  sort: SortMode
  /** The identifiers of the repositories in the order chosen by hand. */
  order: string[]
  /** The groups the list shows its repositories in, in their order, the repositories of none shown first. */
  groups: GitRepositoryGroup[]
}

/** A group of repositories of the Git page, as `adt.git.groups` declares it. */
export interface GitRepositoryGroup {
  name: string
  /** The identifiers of its repositories. */
  repositories: string[]
}

/** How the repositories of the Git page are ordered and grouped, as the interfaces see and change it. */
export interface GitOrdering {
  sort: SortMode
  order: string[]
  groups: GitRepositoryGroup[]
}

/** A repository the Git page shows, as `adt.git.repositories` declares it. */
export interface GitRepositorySetting {
  /** A folder of the repository, as the configuration resolves it. */
  path: string
  /** Its integrations listing pull requests or issues, each replacing the one of its kind its projects declare. */
  integrations: IntegrationDefinition[]
  /** The command bringing back its folder when it is missing, null when it declares none. */
  restore: ProjectRestore | null
}

/** How the projects of the git worktrees run. */
export interface WorktreeSettings {
  /** The ports given to the worktrees, both ends included. */
  ports: { from: number, to: number }
}

/** How much of the output of the terminals is kept, and their colors. */
export interface TerminalSettings {
  /** The bytes of output the server keeps for each terminal, shown again on opening it and read by agents. */
  history: number
  /** The lines a terminal of the interface keeps above its screen. */
  scrollback: number
  /** Where the colors of the terminals of the interface come from. */
  colors: PaletteColors
}

/** How an agent may do something: freely, after asking, on the keys of a file only, or never. */
export type McpLevel = 'allow' | 'ask' | 'keys' | 'deny'

/** What an agent does: see, start, type, stop or restart, change files. */
export type McpAction = 'read' | 'run' | 'input' | 'control' | 'write'

/** The level of one action and the setting of the configuration it comes from. */
export interface McpRule {
  level: McpLevel
  /** The setting declaring it, such as `projects.web.commands.dev`. */
  from: string
}

/** The level of every action on something of the configuration. */
export type McpRules = Record<McpAction, McpRule>

/** The categories of `adt.mcp` refining `adt.mcp.default` for one kind of thing. */
export type McpCategory = 'commands' | 'scripts' | 'files' | 'terminals' | 'certificates' | 'devtool' | 'integrations'

/** The global MCP settings an interface may change. */
export type McpSettingName = 'default' | McpCategory | 'ownTerminals' | 'shell' | 'clients' | 'environment'

/** Where the `mcp` setting of something is written. */
export interface McpTarget {
  /** The keys leading to the setting in the configuration files, list indexes included. */
  path: string[]
  /** The file declaring it, besides the personal override, null when only the override does. */
  declaredIn: string | null
}

/** A level and the names or command lines matching patterns that override it. */
export interface McpPatterns {
  level: McpLevel
  /** Patterns allowed without asking, `*` standing for anything. */
  allow: string[]
  /** Patterns always refused, prevailing over `allow`. */
  deny: string[]
}

/** The MCP server of the devtool and what agents may do through it. */
export interface McpSettings {
  enabled: boolean
  /** Whether the interfaces notify the requests waiting for an answer. */
  notifications: boolean
  /** Whether the agent skills of the devtool are served to the agents. */
  skills: boolean
  /** Seconds before a request without answer is refused. */
  timeout: number
  /** The rules of everything, refined by the categories below. */
  default: McpRules
  /** The rules of the commands of the configuration, refined by their sections and projects. */
  commands: McpRules
  /** The rules of the scripts, refined by their sections, projects and folders. */
  scripts: McpRules
  /** The rules of the folders of files of the projects, refined by their sections and projects. */
  files: McpRules
  /** The rules of the terminals a person opened without a command of the configuration. */
  terminals: McpRules
  /** The rules of the certificates of the load balancer, refined by each certificate. */
  certificates: McpRules
  /** The rules of the tools about the devtool itself: the holders of a port (read), reloading the configuration (control). */
  devtool: McpRules
  /** The rules of the pull requests and issues of the integrations, refined by their sections, projects and integrations. */
  integrations: McpRules
  /** The agents accepted or refused by their name, before any rule. */
  clients: McpPatterns
  /** The level of typing into and stopping the terminals an agent started itself. */
  ownTerminals: McpLevel
  /** The command lines an agent may run outside the commands of the configuration. */
  shell: McpPatterns
  /** The rules of the files and copies of the environment, refined by each item. */
  environment: McpRules
  /** The items of the environment, files, databases, buckets and Redis databases, with their rules. */
  environmentItems: McpEnvironmentItem[]
}

/** An item of the environment, with the rules of agents on it and where they are written. */
export interface McpEnvironmentItem {
  /** Its path in the environment. */
  path: string
  kind: EnvironmentItemPayload['kind']
  rules: McpRules
  target: McpTarget
}

/** The optional parts of the sidebar, each hidden unless enabled or listed. */
export interface SidebarSettings {
  /** The link to the Environment page. */
  environment: boolean
  /** The link to the Configs page. */
  configs: boolean
  /** The link to the Git page, whose repositories are read with git only while it shows. */
  git: boolean
  /** The sign-in state of the CDN. */
  login: boolean
  /** How the sections are ordered. */
  sort: SortMode
  /** The sections in the order chosen by hand, by slug. */
  order: string[]
  /** The sections in the order shown, by slug. */
  sections: string[]
  /** The integrations of the configuration shown as icons on rows under the links of the sidebar. */
  icons: DirectoryShortcut[]
  /** The integrations of the configuration shown as rows under the links of the sidebar. */
  lines: DirectoryShortcut[]
  /** Whether the sections offer the git worktrees of their repositories. */
  worktrees: boolean
}

/** How a list of the sidebar is ordered: as the configuration declares it, by name, or by hand. */
export type SortMode = 'config' | 'name' | 'manual'

/** How a list of the sidebar is ordered, changed from an interface and written to the personal override or the file declaring it. */
export interface SidebarOrderChange {
  /** The project whose rows and directories are ordered, null for the projects themselves. */
  section: string | null
  sort: SortMode
  /** The keys in the order chosen by hand, null to remove the order. */
  order: string[] | null
  file: 'local' | 'declared'
}

/** Names the local DNS answers itself. */
export interface DnsRecord {
  /** Exact host names, or `*.<domain>` for its subdomains. */
  names: string[]
  /** An IPv4 address, or `auto` for the current network address of this machine. */
  address: string
}

/** A DNS server the local DNS relays queries to. */
export interface DnsServerAddress {
  host: string
  port: number
}

/** The local DNS: its own names, every other name being resolved by its upstream server or the system. */
export interface DnsDefinition {
  port: number
  /** Who may query it. */
  access: HostAccess
  records: DnsRecord[]
  /** The server resolving the other names, null to resolve them through the system. */
  upstream: DnsServerAddress | null
}

/** Hosts whose TLS connections the load balancer forwards untouched, chosen by their server name. */
export interface PassthroughRule {
  /** Exact host names, or `*.<domain>` for its subdomains. */
  hosts: string[]
  host: string
  port: number
  access: HostAccess
}

export interface LoadBalancerCertificate {
  crt: string
  key: string
  /** Days before the expiry from which the interface warns, unless the certificate renews on its own. */
  warn: number
  /** How the certificate is renewed, null when it is not. */
  acme: CertificateAcme | null
  /** What agents may do with the certificate: see it, renew it. */
  mcp: McpRules
  mcpTarget: McpTarget
}

/** When a certificate is renewed: from its button, on its own before it expires, or both. */
export type CertificateTrigger = 'button' | 'auto' | 'both'

/** How a certificate is renewed: by the embedded lego, or by a command writing its files. */
export interface CertificateAcme {
  trigger: CertificateTrigger
  /** Days before the expiry from which an automatic renewal runs. */
  before: number
  /** Environment of the renewal, value blocks read when it starts. */
  env: Record<string, string>
  /** Options of `lego run` by name without their dashes, null when a command renews the certificate. */
  lego: Record<string, string | number | boolean | (string | number)[]> | null
  /** The command writing the certificate and its key, `%{ADT:CRT}` and `%{ADT:KEY}` standing for their paths; null with lego. */
  command: string[] | null
}

/** A certificate of the load balancer as the interface shows it. */
export interface CertificatePayload {
  /** Its name in the configuration. */
  name: string
  /** End of its validity, ISO date, null when it cannot be read. */
  expiresAt: string | null
  /** Common name of its issuer, null when it cannot be read. */
  issuer: string | null
  /** Why it cannot be read, or why its last renewal failed. */
  error: string | null
  /** When it is renewed, null when it is not. */
  trigger: CertificateTrigger | null
  /** Days before the expiry from which the interface warns: its `warn`, or its `before` when it renews on its own. */
  warnDays: number
  /** What its renewal is doing, null when none runs. */
  renewal: 'installing' | 'running' | null
  /** Whether its last renewal was skipped, its `unless` check telling none was needed. */
  skipped: boolean
  /** Paths of the environment holding the certificate and its key, offered for a push once renewed. */
  push: string[]
}

/** What a forge lists for a repository: its pull requests, or its issues. */
export type ForgeKind = 'pullRequests' | 'issues'

/** What an integration shows: a web page, or what a forge lists for a repository. */
export type IntegrationType = 'web' | ForgeKind

/** Where an item of a forge stands: open, closed, or merged for a pull request. */
export type ForgeItemState = 'open' | 'closed' | 'merged'

/** What an item of a forge must match, every criterion together. */
export interface ForgeCriteria {
  /** The states it may be in, never empty. */
  states: ForgeItemState[]
  /** The labels it must all have. */
  labels: string[]
  /** Whether the person must, or must not, have written it, null for either. */
  author: boolean | null
  /** Whether a review of the person must, or must not, be requested, null for either. */
  reviewer: boolean | null
  /** Whether it must, or must not, be assigned to the person, null for either. */
  assignee: boolean | null
  /** Whether a pull request must, or must not, be a draft, null for either. */
  draft: boolean | null
}

/** A tab of the list of the items of an integration. */
export interface ForgeFilter {
  slug: string
  /** The name of the tab. */
  name: string
  /** Whether the sidebar counts the items it keeps. */
  badge: boolean
  /** What the items it keeps match. */
  criteria: ForgeCriteria
}

/** What an agent may do with the items of an integration that match its conditions. */
export interface ForgeAgentAction {
  slug: string
  /** The name of its button. */
  name: string
  /** Iconify name of its icon. */
  icon: string
  /** The prompt given to the agent, with the variables of the item. */
  prompt: string
  /** What the items it is offered on match. */
  criteria: ForgeCriteria
}

/** An external tool reachable from the interface, shown in the devtool or opened in a new tab. */
export interface IntegrationDefinition {
  slug: string
  name: string
  type: IntegrationType
  /** Iconify name of its icon. */
  icon: string
  /** The page, or the web address of the repository. */
  url: string
  /** Whether the interface shows it in a frame, the load balancer then allowing the devtool to frame its host. */
  embed: boolean
  /** Whether its page keeps the right sidebar of its project. */
  rightSidebar: boolean
  /** The forge hosting the repository, its name in the configuration and the one shown, null for a web page. */
  provider: { name: string, label: string } | null
  /** The tabs of the list of its items, in order, none for a web page. */
  filters: ForgeFilter[]
  /** What agents may do with its items, in order, none for a web page. */
  agentActions: ForgeAgentAction[]
  /** Whether the sidebar counts the items its filters with `badge` keep. */
  badge: boolean
  /** Minutes between two reads of the items, 0 to read them on demand only. */
  refresh: number
  /** What agents may do with its items, null for a web page, which shows nothing to agents. */
  mcp: McpRules | null
  mcpTarget: McpTarget | null
}

/** An AI agent started with a prompt: a command run in a terminal, or a link opened by the interface. */
export interface AgentDefinition {
  slug: string
  name: string
  /** Iconify name of its icon. */
  icon: string
  /** Its command, `%{ADT:PROMPT}` standing for the prompt and `%{ADT:CWD}` for its folder, null for a link. */
  args: string[] | null
  /** Its link, with the same variables, null for a command. */
  url: string | null
  env: Record<string, string>
}

/** The state of the checks of the last commit of a pull request. */
export type PullRequestChecks = 'success' | 'pending' | 'failure'

/** Where the review of a pull request stands. */
export type PullRequestReview = 'approved' | 'changesRequested' | 'required'

/** A label of an item of a forge. */
export interface ForgeLabel {
  name: string
  /** Its color as `#rrggbb`, null when the forge gives none. */
  color: string | null
}

/** A person, or a team, of a forge. */
export interface ForgeUser {
  username: string
  /** The name shown, the username when the forge gives none. */
  name: string
  /** The address of the avatar, null when the forge gives none. */
  avatarUrl: string | null
  /** The page on the forge, null when unknown. */
  url: string | null
}

/** What a forge tells of a person, shown when the pointer rests on their name. */
export interface ForgeUserCard extends ForgeUser {
  bio: string | null
  /** Their job and their organization, as one line, null for none. */
  work: string | null
  location: string | null
  pronouns: string | null
  /** The status they set, null for none. */
  status: string | null
}

/** What a forge tells of a person, read when asked for. */
export interface ForgeUserPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  username: string
  /** The person, null when the forge knows no such person or could not be read. */
  user: ForgeUserCard | null
  /** Why it could not be read, null when it was. */
  error: string | null
}

/** A pull request, an issue or a commit of any repository of a forge, as a link to its page names it. */
export interface ForgeTarget {
  /** The path of its repository on the forge, such as `group/subgroup/repo`. */
  path: string
  kind: ForgeKind | 'commits'
  /** Its number, or the hash of the commit, whole or its start. */
  id: string
}

/** What a forge tells of a pull request, an issue or a commit, shown when the pointer rests on a link to it. */
export interface ForgeTargetCard {
  /** Its title, or the first line of the message of the commit. */
  title: string
  /** Where it stands, null for a commit. */
  state: ForgeItemState | null
  /** The name of its author, null when unknown. */
  author: string | null
  labels: ForgeLabel[]
  /** When the commit was made, in milliseconds since the epoch, null for a pull request or an issue. */
  date: number | null
}

/** What a forge tells of a pull request, an issue or a commit, read when asked for. */
export interface ForgeTargetPayload {
  /** The integration whose forge was asked, `<section>[/<project>]/<slug>`. */
  key: string
  target: ForgeTarget
  /** What the forge tells of it, null when it holds none or could not be read. */
  card: ForgeTargetCard | null
}

/** Where the review of a person asked to review a pull request stands. */
export type ForgeReviewerState = 'approved' | 'changesRequested' | 'commented' | 'pending'

/** A person, or a team, asked to review a pull request, or who reviewed it. */
export interface ForgeReviewer extends ForgeUser {
  state: ForgeReviewerState
}

/** What every item of a forge has. */
export interface ForgeItemBase {
  number: number
  title: string
  url: string
  /** Its author, null when unknown. */
  author: ForgeUser | null
  /** Its description, in Markdown. */
  body: string
  labels: ForgeLabel[]
  /** When it was opened, in ISO format. */
  createdAt: string
  /** Its last change, in ISO format. */
  updatedAt: string
  state: ForgeItemState
  /** The title of its milestone, null when it has none. */
  milestone: string | null
  /** Its number of comments, changes of the forge left out. */
  comments: number
  /** Whether the person wrote it. */
  mine: boolean
  /** The people it is assigned to. */
  assignees: ForgeUser[]
  /** Whether it is assigned to the person. */
  assigned: boolean
}

/** An issue of a repository. */
export type IssuePayload = ForgeItemBase

/** A pull request of a repository. */
export interface PullRequestPayload extends ForgeItemBase {
  /** Its source branch. */
  branch: string
  /** Its target branch. */
  base: string
  draft: boolean
  /** The checks of its last commit, null when it has none or the forge does not tell. */
  checks: PullRequestChecks | null
  /** Where its review stands, null when nothing is required. */
  review: PullRequestReview | null
  /** Whether a review of the person is requested. */
  reviewRequested: boolean
  /** The people and teams asked to review it, or who reviewed it, with where their review stands. */
  reviewers: ForgeReviewer[]
  /** How many approvals it has, and how many it needs, null when the forge does not tell. */
  approvals: { given: number, required: number | null }
}

/** The state of the items a list shows, or all of them. */
export type ForgeListState = ForgeItemState | 'all'

/** The order of the items of a list. */
export type ForgeListSort = 'createdDesc' | 'createdAsc' | 'updatedDesc' | 'updatedAsc'

/** A person the items of a list must, or must not, be about. */
export interface ForgePersonFilter {
  username: string
  /** Whether the items must not be about the person. */
  exclude: boolean
}

/** What the items of a list of a forge must match, every criterion together, and their order. */
export interface ForgeListQuery {
  state: ForgeListState
  /** Words the title or the description must hold, empty for any. */
  search: string
  author: ForgePersonFilter | null
  assignee: ForgePersonFilter | null
  /** The person whose review is asked for, for pull requests. */
  reviewer: ForgePersonFilter | null
  /** The labels the items must all have. */
  labels: string[]
  /** The title of the milestone of the items, null for any. */
  milestone: string | null
  /** Whether pull requests must, or must not, be drafts, null for either. */
  draft: boolean | null
  sort: ForgeListSort
}

/** A page of a list of the items of an integration, read when asked for. */
export type ForgeListPayload = {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The read the page answers, as the interface numbered it. */
  id: number
  /** Where the page starts, as the page before it gave it, null for the first page. */
  after: string | null
  /** Whether the page is the one the server kept from an earlier read, the page read again from the forge following it. */
  cached: boolean
  /** Where the next page starts, null after the last page. */
  next: string | null
  /** Why the page could not be read. */
  error: string | null
} & ({ kind: 'pullRequests', items: PullRequestPayload[] } | { kind: 'issues', items: IssuePayload[] })

/** What the filters of a list can suggest: people, labels or milestones. */
export type ForgeOptionField = 'users' | 'labels' | 'milestones' | 'branches' | 'references' | 'savedReplies' | ForgeChoiceField

/** A text kept on the forge to write again in a comment. */
export interface ForgeSavedReply {
  /** Its identifier for the forge. */
  id: string
  name: string
  /** Its text, in Markdown. */
  content: string
  /** Who it is kept for: the person, the project or the group of the project. */
  scope: 'personal' | 'project' | 'group'
}

/**
 * What a forge lists as choices kept by their identifier: iterations, epics, the open issues of the repository,
 * contacts, projects.
 */
export type ForgeChoiceField = 'iterations' | 'epics' | 'issues' | 'contacts' | 'projects'

/** A pull request or an issue a text may refer to. */
export interface ForgeReference {
  kind: ForgeKind
  number: number
  title: string
  state: ForgeItemState
}

/** What a forge suggests for a filter of a list or for a text, read when asked for. */
export type ForgeOptionsPayload = {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The read the suggestions answer, as the interface numbered it. */
  id: number
  /** Where the suggestions start, as the page before them gave it, null for the first page. */
  after: string | null
  /** Where the next suggestions start, null after the last ones. */
  next: string | null
  /** Why they could not be read. */
  error: string | null
} & (
  | { field: 'users', options: ForgeUser[] }
  | { field: 'labels', options: ForgeLabel[] }
  | { field: 'milestones', options: string[] }
  | { field: 'branches', options: string[] }
  | { field: 'references', options: ForgeReference[] }
  | { field: 'savedReplies', options: ForgeSavedReply[] }
  | { field: ForgeChoiceField, options: ForgeChoice[] }
)

/** Where a check of a pull request, or a pipeline, stands. */
export type ForgeCheckState = 'success' | 'failure' | 'pending' | 'running' | 'canceled' | 'skipped' | 'manual' | 'neutral'

/** A check of the last commit of a pull request: a job of its pipeline, a check run or a commit status. */
export interface ForgeCheck {
  /** Its identifier for the forge, given back to run it again, null when it cannot be. */
  id: string | null
  name: string
  /** What it belongs to: the stage of a job, the workflow of a check run, null when nothing. */
  group: string | null
  state: ForgeCheckState
  /** Its page on the forge, null when unknown. */
  url: string | null
  /** How long it ran, in seconds, null while it has not run or when unknown. */
  duration: number | null
  /** Whether the pull request needs it to pass before merging, null when the forge does not tell. */
  required: boolean | null
  /** Whether it may fail without failing the checks. */
  allowFailure: boolean
  /** Whether it is a job of the pipelines the devtool shows, found there under the same identifier with its log. */
  job: boolean
}

/** The checks of the last commit of a pull request. */
export interface ForgeChecks {
  state: ForgeCheckState
  /** Its identifier for the forge, given back to run it again or cancel it, null when it has none. */
  id: string | null
  /** Its number as the forge shows it, null when it has none. */
  label: string | null
  /** The whole hash of the commit it ran on, null when unknown. */
  sha: string | null
  createdAt: string | null
  /** Whether it passed with jobs allowed to fail failing. */
  warnings: boolean
  /** The page of the pipeline, null when the forge has none. */
  url: string | null
  checks: ForgeCheck[]
  reports: ForgeCheckReports
}

/** What the jobs of a pipeline reported, each null when they reported nothing of it. */
export interface ForgeCheckReports {
  tests: { total: number, failed: number, skipped: number, errors: number } | null
  /** How many problems the analysis of the quality of the code found. */
  codeQuality: number | null
  /** How many vulnerabilities the security scans found. */
  vulnerabilities: number | null
}

/** Where a condition of a merge stands. */
export type ForgeMergeCheckState = 'success' | 'failure' | 'pending' | 'warning'

/** A condition the forge checks before merging a pull request. */
export interface ForgeMergeCheck {
  /** Its name for the forge. */
  id: string
  /** What it asks, in words. */
  label: string
  state: ForgeMergeCheckState
  /** What the person may do to meet it from the page, null when nothing. */
  fix: 'threads' | 'reviewers' | 'update' | 'ready' | 'conflicts' | null
}

/** A rule of the approvals a pull request needs. */
export interface ForgeApprovalRule {
  name: string
  required: number
  approved: boolean
  approvedBy: ForgeUser[]
}

/** How a pull request may be merged. */
export type ForgeMergeMethod = 'merge' | 'squash' | 'rebase'

/** The queue the pull requests of a branch merge through one after the other, each tested on top of those before. */
export interface ForgeMergeQueue {
  /** What the forge calls it: a merge queue on GitHub, a merge train on GitLab. */
  name: 'queue' | 'train'
  /** The place of the pull request in it, counted from 1, null when the pull request is not in it. */
  position: number | null
  /** How many pull requests it holds, null when unknown. */
  size: number | null
}

/** Where the merge of a pull request stands. */
export interface ForgeMergeStatus {
  /** Whether the forge would merge it now. */
  mergeable: boolean
  /** The conditions of the merge, those not met first, empty when the forge tells none. */
  checks: ForgeMergeCheck[]
  /** Whether its target moved since and it holds conflicts with it. */
  conflicts: boolean
  /** The branch it merges into. */
  target: string
  /** How many commits merging it adds to its target, null when unknown. */
  commits: number | null
  /** The messages the forge writes by default for the merge commit and for the squashed commit, null for none. */
  messages: { merge: string | null, squash: string | null }
  /** How its branch may be brought up to date with its target when behind, null when it need not or cannot be. */
  update: { rebase: boolean, merge: boolean, inProgress: boolean } | null
  /** Whether it may be set to merge by itself once its checks pass. */
  autoMergeAvailable: boolean
  /**
   * Whether the person may merge it now without waiting for what is left, such as a pipeline still running, required
   * checks, or the queue its target merges through.
   */
  immediate: boolean
  /** The queue its target merges through, null when it merges directly. */
  queue: ForgeMergeQueue | null
  /** The ways the repository allows merging it. */
  methods: ForgeMergeMethod[]
  /** Whether merging it moves its target onto its commits rather than adding a merge commit, whatever the way. */
  fastForward: boolean
  /**
   * Whether its commits are squashed when merged, and whether the person may choose it; null when the forge squashes
   * through a way of merging instead.
   */
  squash: { value: boolean, editable: boolean } | null
  /** Whether its branch is deleted once merged, null when the forge asks at merge time. */
  deleteBranch: boolean | null
  /** Whether it merges by itself once its checks pass. */
  autoMerge: boolean
}

/** What the person may do with an item. */
export interface ForgePermissions {
  /** Change its title, description, people, labels and milestone. */
  update: boolean
  /** Comment on it. */
  comment: boolean
  /** Give a reaction to it, or take one back. */
  react: boolean
  /** Close or reopen it. */
  close: boolean
  /** Approve a pull request. */
  approve: boolean
  /** Merge a pull request, take it out of the queue of its target. */
  merge: boolean
  /** Stop a pull request from merging by itself once its checks pass. */
  cancelAutoMerge: boolean
  /** Change its labels. */
  labels: boolean
  /** Change its assignees. */
  assign: boolean
  /** Change its milestone and its reviewers, track its time. */
  triage: boolean
  /** Lock or unlock its discussion. */
  lock: boolean
  /** Write comments only the members of the project see. */
  internal: boolean
  /** Push to the branch of a pull request: bring it up to date, apply suggestions. */
  push: boolean
  /** Create branches in its repository, such as the deleted branch of a pull request restored. */
  createBranch: boolean
  /** Delete the branch of a pull request. */
  deleteBranch: boolean
  /** Revert the changes of a merged pull request. */
  revert: boolean
  /** Pick the changes of a merged pull request onto another branch. */
  cherryPick: boolean
  /** Retry or cancel the pipelines and the jobs of a pull request. */
  pipelines: boolean
  /** Open an issue in its repository. */
  createIssue: boolean
}

/** The pull request opened with the changes of a merged pull request reverted or picked onto a branch. */
export interface ForgePickRequest {
  title: string
  /** Whether it opens as a draft. */
  draft: boolean
  /** Whether it takes the description of the merged pull request. */
  copyDescription: boolean
}

/** Something the person does to an item of a forge, or to one of its comments, discussions or checks. */
export type ForgeAction = (
  | { type: 'comment', body: string, internal: boolean, discussionId: string | null, thread: boolean, pending: boolean, resolve: boolean | null }
  | { type: 'editNote', noteId: string, body: string, base: string }
  | { type: 'deleteNote', noteId: string }
  | { type: 'hideNote', noteId: string, reason: ForgeHideReason }
  | { type: 'unhideNote', noteId: string }
  | { type: 'resolve', discussionId: string, resolved: boolean }
  | { type: 'resolveWithIssue', discussionId: string }
  | { type: 'react', subjectId: string, name: string, add: boolean }
  | { type: 'approve', approved: boolean }
  | { type: 'requestChanges', body: string }
  | { type: 'merge', method: ForgeMergeMethod, squash: boolean, deleteBranch: boolean, auto: boolean, queue: boolean, head: string | null, message: string | null, squashMessage: string | null }
  | { type: 'dequeue' }
  | { type: 'updateBranch', rebase: boolean }
  | { type: 'subscribe', subscribed: boolean }
  | { type: 'lock', locked: boolean }
  | { type: 'todo', done: string | null }
  | { type: 'time', estimate: string | null, spend: string | null }
  | { type: 'codeComment', target: ForgeCodeTarget, body: string, pending: boolean }
  | { type: 'submitReview', event: ForgeReviewEvent, body: string }
  | { type: 'revert' | 'cherryPick', branch: string, newRequest: ForgePickRequest | null }
  | { type: 'sourceBranch', exists: boolean }
  | { type: 'discardReview' }
  | { type: 'draft', draft: boolean }
  | { type: 'applySuggestions', ids: string[], message: string | null }
  | { type: 'viewFile', path: string, viewed: boolean }
  | { type: 'fileComment', path: string, oldPath: string | null, body: string, pending: boolean }
  | { type: 'editPending', id: string, body: string, base: string }
  | { type: 'deletePending', id: string }
  | { type: 'state', open: boolean }
  | { type: 'description', body: string, base: string }
  | { type: 'cancelAutoMerge' }
  | { type: 'title', title: string }
  | { type: 'base', branch: string }
  | { type: 'linkItems', numbers: number[], link: 'closes' | 'related' }
  | { type: 'unlinkItem', id: string }
  | { type: 'labels', labels: string[] }
  | { type: 'assignees', usernames: string[] }
  | { type: 'reviewers', add: string[], remove: string[] }
  | { type: 'rerequestReview', username: string }
  | { type: 'milestone', title: string | null }
  | ForgeRunAction
  | { type: 'runPipeline' }
)

/** Something the person does to a pipeline that ran, or to one of its jobs. */
export type ForgeRunAction = (
  | { type: 'job', jobId: string, operation: ForgeJobOperation }
  | { type: 'pipeline', pipelineId: string, operation: ForgePipelineOperation }
)

/** Something the person does to the pipelines of a repository, outside any pull request. */
export type ForgePipelineAction = ForgeRunAction | ForgePipelineStart

/** A new pipeline of a branch. */
export interface ForgePipelineStart {
  type: 'startPipeline'
  branch: string
  /** The workflow run, null on a forge running the one pipeline of the branch. */
  workflow: string | null
  /** The values of the inputs of the workflow, by name. */
  inputs: Record<string, string>
}

/** A line of one version of a file of a pull request, with where it stands in the other version. */
export interface ForgeCodeLine {
  line: number
  /**
   * The line of the other version at the same place: the same line when it is unchanged, else the line the other
   * version is at there, as a unified diff counts them.
   */
  other: number
  /** Whether the line is the same in both versions. */
  unchanged: boolean
}

/** Lines of a file of a pull request a comment is about. */
export interface ForgeCodeTarget {
  path: string
  /** The path of the file before, when it was renamed, null otherwise. */
  oldPath: string | null
  /** The version the lines belong to. */
  side: 'old' | 'new'
  /** The last line. */
  end: ForgeCodeLine
  /** The first line of several lines, null for one line. */
  start: ForgeCodeLine | null
  /** The commit whose files the lines were read in, null when unknown. */
  commit: string | null
}

/** How a review ends: with comments only, an approval, or a request for changes. */
export type ForgeReviewEvent = 'comment' | 'approve' | 'requestChanges'

/** What may be done to a job of a pipeline. */
export type ForgeJobOperation = 'retry' | 'play' | 'cancel'

/** What may be done to a pipeline as a whole: run its failed jobs again, run every job again, or cancel it. */
export type ForgePipelineOperation = 'retry' | 'rerun' | 'cancel'

/** A file a pipeline kept: the archive of a job of GitLab, an artifact of a workflow run of GitHub. */
export interface ForgeArtifact {
  /** Its identifier for the forge, given back to download it: on GitLab, that of the job holding it. */
  id: string
  name: string
  /** Its size in bytes, null when unknown. */
  size: number | null
  /** The job that made it, null when the forge tells none. */
  job: string | null
  /** Whether the forge no longer keeps it. */
  expired: boolean
}

/** The files a pipeline kept, read when asked for. */
export interface ForgeArtifactsPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the read. */
  id: number
  artifacts: ForgeArtifact[]
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** The address the devtool serves a file kept by a pipeline at, made when asked for. */
export interface ForgeArtifactAddressPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the request. */
  id: number
  /** The address, null when the file cannot be served. */
  address: string | null
  /** Why it cannot be served, null when it can. */
  error: string | null
}

/** A job of a pipeline: a job of GitLab, a job of a workflow run of GitHub. */
export interface ForgeJob {
  /** Its identifier for the forge, given back to act on it or read its log. */
  id: string
  name: string
  /** The stage it runs in, null when the forge has no stages. */
  stage: string | null
  state: ForgeCheckState
  /** Whether its failure lets the pipeline pass. */
  allowFailure: boolean
  startedAt: string | null
  /** How long it took, in seconds, null while it has not ended. */
  duration: number | null
  /** Its page on the forge, null when unknown. */
  url: string | null
  /** What the person may do to it now. */
  operations: ForgeJobOperation[]
  /** The identifiers of the jobs of its pipeline it waits for, empty when none or unknown. */
  needs: string[]
}

/** A pipeline of a repository: a pipeline of GitLab, a workflow run of GitHub. */
export interface ForgePipeline {
  /** Its identifier for the forge, given back to act on it. */
  id: string
  /** Its number, as the forge shows it. */
  label: string
  /** The name of its workflow or pipeline, null when it has none. */
  name: string | null
  state: ForgeCheckState
  /** The branch or reference it ran on. */
  ref: string | null
  /** The whole hash of the commit it ran on. */
  sha: string | null
  /** What started it, as the forge names it. */
  source: string | null
  author: ForgeUser | null
  createdAt: string
  /** How long it took, in seconds, null while it has not ended. */
  duration: number | null
  /** Its page on the forge, null when unknown. */
  url: string | null
  /** What the person may do to it now. */
  operations: ForgePipelineOperation[]
  /** Its jobs, in the order of their stages. */
  jobs: ForgeJob[]
}

/** Whose pipelines are read: the number of a pull request, the name of a branch, or null for the whole repository. */
export type ForgePipelineTarget = number | string | null

/** The last pipelines of a target, as a forge gives them, the last first. */
export interface ForgePipelineList {
  pipelines: ForgePipeline[]
  /** Whether older pipelines follow those read. */
  more: boolean
  /** Whether the person may start a new pipeline of a branch, never told for a pull request. */
  startable: boolean
}

/** A field a workflow asks when it is started. */
export interface ForgeWorkflowInput {
  name: string
  /** What it is for, null when the workflow does not tell. */
  description: string | null
  type: 'string' | 'number' | 'boolean' | 'choice'
  required: boolean
  /** Its value when none is given, empty for none. */
  default: string
  /** The values it takes, empty unless it is a choice. */
  options: string[]
}

/** A workflow a person may start on a branch. */
export interface ForgeWorkflow {
  /** Its identifier for the forge, given back to start it. */
  id: string
  name: string
  inputs: ForgeWorkflowInput[]
}

/** The workflows a person may start on a branch, read when asked for. */
export interface ForgeWorkflowsPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the read. */
  id: number
  /** The workflows, null on a forge running the one pipeline of the branch, and when they could not be read. */
  workflows: ForgeWorkflow[] | null
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** The pipelines of a pull request, of a branch or of a repository, the last first. */
export interface ForgePipelinesPayload extends ForgePipelineList {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  target: ForgePipelineTarget
  /** Whether they are the pipelines the server kept from an earlier read, read again following them. */
  cached: boolean
  /** Why they could not be read. */
  error: string | null
  /** How many of the last pipelines were asked for. */
  count: number
}

/** The severity of a finding of a security scan or of the analysis of the quality of the code, most severe last. */
export type ForgeFindingSeverity = 'unknown' | 'info' | 'low' | 'medium' | 'high' | 'critical'

/** A finding of a security scan. */
export interface ForgeSecurityFinding {
  id: string
  /** The kind of scan that found it, such as `SAST`, null when the forge does not tell. */
  type: string | null
  title: string
  severity: ForgeFindingSeverity
  /** Where the forge keeps it: detected, confirmed, dismissed, resolved. */
  state: string | null
  description: string | null
  /** The tool that found it. */
  scanner: string | null
  /** Where it is: a file and its line, a dependency and its version, an image or an address. */
  location: string | null
  /** The file it is in, null when it is not in a file. */
  file: string | null
  /** The page of the file it is in, null when it is not in a file. */
  url: string | null
  /** Its names in the catalogs of weaknesses (CVE, CWE...), with their pages. */
  identifiers: { name: string, url: string | null }[]
}

/** The comparison of one security scan of a pull request with its target branch. */
export interface ForgeSecurityScan {
  /** The kind of scan, such as `SAST` or `DEPENDENCY_SCANNING`. */
  type: string
  /** Whether the forge still compares the scans, the report being read again later. */
  parsing: boolean
  /** Why the scan could not be compared, null when it was. */
  error: string | null
  /** Whether the target branch has no such scan to compare with, every finding then being of the source branch. */
  notCompared: boolean
  added: ForgeSecurityFinding[]
  fixed: ForgeSecurityFinding[]
}

/** A problem the analysis of the quality of the code found, that a pull request adds or fixes. */
export interface ForgeQualityFinding {
  severity: ForgeFindingSeverity
  description: string
  /** The tool that found it. */
  engine: string | null
  file: string | null
  line: number | null
  /** The page of the line, null when the forge gives none. */
  url: string | null
}

/** A test of a suite. */
export interface ForgeTestCase {
  name: string
  classname: string | null
  file: string | null
  /** `success`, `failed`, `error` or `skipped`. */
  status: string
  /** How long it ran, in seconds. */
  time: number | null
  /** What it wrote, and where it failed. */
  output: string | null
  trace: string | null
  /** How often it failed on the target branch lately, null when the forge does not tell. */
  recentFailures: { count: number, branch: string } | null
}

/** A suite of tests of the last pipeline of a pull request. */
export interface ForgeTestSuite {
  name: string
  total: number
  failed: number
  errors: number
  skipped: number
  /** Why the forge could not read the results of the suite. */
  error: string | null
  /** The jobs whose results the suite gathers, given back to read all its tests. */
  jobs: string[]
  /** The tests that failed or broke. */
  cases: ForgeTestCase[]
}

/** A page of the tests of a suite, read when asked for. */
export interface ForgeTestCasesPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the read. */
  id: number
  /** The tests, those that failed first. */
  cases: ForgeTestCase[]
  /** Where the next page starts, null after the last one. */
  next: string | null
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** A page of all the findings of the security scans of a pipeline, read when asked for. */
export interface ForgeFindingsPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the read. */
  id: number
  /** The findings, the most severe first. */
  findings: ForgeSecurityFinding[]
  /** Where the next page starts, null after the last one. */
  next: string | null
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** A check of a service outside the forge that a pull request must pass. */
export interface ForgeStatusCheck {
  id: string
  name: string
  url: string | null
  /** `passed`, `pending` or `failed`. */
  status: 'passed' | 'pending' | 'failed'
}

/** The reports the last pipeline of a pull request made, as the forge compares them with its target branch. */
export interface ForgeReports {
  /**
   * The pipeline of the reports, null when none ran; `latest` tells whether it is the last one of the pull request,
   * the only one the forge compares with the target branch.
   */
  pipeline: { id: string, label: string, sha: string | null, url: string | null, running: boolean, latest: boolean } | null
  /** The branch the reports are compared with. */
  target: string
  /** Each report, null when the forge has none of it to give; the tests of an ended pipeline are always given. */
  security: ForgeSecurityScan[] | null
  /** Whether the forge still works out which security scans ran, the report being read again later. */
  securityPending: boolean
  /** How many findings the security scans of the pipeline hold, new or not, null when the forge does not tell. */
  pipelineFindings: number | null
  codeQuality: { parsing: boolean, error: string | null, added: ForgeQualityFinding[], fixed: ForgeQualityFinding[] } | null
  tests: { total: number, failed: number, errors: number, skipped: number, time: number | null, suites: ForgeTestSuite[] } | null
  statusChecks: ForgeStatusCheck[] | null
}

/** The reports of a pipeline of a pull request read from its forge. */
export interface ForgeReportsPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  number: number
  /** The pipeline asked for, null for the last one. */
  pipelineId: string | null
  /** Whether they are the reports the server kept from an earlier read, read again following them. */
  cached: boolean
  /** Why they could not be read. */
  error: string | null
  /** The reports, null when the forge has none to give. */
  reports: ForgeReports | null
}

/** The most bytes of a file attached to a text of a forge. */
export const MAX_FORGE_UPLOAD_BYTES = 25 * 1024 * 1024

/** A text of a forge as the forge renders it, read to preview it. */
export interface ForgeMarkdownPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The read, as the interface numbered it. */
  id: number
  /** The HTML the forge renders, null when it could not. */
  html: string | null
  /** The address of each file of the forge the text holds, by the path of the forge, served by the devtool. */
  media: Record<string, string>
  error: string | null
}

/** A file attached to a text of a forge, sent to the forge. */
export interface ForgeUploadPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The sending, as the interface numbered it. */
  id: number
  /** The Markdown linking the file, null when the forge refused it. */
  markdown: string | null
  error: string | null
}

/** The log of a job of a pipeline. */
export interface ForgeJobLogPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** Whose pipelines the job was read among. */
  target: ForgePipelineTarget
  /** The job, as its pipeline gives it. */
  job: string
  /** Why it could not be read. */
  error: string | null
  /** Its text with its terminal colors, by step or section, null when it could not be read. */
  sections: ForgeJobLogSection[] | null
  /** Whether only its end is kept, the log being too long. */
  truncated: boolean
  /** Whether the forge gives the log only once the job ends, its steps alone being shown until then. */
  later: boolean
}

/** A part of the log of a job: a step of a job of GitHub, a section of a job of GitLab, or the text between them. */
export interface ForgeJobLogSection {
  /** Its name, null for the text outside any step or section. */
  title: string | null
  /** Its text with its terminal colors. */
  log: string
  /** How long it took, in seconds, null when unknown or not ended. */
  duration: number | null
  /** Where it stands, null when the forge does not tell. */
  state: ForgeCheckState | null
}

/** The end of an action of the person on an item of a forge. */
export interface ForgeActionPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number of the item, null for an action on the pipelines of the repository. */
  number: number | null
  /** The action, as the interface numbered it. */
  id: number
  /** Why the forge refused it or could not be reached, null once done. */
  error: string | null
}

/** What the page of an item shows besides what its row shows. */
export interface ForgeItemDetail {
  /** Its identifier for the forge, given back to act on it. */
  id: string
  /** Its description, as the forge renders it in HTML. */
  html: string
  /** The address of each file of the forge the description holds, by the path of the forge, served by the devtool. */
  media: Record<string, string>
  /** The reactions given to the item itself. */
  reactions: ForgeReaction[]
  /** Whether the person is notified of its activity, null when the forge does not let the person choose. */
  subscribed: boolean | null
  /** Whether only the members of the project may comment on it. */
  locked: boolean
  /** The to-do item the person has pending about it, null for none; undefined when the forge keeps no to-do items. */
  todo?: string | null
  /** The people who took part in it. */
  participants: ForgeUser[]
  /** The time it is estimated to take and the time spent on it, in seconds, null when the forge does not track time. */
  time: { estimate: number, spent: number } | null
  permissions: ForgePermissions
  /** What only a pull request has, null for an issue. */
  pullRequest: {
    /** The whole hash of its last commit, null when unknown. */
    head: string | null
    merge: ForgeMergeStatus
    /** Whether the person approved it. */
    approved: boolean
    /** Whether the forge lets the person take back an approval. */
    approvalRevocable: boolean
    /** Whether a review of the person waits to be submitted, holding comments or not yet. */
    reviewing: boolean
    /** The identifier of that review on the forge, null when none waits or the forge keeps no such review. */
    pendingReviewId: string | null
    /** How many comments of the review of the person wait to be submitted. */
    pendingComments: number
    /** The comments of the review of the person waiting to be submitted, as many as the forge gives. */
    pending: ForgePendingComment[]
    /** Who approved it, and the rules of the approvals it needs, none when the forge has no rules. */
    approvals: { approvedBy: ForgeUser[], rules: ForgeApprovalRule[] }
    /** The checks of its last commit, null when it has none. */
    checks: ForgeChecks | null
    /** How many of its threads are resolved, out of how many may be, null when the forge does not tell. */
    threads: { resolved: number, resolvable: number } | null
    /** How it was merged, null while it is not. */
    merged: ForgeMerged | null
    /** How it was closed without being merged, null while it is open or once merged. */
    closed: ForgeClosed | null
    /** Whether its source branch belongs to another repository, which the devtool neither deletes nor restores. */
    fromFork: boolean
    /** The issues and work items linked to it, null when the forge does not tell. */
    linkedItems: ForgeLinkedItem[] | null
    /** The projects it belongs to, with its status in each, null when the forge does not tell or the token may not read them. */
    projects: { title: string, url: string | null, status: string | null }[] | null
  } | null
}

/** An issue or a work item linked to a pull request. */
export interface ForgeLinkedItem {
  /** The link, given back to remove it, null when it cannot be removed from the devtool, such as one the description writes. */
  id: string | null
  /** Whether merging the pull request closes it, it relates to it, or it is only mentioned. */
  link: 'closes' | 'related' | 'mentioned'
  number: number
  title: string
  /** Where it stands, null when the forge does not tell. */
  state: 'open' | 'closed' | null
  url: string | null
  /** The kind of item, such as `Issue` or `Task`, null when the forge does not tell. */
  type: string | null
}

/** How a pull request was closed without being merged. */
export interface ForgeClosed {
  /** Who closed it, null when unknown. */
  by: ForgeUser | null
  /** When, in ISO format, null when unknown. */
  at: string | null
  /** Whether its source branch still exists. */
  sourceBranchExists: boolean
}

/** How a pull request was merged into its target branch. */
export interface ForgeMerged {
  /** Who merged it, null when unknown. */
  by: ForgeUser | null
  /** When, in ISO format, null when unknown. */
  at: string | null
  /** The whole hash of the commit that brought its changes into its target branch, null when unknown. */
  commit: string | null
  /** Whether its commits were squashed into one. */
  squashed: boolean
  /** Whether its source branch still exists. */
  sourceBranchExists: boolean
  /** The issues it closed. */
  closedIssues: { number: number, title: string, url: string | null }[]
  /** Whether the forge picks its changes onto another branch, as GitLab does. */
  cherryPickable: boolean
}

/** An item of an integration read alone, when asked for. */
export type ForgeItemPayload = {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  number: number
  /** Whether it is the item the server kept from an earlier read, the item read again following it. */
  cached: boolean
  /** Why it could not be read. */
  error: string | null
  /** What its page shows besides its row, null when it could not be read. */
  detail: ForgeItemDetail | null
} & ({ kind: 'pullRequests', item: PullRequestPayload | null } | { kind: 'issues', item: IssuePayload | null })

/** The items of an integration listing what a forge holds: the open ones, and the others its filters or actions need. */
export type ForgeItemsPayload = {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  /** The username the token belongs to, null when unknown. */
  viewer: string | null
  /** When the items were last read, in ISO format, null before the first read. */
  updatedAt: string | null
  loading: boolean
  /** Why the last read failed. */
  error: string | null
  /** How many items each filter keeps, by slug, as the forge counts them; a filter it could not count left out. */
  counts: Record<string, number>
  /** Why the items of the home page could not all be read last, null when they were. */
  homeError: string | null
} & (
  /** `home` holds what the filters of the home page keep besides `items`, by query, as each one was last answered. */
  | { kind: 'pullRequests', items: PullRequestPayload[], home: Record<string, PullRequestPayload[]> }
  | { kind: 'issues', items: IssuePayload[], home: Record<string, IssuePayload[]> }
)

/** Where a review of a pull request leaves it. */
export type ForgeReviewState = 'approved' | 'changesRequested' | 'commented' | 'dismissed'

/** What a change of an item of a forge is about, telling its icon. */
export type ForgeEventKind = 'label' | 'assign' | 'reviewRequest' | 'merge' | 'close' | 'reopen' | 'push' | 'rename' | 'reference' | 'draft' | 'approve' | 'milestone' | 'description' | 'other'

/** A reaction to a comment or an item, and how many people gave it. */
export interface ForgeReaction {
  /** Its name for the forge, given back to add or remove it. */
  name: string
  /** Its emoji. */
  emoji: string
  count: number
  /** Whether the person gave it. */
  mine: boolean
}

/** The last change of a comment. */
export interface ForgeNoteEdit {
  /** When, in ISO format. */
  at: string
  /** Who changed it, null when the forge does not tell. */
  by: ForgeUser | null
  /** Whether the forge keeps its versions, to be read apart. */
  versions: boolean
}

/** A version of a comment the forge keeps. */
export interface ForgeNoteVersion {
  /** Who wrote it, null when the forge does not tell. */
  editor: ForgeUser | null
  /** When, in ISO format. */
  at: string
  /** Its text in Markdown, null once the forge deleted it. */
  body: string | null
}

/** The versions of a comment, read when asked for. */
export interface ForgeNoteVersionsPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  noteId: string
  /** The versions, the last first. */
  versions: ForgeNoteVersion[]
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** Why a comment is hidden. */
export type ForgeHideReason = 'spam' | 'abuse' | 'offTopic' | 'outdated' | 'duplicate' | 'resolved' | 'lowQuality'

/** Every reason to hide a comment, in the order they are offered. */
export const FORGE_HIDE_REASONS: readonly ForgeHideReason[] = ['spam', 'abuse', 'offTopic', 'outdated', 'duplicate', 'resolved', 'lowQuality']

/** The pull requests holding a commit, read when asked for. */
export interface ForgeCommitRequestsPayload {
  /** The integration of the pull requests, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the read. */
  id: number
  /** The hash of the commit, whole or its start. */
  sha: string
  /** The numbers of the pull requests holding it, the open ones first, then the merged ones. */
  numbers: number[]
  /** Why they could not be read, null when they were. */
  error: string | null
}

/** A value the person picks among those a forge lists, kept by its identifier. */
export interface ForgeChoice {
  /** Its identifier for the forge. */
  id: string
  /** What it is called. */
  label: string
  /** What tells it apart, such as its dates or its reference, null for nothing. */
  detail: string | null
}

/** A field of its own a project or an organization gives its issues. */
export interface ForgeCustomField {
  /** Its identifier for the forge. */
  id: string
  name: string
  type: 'singleSelect' | 'multiSelect' | 'number' | 'text' | 'date'
  /** The values to pick from, for a select. */
  options: { id: string, name: string, color: string | null }[]
}

/** An element of an issue form of GitHub, as its YAML file describes it. */
export type ForgeIssueFormElement = (
  | { type: 'markdown', value: string }
  | { type: 'input' | 'textarea', id: string | null, label: string, description: string | null, placeholder: string | null, value: string | null, render: string | null, required: boolean }
  | { type: 'dropdown', id: string | null, label: string, description: string | null, options: string[], multiple: boolean, default: number | null, required: boolean }
  | { type: 'checkboxes', id: string | null, label: string, description: string | null, options: { label: string, required: boolean }[] }
)

/** A template an issue starts from. */
export interface ForgeIssueTemplate {
  name: string
  /** Where it comes from, such as the project or its group, null when the forge does not tell. */
  section: string | null
  /** What it is for, null for nothing. */
  about: string | null
  /** The title it starts with, null for none. */
  title: string | null
  /** The description it starts with, in Markdown; null for a form, which writes the description itself. */
  body: string | null
  /** The elements of its form, null for a template written as Markdown. */
  form: ForgeIssueFormElement[] | null
  /** What it sets on the issue opened. */
  labels: string[]
  assignees: string[]
  /** Its type of issue, null for none. */
  type: string | null
}

/** What the form opening an issue offers, read when asked for. */
export interface ForgeIssueForm {
  /** The integration of the issues, `<section>[/<project>]/<slug>`. */
  key: string
  /** Whether the person may open an issue in the repository. */
  canCreate: boolean
  templates: ForgeIssueTemplate[]
  /** The template applied when the form opens, null for none. */
  defaultTemplate: string | null
  /** The description the project gives an issue that no template starts, null for none. */
  defaultBody: string | null
  /** Whether an issue may start from no template. */
  blank: boolean
  /** The places the project sends people to instead of opening an issue. */
  contactLinks: { name: string, url: string, about: string | null }[]
  /** The types of issues, the first one by default, each with what an issue of its type takes. */
  types: ForgeIssueType[]
  /** Why it could not be read, null when it was. */
  error: string | null
}

/** Where an issue stands in its work, which draws its status. */
export type ForgeIssueStatusState = 'triage' | 'toDo' | 'inProgress' | 'done' | 'canceled'

/** A status an issue may be in. */
export interface ForgeIssueStatus {
  id: string
  label: string
  /** The color the forge draws it with, null for none. */
  color: string | null
  state: ForgeIssueStatusState
}

/** A type of issue, with what an issue of that type takes. */
export interface ForgeIssueType extends ForgeChoice {
  /** The statuses an issue may start in, in the order of the forge; none when the forge has none. */
  statuses: ForgeIssueStatus[]
  /** The identifier of the status an issue starts in, null for none. */
  defaultStatus: string | null
  customFields: ForgeCustomField[]
  /** What its parent is picked among, null when it has none. */
  parents: 'epics' | 'issues' | null
  /** The fields offered, each when the forge, its plan and the rights of the person allow it. */
  fields: ForgeIssueFields
}

/** The fields of the form opening an issue, each offered or not. */
export interface ForgeIssueFields {
  assignees: boolean
  /** Whether more than one person may be assigned. */
  multipleAssignees: boolean
  labels: boolean
  milestone: boolean
  confidential: boolean
  dates: boolean
  weight: boolean
  healthStatus: boolean
  iteration: boolean
  parent: boolean
  linkedItems: boolean
  contacts: boolean
  projects: boolean
}

/** The value given to a custom field. */
export type ForgeCustomFieldValue = (
  | { id: string, type: 'singleSelect' | 'multiSelect', options: string[] }
  | { id: string, type: 'number', value: number }
  | { id: string, type: 'text' | 'date', value: string }
)

/** Why an issue is linked to others. */
export type ForgeLinkType = 'related' | 'blocks' | 'blockedBy'

/** What an issue is opened with; each field set only when the form offered it. */
export interface ForgeIssueInput {
  title: string
  body: string
  /** The identifier of its type, one the form listed. */
  type: string
  confidential: boolean
  /** Usernames. */
  assignees: string[]
  /** Names. */
  labels: string[]
  /** Title, null for none. */
  milestone: string | null
  /** ISO dates, null for none. */
  startDate: string | null
  dueDate: string | null
  weight: number | null
  healthStatus: 'onTrack' | 'needsAttention' | 'atRisk' | null
  /** Identifiers of choices the forge listed, null for none. */
  status: string | null
  iteration: string | null
  parent: string | null
  /** The identifiers of the issues it is linked to, as the forge listed them, and why. */
  linkedItems: { ids: string[], type: ForgeLinkType }
  contacts: string[]
  projects: string[]
  /** The values of the custom fields given. */
  customFields: ForgeCustomFieldValue[]
  /** The name of the template it started from, null for none. */
  template: string | null
}

/** The form opening an issue, read when asked for. */
export interface ForgeIssueFormPayload extends ForgeIssueForm {
  /** The number the interface gave the read. */
  id: number
}

/** The end of the creation of an issue. */
export interface ForgeIssueCreatedPayload {
  /** The integration of the issues, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the creation. */
  id: number
  /** The issue created, null when the forge refused it. */
  issue: { number: number, url: string } | null
  /** Why it was not created, null when it was. */
  error: string | null
}

/** A description template of pull requests, with where the forge takes it from. */
export interface ForgePullRequestTemplate {
  name: string
  /** Where it comes from, such as `Project` or `Group Acme`, null when the forge does not tell. */
  section: string | null
  /** Its text, its variables replaced for the branches compared. */
  body: string
}

/** The fields of a new pull request offered, each when the forge, its settings and the rights of the person allow it. */
export interface ForgePullRequestFields {
  assignees: boolean
  multipleAssignees: boolean
  reviewers: boolean
  labels: boolean
  milestone: boolean
  /** Whether the source branch is deleted once merged, as offered first; null when it is not offered. */
  removeSourceBranch: boolean | null
  /** Whether the commits are squashed when merged: not offered, always, or offered checked or not. */
  squash: 'never' | 'always' | 'on' | 'off'
  /** Whether a date before which it is not merged may be set. */
  mergeAfter: boolean
}

/** What a source branch brings to a target branch: its commits and the files they change since their common ancestor. */
export interface ForgeComparison {
  /** The common ancestor of the branches, null when they have none. */
  base: string | null
  /** The last commit of the source branch. */
  head: string
  /** The commits, the oldest first. */
  commits: ForgeCommit[]
  files: ForgeFileChange[]
  /** Whether the forge gave only part of the files, from its own limit. */
  truncated: boolean
}

/** What the form opening a pull request offers for a source and a target branch. */
export interface ForgePullRequestForm {
  /** Whether the person may open a pull request in the repository. */
  canCreate: boolean
  /** The branch pull requests target unless another is chosen. */
  defaultBranch: string
  /** The source branch, null when none was chosen yet. */
  source: string | null
  /** The target branch. */
  target: string
  /** The pull request already open from the source branch to the target branch, null for none. */
  existing: { number: number, url: string } | null
  /** What the source branch brings, null when no source branch was chosen. */
  comparison: ForgeComparison | null
  templates: ForgePullRequestTemplate[]
  /** The template the description starts from, null for none. */
  defaultTemplate: string | null
  /** The title, description, labels and milestone the pull request starts with, as the forge fills them. */
  title: string
  body: string
  labels: string[]
  milestone: string | null
  /** Whether it starts as a draft. */
  draft: boolean
  fields: ForgePullRequestFields
}

/** The form opening a pull request, read when asked for. */
export interface ForgePullRequestFormPayload extends ForgePullRequestForm {
  key: string
  /** The number the interface gave the read. */
  id: number
  /** Why it could not be read, null when it was. */
  error: string | null
}

/** What a pull request is opened with. */
export interface ForgePullRequestInput {
  source: string
  target: string
  title: string
  body: string
  draft: boolean
  /** The usernames of the people assigned and asked for a review, the names of the labels, the title of the milestone. */
  assignees: string[]
  reviewers: string[]
  labels: string[]
  milestone: string | null
  removeSourceBranch: boolean
  squash: boolean
  /** The time before which it is not merged, as an ISO date and time, null for none. */
  mergeAfter: string | null
  /** The template the description started from, null for none. */
  template: string | null
}

/** The end of the creation of a pull request. */
export interface ForgePullRequestCreatedPayload {
  /** The integration of the pull requests, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the creation. */
  id: number
  /** The pull request opened, null when the forge refused it. */
  pullRequest: { number: number, url: string } | null
  /** What the forge refused to set once the pull request was opened, set again by opening it with its number. */
  failures: string[]
  /** Why it was not opened, null when it was. */
  error: string | null
}

/** The branch a pull request resolving an issue is opened from, made or found when asked for. */
export interface ForgeIssueBranchPayload {
  /** The integration of the issues, `<section>[/<project>]/<slug>`. */
  key: string
  /** The number the interface gave the request. */
  id: number
  /** The name of the branch, null when there is none. */
  branch: string | null
  /** Whether the branch was created now rather than found. */
  created: boolean
  /** Why there is no branch, null when there is one. */
  error: string | null
}

/** A comment of an item of a forge. */
export interface ForgeNote {
  /** Its identifier for the forge, given back to change it. */
  id: string
  author: ForgeUser | null
  /** Its text, as the forge renders it in HTML. */
  html: string
  /** Its text, in Markdown. */
  body: string
  /** When it was written, in ISO format. */
  createdAt: string
  /** Its last change since it was written, null when it never changed. */
  edited: ForgeNoteEdit | null
  /** Whether only the members of the project see it. */
  internal: boolean
  reactions: ForgeReaction[]
  /** Whether it is hidden and why, the reason null when the forge gives none the devtool knows; null when shown. */
  hidden: { reason: ForgeHideReason | null } | null
  /** Whether the person may hide it. */
  canHide: boolean
  /** Whether the person may show it again once hidden. */
  canUnhide: boolean
  /** Whether the person may change it. */
  canEdit: boolean
  /** Whether the person may delete it. */
  canDelete: boolean
  /** Whether the person may give a reaction to it, or take one back. */
  canReact: boolean
  /** What its author is to the project, such as Owner or Maintainer, null when the forge does not tell. */
  role: string | null
  /** Its address on the forge, null when unknown. */
  url: string | null
  /** Whether it waits in the review of the person, which no one else sees until it is submitted. */
  pending: boolean
  /** The changes of the code it suggests, in the order of its text; none when the forge draws them itself or keeps none. */
  suggestions: ForgeSuggestion[]
}

/** A comment of the review of the person waiting to be submitted. */
export interface ForgePendingComment {
  /** Its identifier for the forge, given back to change it or delete it. */
  id: string
  /** The person writing it, null when unknown. */
  author: ForgeUser | null
  body: string
  /** The file it is about, null for a comment about the item. */
  path: string | null
  /** Whether it is about the whole file rather than some of its lines. */
  file: boolean
  /** The last line it is about, null for the whole file, the item, or a line the forge no longer places. */
  line: number | null
  /** Whether the line is one removed or one of the new code, null when the forge does not tell. */
  side: 'old' | 'new' | null
  /** Whether it replies to a discussion rather than starting one. */
  reply: boolean
  /** The discussion it replies to when the forge lists it apart from that discussion, null otherwise. */
  discussionId: string | null
}

/** A change of the code a comment suggests, which the forge applies to the branch when asked. */
export interface ForgeSuggestion {
  /** Its identifier for the forge, given back to apply it. */
  id: string
  /** The lines it replaces. */
  from: string
  /** The lines it puts in their place. */
  to: string
  /** Whether it was applied. */
  applied: boolean
  /** Whether the person may apply it now. */
  appliable: boolean
}

/** Where a discussion about the code of a pull request is. */
export interface ForgeCodePosition {
  path: string
  /** Whether it is about the whole file rather than some of its lines. */
  file: boolean
  /** The last line commented, null for the whole file or when the forge no longer places it. */
  line: number | null
  /** The first line commented, null for a single line. */
  startLine: number | null
  /** Whether the lines are those removed or those of the new code. */
  side: 'old' | 'new'
  /** Whether the code changed since, the discussion then being about an older version. */
  outdated: boolean
  /** The lines of the change up to the line commented, in the unified diff format, null when the forge gives none. */
  diffHunk: string | null
}

/** A discussion of an item of a forge: its first comment and the replies. */
export interface ForgeDiscussion {
  /** Its identifier for the forge, given back to reply to it or resolve it. */
  id: string
  notes: ForgeNote[]
  /** Whether it may be resolved. */
  resolvable: boolean
  resolved: boolean
  resolvedBy: ForgeUser | null
  /** Whether the person may reply to it. */
  canReply: boolean
  /** Whether the person may resolve it, or open it again. */
  canResolve: boolean
  /** Where it is in the code, null for a discussion about the item. */
  position: ForgeCodePosition | null
}

/** Something that happened to an item of a forge, in its timeline. */
export type ForgeTimelineEvent = {
  /** Who did it, null when unknown. */
  actor: ForgeUser | null
  /** When it happened, in ISO format. */
  createdAt: string
} & (
  | { type: 'discussion', discussion: ForgeDiscussion }
  | { type: 'review', state: ForgeReviewState, note: ForgeNote | null, discussions: ForgeDiscussion[] }
  | { type: 'commit', sha: string, message: string }
  | { type: 'event', kind: ForgeEventKind, html: string, label: ForgeLabel | null }
)

/** The timeline of an item of a forge, read when asked for. */
export interface ForgeTimelinePayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  number: number
  /** What happened, the oldest first. */
  events: ForgeTimelineEvent[]
  /** Whether the events come before those already sent, rather than replacing them. */
  previous: boolean
  /** Where the events before these start, to read them, null when there is none. */
  before: string | null
  /** About how many events come before these. */
  remaining: number
  /** The address of each file of the forge the events hold, by the path of the forge, served by the devtool. */
  media: Record<string, string>
  /** Why it could not be read. */
  error: string | null
}

/** A part of the timeline of an item: the last events, or every event before a place. */
export type ForgeTimelinePage = { last: number } | { before: string }

/** What the devtool keeps about an item of a forge that the forge itself does not keep, read when asked for. */
export interface ForgeLocalPayload {
  /** The integration, `<section>[/<project>]/<slug>`. */
  key: string
  number: number
  /** The texts being written about the item, by the place they are written in. */
  drafts: Record<string, string>
  /** The fingerprint of the changes of each file marked viewed, by path, for a forge that keeps no such mark. */
  viewed: Record<string, string>
  /** Why it could not be read or kept. */
  error: string | null
}

/** The events of a part of a timeline, and what comes before them. */
export interface ForgeTimelinePart {
  /** What happened, the oldest first. */
  events: ForgeTimelineEvent[]
  /** Where the events before these start, null when there is none. */
  before: string | null
  /** About how many events come before these. */
  remaining: number
}

/** A reference to something of a directory the sidebar offers in one click. */
export interface DirectoryShortcut {
  type: 'integration' | 'command' | 'files' | 'service'
  /** Slug of the integration, command, folder of files or service. */
  slug: string
  /** For a service, the index of the host opened. */
  index: number
}

/** What a directory does by default, a command being its main command. */
export interface DirectoryDefaultAction {
  shortcut: DirectoryShortcut
  /** `icon`: from its button in the row of the directory; `row`: on a click on the row itself; `row-icon`: both. */
  trigger: 'icon' | 'row' | 'row-icon'
  /** The icon of its button: an Iconify name, `own` for the icon of its integration, null for the icon of its type. */
  icon: string | null
}

export interface DirectoryLoadBalancerRule {
  slug: string
  hosts: string[]
  /** Where requests are sent, as http(s) URLs, shared in turn. */
  targets: string[]
  tls: boolean
  path: string | null
  prefix: string | null
  pathNot: string | null
  preserveHost: boolean
  access: HostAccess
  /** For a service of the sections themselves: the worktree serving each of its shared hosts, by host in lower case, a host left out served by the service itself. */
  servedBy: Record<string, string>
  /** For a service of a worktree: its hosts the sections themselves serve too, routed to it only while it serves them. */
  sharedHosts: string[]
  /** Display settings, such as its icon. */
  meta?: unknown
}

/** A command of a directory: one the configuration declares, or an executable of a folder of scripts. */
export interface DirectoryExtra {
  slug: string
  name: string
  /** Its arguments, the inputs among them replaced by what is typed when it starts. */
  args: CommandArg[]
  detached: boolean
  /** Whether the command runs in the background, its questions answered in a dialog. */
  prompt: boolean
  /** Where its inputs are asked. */
  form: CommandForm
  /** Whether the server skips it or answers its questions on its own, as the configuration declares. */
  automated: boolean
  /** Whether the start button of its section starts it. */
  startWithSection: boolean
  notifications: boolean
  env: Record<string, string>
  shell: string | null
  killSignal: string | null
  /** What the heading comment of a script tells, null for a command of the configuration. */
  script: ScriptDescription | null
  /** What agents may do with the command and its terminals. */
  mcp: McpRules
  mcpTarget: McpTarget
  meta?: unknown
}

/** What the comment heading a script tells about it. */
export interface ScriptDescription {
  /** Its first paragraph. */
  summary: string | null
  /** Its usage lines. */
  usage: string | null
}

/** An argument typed when a command starts: one value among choices, a flag, or free text split like a shell does. */
export interface CommandInput {
  name: string
  kind: 'choice' | 'flag' | 'text'
  /** The values of a choice. */
  choices: CommandChoice[]
  /** How a choice is picked. */
  display: 'buttons' | 'dropdown'
  /** Whether a choice may be left out. */
  optional: boolean
  /** The value given before anything is typed, null for none. */
  default: CommandInputValue | null
}

/** A value of a choice and the text shown for it. */
export interface CommandChoice {
  label: string
  value: string
}

/**
 * Where the inputs of a command are asked when it starts: in a dialog, in its row of the page of its
 * directory unfolded on click or from the start, or on its own page.
 */
export type CommandForm = 'dialog' | 'inline' | 'inlineExpanded' | 'page'

/** An argument of a command: a fixed value, or an input typed when it starts. */
export type CommandArg = string | CommandInput

/** The value typed for an input: the value of a choice or a text, whether a flag is set. */
export type CommandInputValue = string | boolean

/** What the configuration declares about one script. */
export interface ScriptSettings {
  /** Whether the script runs in the background, null to follow its folder. */
  prompt: boolean | null
  /** Its arguments after its path, null for one free text input. */
  args: CommandArg[] | null
  /** Where its inputs are asked, null to follow its folder. */
  form: CommandForm | null
  /** What agents may do with the script. */
  mcp: McpRules
  mcpTarget: McpTarget
}

/** A folder whose executables a directory offers as scripts. */
export interface DirectoryScripts {
  /** Absolute path of the folder. */
  path: string
  /** Whether its scripts run in the background, their questions answered in a dialog. */
  prompt: boolean
  /** Where the inputs of its scripts are asked. */
  form: CommandForm
  /** Glob patterns of the file names offered, null for every executable. */
  only: string[] | null
  /** Settings of some scripts, by file name. */
  scripts: Record<string, ScriptSettings>
  /** What agents may do with its scripts. */
  mcp: McpRules
  mcpTarget: McpTarget
}

/** What a folder of files holds: any files, or one agent skill per folder. */
export type DirectoryFilesType = 'files' | 'agentSkills'

/** A folder of editable files declared by a directory. */
export interface DirectoryFiles {
  slug: string
  name: string
  type: DirectoryFilesType
  /** Absolute path of the folder. */
  path: string
  /** Extras of the directory offered next to the files. */
  commands: string[]
  /** The extra of the directory bringing the folder back when it is missing, null when there is none. */
  restore: string | null
  /** What agents may do with the files. */
  mcp: McpRules
  mcpTarget: McpTarget
  /** For agent skills, the globs of the skill folders served to the agents, null to serve none. */
  mcpSkills: string[] | null
  /** Whether the files and folders whose name starts with a dot are shown, `.git` never being. */
  showHidden: boolean
  /** Glob patterns of the files shown, relative to the folder, null to show every file. */
  include: string[] | null
  /** Glob patterns of the files and folders hidden with everything they hold, relative to the folder. */
  exclude: string[]
}

/** What a project takes from another one through a variable: its folder, one of its ports or the hosts of one of its services. */
export type DependencyKind = 'dir' | 'port' | 'service'

/** A value a project takes from another one through the variables of its settings, and the copy it comes from. */
export interface DirectoryDependency {
  /** Names it, `<project>:dir`, `<project>:port:<name>` or `<project>:service:<service>`. */
  key: string
  /** The slug of the project it comes from. */
  project: string
  kind: DependencyKind
  /** The port or service, null for the folder. */
  name: string | null
  /** What the variables give: the folder, the port or the first host of the service. */
  value: string
  /** The worktree whose copy of the project gives it, null for the project in the sections themselves. */
  from: string | null
  /** Whether it was chosen, rather than given by the copy in the same worktree, or the sections themselves without one. */
  chosen: boolean
  /** The worktrees holding a copy of the project, by name; the sections themselves can always give it. */
  worktrees: string[]
  /** The worktree chosen when it holds no copy of the project anymore, by name or folder, the default then giving it. */
  unavailable: string | null
}

/** The copy of its project a dependency of a directory is to come from. */
export interface DependencySource {
  /** The key of the dependency, as the directory lists it. */
  dependency: string
  /** The name of the worktree whose copy gives it, null for the project in the sections themselves. */
  worktree: string | null
  /** When given, the folder the worktree was allowed with, the change being refused once its name names another folder. */
  folder?: string
}

export interface DirectoryDefinition {
  slug: string
  name: string
  description?: string | null
  path: string
  /** The ports of the directory, by name, as its variables `%{ADT:PORT:<name>}` give them. */
  ports: Record<string, number>
  /** The git repository whose worktrees hold copies of the directory, its folder shared by every worktree; null when none does. */
  repository: string | null
  loadBalancer: Record<string, DirectoryLoadBalancerRule>
  /** The values its settings take from other projects, in the order they are named. */
  dependencies: DirectoryDependency[]
  /** Arguments of the default command, its inputs included, null when the directory has none. */
  args: CommandArg[] | null
  extras: Record<string, DirectoryExtra>
  /** The folders whose executables are offered as scripts. */
  scripts: DirectoryScripts[]
  files: Record<string, DirectoryFiles>
  /** What the directory does by default, null when it declares nothing. */
  defaultAction: DirectoryDefaultAction | null
  /** The integrations of the directory, in the order of the configuration. */
  integrations: IntegrationDefinition[]
  /** Shown as icons in the row of the directory, in order. */
  icons: DirectoryShortcut[]
  /** Shown as rows under the row of the directory, in order. */
  lines: DirectoryShortcut[]
  notifications: boolean
  env: Record<string, string>
  shell: string | null
  killSignal: string | null
  /** Whether the folder of the directory is missing, the directory then offering only its restore. */
  missing: boolean
  restore: ProjectRestore | null
  /** What agents may do in the directory, `adt.mcp.default` refined by its section and itself. */
  mcp: McpRules
  mcpTarget: McpTarget
  /** The rule of running its restore, a command of the configuration. */
  restoreRule: McpRule
  /** Whether the Git page reads the repository of its folder with git, its own setting else the one of its section. */
  git: boolean
  /** Whether the list of the Git page shows that repository, its own setting else the one of its section, null for none. */
  gitList: boolean | null
  meta?: unknown
}

/** The command bringing back the folder of a project when it is missing, such as a clone of its repository. */
export interface ProjectRestore {
  name: string
  /** Its arguments, `%{ADT:PATH}` standing for the missing folder. */
  args: string[]
}

export interface ProjectDefinition {
  slug: string
  name: string
  description?: string | null
  path: string
  directories: Record<string, DirectoryDefinition>
  notifications: boolean
  /** Whether the folder of the project is missing, the project then having no directory. */
  missing: boolean
  restore: ProjectRestore | null
  /** What agents may do in the project, `adt.mcp.default` refined by itself. */
  mcp: McpRules
  mcpTarget: McpTarget
  /** The rule of running its restore, a command of the configuration. */
  restoreRule: McpRule
  /** The integrations of the project itself, in the order of the configuration. */
  integrations: IntegrationDefinition[]
  /** Shown as icons in the header of the project, in order. */
  icons: DirectoryShortcut[]
  /** Shown as rows under the header of the project, in order. */
  lines: DirectoryShortcut[]
  /** How its rows and directories are ordered. */
  sort: SortMode
  /** Its rows and directories in the order chosen by hand: a directory by its slug, a row by its shortcut. */
  order: string[]
  /** Its rows and directories in the order shown, named like in `order`. */
  content: string[]
  /** Whether the sidebar lets it fold. */
  collapsible: boolean
  /** The git worktree it is a copy of the section in, null for the section itself. */
  worktree: WorktreeDefinition | null
  /** Whether the Git page reads the repositories of its projects with git, unless a project says otherwise. */
  git: boolean
  /** Whether the list of the Git page shows the repositories of its projects, unless a project says otherwise, null for none. */
  gitList: boolean | null
  meta?: unknown
}

/** The local files of a worktree copied from the working tree of the sections themselves, listed or once copied. */
export interface WorktreeFilesPayload {
  /** The copy of a section in the worktree. */
  section: string
  /** The working tree the files come from, empty when the section is not the copy of one in a worktree. */
  source: string
  /** The worktree the files go to, empty when the section is not the copy of one in a worktree. */
  worktree: string
  /** Files missing from the worktree, relative to its root. */
  missing: string[]
  /** Files the worktree already holds, never written over. */
  present: string[]
  /** Files copied. */
  copied: string[]
  /** Files that could not be copied, with the reason. */
  failed: { path: string, error: string }[]
  /** Why nothing could be listed or copied, null when the files were. */
  error: string | null
}

/** What removing a worktree would lose and stop, or what removing it did. */
export interface WorktreeRemovalPayload {
  /** The copy of a section in the worktree. */
  section: string
  /** The folder of the worktree. */
  path: string
  /** The branch kept once the worktree is removed, empty for a detached HEAD. */
  branch: string
  /** The files changed, added, removed or not tracked, lost once the worktree is removed. */
  changes: { status: string, path: string }[]
  /** How many files or folders git ignores in it, removed with it. */
  ignored: number
  /** Changes as soon as one of those files or folders does, telling the worktree still holds what was shown. */
  fingerprint: string
  /** The commands running in it, stopped before it is removed. */
  running: string[]
  /** Whether what it holds could be read and nothing keeps it, its removal then being confirmable as shown. */
  removable: boolean
  /** Whether the worktree was removed. */
  removed: boolean
  /** Why it could not be read or removed, null when it could. */
  error: string | null
}

/** Who serves shared hosts of a service once a change of the worktree serving them was made. */
export interface WorktreeServing {
  /** Whether the load balancer of the devtool applied the configuration; false when one running apart applies it. */
  applied: boolean
  /** The worktree the configuration applied serves each host changed from, by host in lower case, null for the section itself; another change can show. */
  servedBy: Record<string, string | null>
}

/** The local files someone allowed to copy to a worktree, with the folders shown when they were allowed. */
export interface WorktreeFilesApproval {
  /** The files, relative to the root of the worktree. */
  files: readonly string[]
  /** The working tree they come from. */
  source: string
  /** The worktree they go to. */
  worktree: string
}

/** A copy of a section in a git worktree of a repository, holding the directories of the section in that repository. */
export interface WorktreeDefinition {
  /** The name of the worktree, a host label drawn from its folder. */
  name: string
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
  /** The folder of the worktree. */
  path: string
  /** The repository, its folder shared by every worktree. */
  repository: string
  /** The slug of the section it is a copy of. */
  base: string
  /** The working tree of the repository the section itself is in, which local files are copied from. */
  source: string
  /** Patterns of the local files copied from it, relative to the root of the repository. */
  copy: string[]
}

export interface RuntimeConfig {
  adt: AdtDefinition
  loadBalancers: Record<string, LoadBalancerCertificate>
  passthrough: PassthroughRule[]
  /** The local DNS, null when no record is declared. */
  dns: DnsDefinition | null
  /** The integrations, in the order of the configuration. */
  integrations: IntegrationDefinition[]
  projects: Record<string, ProjectDefinition>
  warnings: string[]
}

/** How the load balancer of the devtool is reached. */
export interface LoadBalancerAddress {
  port: number
  /** Whether it serves HTTPS, which it does once a certificate is declared, plain HTTP otherwise. */
  secure: boolean
}

export interface ClientConfigPayload {
  version: string
  /** The identifier of the devtool, such as the name of its MCP server. */
  name: string
  /** The name shown to people. */
  displayName: string
  warnings: string[]
  loadBalancers: string[]
  /** How the load balancer serving the hosts of the projects is reached. */
  loadBalancer: LoadBalancerAddress
  integrations: IntegrationDefinition[]
  projects: Record<string, ProjectDefinition>
  sidebar: SidebarSettings
  /** The blocks of the home page, in the order shown. */
  home: HomeBlock[]
  /** How the repositories of the Git page are ordered and grouped, and where `adt.git` is declared. */
  git: GitOrdering & { target: McpTarget }
  /** The AI agents the interface starts. */
  agents: AgentDefinition[]
  terminals: TerminalSettings
  editor: EditorSettings
  /** The palettes of colors offered. */
  appearance: AppearanceSettings
  /** The MCP server and its rules, those of the certificates by name. */
  mcp: McpSettings & {
    port: number
    certificatesByName: Record<string, { rules: McpRules, target: McpTarget }>
    /** Where the settings of `adt.mcp` and `environment.mcp` are written. */
    targets: Record<McpSettingName, McpTarget>
    /** The personal override changes are written to by default, null when the server loads none. */
    localFile: string | null
  }
}

export interface StreamOutputLine {
  date: number
  type: 'stdout' | 'stderr' | 'stdin' | 'info'
  content: string
  /** The columns of the terminal the output was written for. */
  cols: number
  /** The rows of the terminal the output was written for. */
  rows: number
}

/**
 * How the configuration changed the command of a terminal since it was taken: `values` when it gives other
 * arguments, environment or automation, which the next start or restart takes; `inputs` when the inputs of the
 * command changed too, the values typed no longer fitting them, so that it must be started again from its project.
 */
export type StreamOutdated = 'values' | 'inputs'

export interface StreamUpdatePayload {
  slug: string
  projectSlug: string | null
  directorySlug: string | null
  primary: boolean
  name: string
  /** Identifies the stream for the interface that started it. */
  tag: string | null
  /** The agent that started the stream, null when a person did. */
  origin: string | null
  /** The command of the directory the stream runs, null for any other command. */
  command: string | null
  args: string[]
  env: Record<string, string>
  shell: string | null
  killSignal: string | null
  cwd: string
  notifications: boolean
  creationDate: number
  runningDate: number | null
  runningArgs: string[] | null
  /** How the configuration changed the command since it was taken, null when it did not. */
  outdated: StreamOutdated | null
  stoppedDate: number | null
  exitCode: number | null
  /** The port the command could not use because other processes hold it, null when none. */
  portConflict: PortConflict | null
}

/** A process listening on a port. */
export interface PortOwner {
  pid: number
  command: string
}

/** A port a command could not use, and the processes holding it. */
export interface PortConflict {
  port: number
  owners: PortOwner[]
}

/** What to do about a port conflict: stop its holders, also running the command again, or leave it. */
export type PortConflictAction = 'kill' | 'killAndRestart' | 'dismiss'

/** Sign-in state of the developer with the identity provider of the configuration. */
export interface AuthSessionPayload {
  /** Whether the configuration declares an identity provider. */
  configured: boolean
  /** Name shown for the identity provider, null when the configuration gives none. */
  providerName: string | null
  signedIn: boolean
  user: {
    name: string | null
    username: string | null
    email: string | null
    groups: string[]
  } | null
  /** Sign-in address to open while a sign-in started from the interface waits for the identity provider. */
  pendingLoginUrl: string | null
  /** Why the last sign-in started from the interface failed. */
  error: string | null
}

/** Size and last change of a copy of an environment item, the date in ISO format. */
export interface EnvironmentCopyPayload {
  /** Its size in bytes, null when its backend does not give it. */
  size: number | null
  updatedAt: string
  /** For the copy of a backend, what changes whenever it is written; null for a local copy. */
  version: string | null
}

/** An item of the development environment with its local copy and its copy on its backend. */
export interface EnvironmentItemPayload {
  path: string
  kind: 'file' | 'database' | 'bucket' | 'redis'
  /** The name of the group the item is listed in. */
  section: string
  /** The name of the backend storing the item, null when the environment declares none. */
  backend: string | null
  /** Whether the file is encrypted before it reaches its backend. */
  encrypted: boolean
  engine: string | null
  container: string | null
  /** The database of the container a database item names, null for the default one of its image or another kind of item. */
  database: string | null
  bucket: string | null
  /** Whether some tables or key groups of the item can be pulled, or pushed, alone. */
  parts: { pull: boolean, push: boolean }
  /** Whether the groups of the developer let them pull and push the item. */
  allowed: { pull: boolean, push: boolean }
  /** The Redis server and database number, without credentials. */
  redis: string | null
  /** Whether the item is a configuration file whose keys can be pulled or pushed one by one. */
  keyed: boolean
  local: EnvironmentCopyPayload | null
  /** The copy of the backend, null when there is none, "unknown" when the backend could not list its files. */
  remote: EnvironmentCopyPayload | null | 'unknown'
  /**
   * Dates of both copies, in ISO format, and the version of the copy of the backend, null when it
   * gives none, when a pull or a push last made them equal.
   */
  synced: { localUpdatedAt: string, remoteUpdatedAt: string, remoteVersion: string | null } | null
  /** What the local copy of a PEM file holds, null for any other item. */
  pem: EnvironmentPemPayload | null
}

/** A certificate, with the end of its validity in ISO format, or a private key. */
export type EnvironmentPemPayload = { kind: 'certificate', expiresAt: string } | { kind: 'privateKey' }

/** A value of a key of a configuration file in one copy of it. */
export interface EnvironmentKeyValuePayload {
  present: boolean
  value: unknown
}

/** A key whose value differs between the local and CDN copies of a configuration file. */
export interface EnvironmentKeyPayload {
  path: string[]
  local: EnvironmentKeyValuePayload
  remote: EnvironmentKeyValuePayload
}

/** Keys differing between the local and CDN copies of a configuration file. */
export interface EnvironmentKeysPayload {
  path: string
  entries: EnvironmentKeyPayload[]
  error: string | null
}

/** The copy whose value a key of a configuration file takes. */
export interface EnvironmentKeyChoicePayload {
  path: string[]
  side: 'local' | 'remote'
}

/** Progress of one item of a pull or a push. */
export interface EnvironmentStepPayload {
  target: string
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed'
  detail: string | null
  /** The bytes the backend moved and the size of the file, null when it does not know it, while the item is transferred. */
  progress: { done: number, total: number | null } | null
}

/**
 * What a run does to each of its items: pull or push it, restore its local data from its local copy,
 * or remove that copy.
 */
export type EnvironmentAction = 'pull' | 'push' | 'restore' | 'remove'

/** A run over environment items, running or finished. */
export interface EnvironmentRunPayload {
  /** Identifies the run, so that a request about it never reaches another one. */
  id: string
  action: EnvironmentAction
  steps: EnvironmentStepPayload[]
  finished: boolean
}

/** A backend of the development environment. */
export interface EnvironmentBackendPayload {
  name: string
  /** Its kind: cdn, s3, sftp, git or scripts. */
  type: string
  /** Whether items naming no backend use it. */
  default: boolean
  /** Whether it encrypts every file it stores. */
  encrypted: boolean
}

/** State of the development environment. */
export interface EnvironmentPayload {
  /** Whether the configuration declares an environment with at least one backend. */
  configured: boolean
  /** The backends of the environment, in their declaration order. */
  backends: EnvironmentBackendPayload[]
  items: EnvironmentItemPayload[]
  /** Why the copies of a backend are unknown, by backend, or why the environment could not be read. */
  error: string | null
  /** Whether the items are being described again, their copies on the backends listed again. */
  refreshing: boolean
  run: EnvironmentRunPayload | null
  /** Identifies the environment and sign-in settings the items were described from, changing only when they change. */
  revision: number
}

/** A secret the server asks the developer to type, such as the password of encrypted files. */
export interface SecretRequestPayload {
  id: string
  /** What the secret unlocks. */
  label: string
}

/** Where an entry of the bootstrap stands: `unknown` when its check could not tell. */
export type BootstrapStatus = 'unchecked' | 'done' | 'unknown' | 'todo' | 'running'

/** An entry of the bootstrap: an action a machine may need, and what its check said last. */
export interface BootstrapTaskPayload {
  slug: string
  name: string
  /** The command of the configuration it runs, null when it runs a command line of its own. */
  command: { projectSlug: string, directorySlug: string, slug: string } | null
  status: BootstrapStatus
  /** Why its action is needed or could not start, empty when neither is known. */
  reason: string
  /** Why its last check could not tell, null when it could. */
  failure: string | null
  /** Whether its check is in progress. */
  checking: boolean
  /** When its check last ended, null before it does. */
  checkedAt: number | null
  /** Whether the developer put it off until its next check. */
  postponed: boolean
  /** Whether the developer waits for the action being run: they asked for it, or answer it in a dialog. */
  attended: boolean
  /** Identifies the command whose questions are answered in a dialog, null when it runs in a terminal or does not run. */
  tag: string | null
}

/** Tables of the local database of an environment item, or key groups of its local Redis database. */
export interface EnvironmentTablesPayload {
  path: string
  tables: string[]
  error: string | null
}

/** A file or folder of a file space, its path relative to the root. */
export interface FileEntryPayload {
  path: string
  kind: 'file' | 'directory'
}

/** The files of a file space. */
export interface FileTreePayload {
  space: string
  /** Absolute path of the root of the space. */
  root: string
  /** Whether the root exists. */
  exists: boolean
  /** Whether files and folders can be created, renamed and removed. */
  editable: boolean
  entries: FileEntryPayload[]
  /** The skills of a folder of agent skills, one per folder at its root, null for any other folder. */
  agentSkills: AgentSkillSummary[] | null
  /** Why the files could not be listed or changed. */
  error: string | null
}

/** An agent skill of a folder of agent skills. */
export interface AgentSkillSummary {
  /** Its folder, at the root of the space. */
  folder: string
  /** Its name, null when its header gives none. */
  name: string | null
  /** Its description, null when its header gives none. */
  description: string | null
  /** What does not follow the format of agent skills. */
  problems: string[]
}

/** A file of a file space, as it stands on disk. */
export interface FilePayload {
  space: string
  path: string
  /** Text content, null when the file does not exist or is binary. */
  content: string | null
  /** Whether the file holds binary data, never sent. */
  binary: boolean
  /** Last change of the file, in ISO format, null when it does not exist. */
  updatedAt: string | null
  /** Whether the file was just replaced by a write. */
  saved: boolean
  /** Whether a write was refused because the file changed since it was read. */
  conflict: boolean
  /** Why the file could not be read or written. */
  error: string | null
}

export interface WsPayloadMap {
  config: ClientConfigPayload
  fileTree: FileTreePayload
  file: FilePayload
  authSession: AuthSessionPayload
  environment: EnvironmentPayload
  secretRequest: SecretRequestPayload
  secretDone: { id: string }
  bootstrap: BootstrapTaskPayload[]
  certificates: CertificatePayload[]
  forgeItems: ForgeItemsPayload[]
  forgeList: ForgeListPayload
  forgeOptions: ForgeOptionsPayload
  forgeItem: ForgeItemPayload
  forgeAction: ForgeActionPayload
  forgePipelines: ForgePipelinesPayload
  forgeWorkflows: ForgeWorkflowsPayload
  forgeJobLog: ForgeJobLogPayload
  forgeMarkdown: ForgeMarkdownPayload
  forgeUpload: ForgeUploadPayload
  forgeTimeline: ForgeTimelinePayload
  worktreeFiles: WorktreeFilesPayload
  worktreeRemoval: WorktreeRemovalPayload
  forgeChanges: ForgeChangesPayload
  forgeDiff: ForgeDiffPayload
  forgeLocal: ForgeLocalPayload
  gitRepositories: GitRepositoriesPayload
  gitBranches: GitBranchesPayload
  gitBranchList: GitBranchListPayload
  gitBranchLost: GitBranchLostPayload
  gitStashList: GitStashListPayload
  gitStashFiles: GitStashFilesPayload
  gitBlame: GitBlamePayload
  gitConflict: GitConflictPayload
  gitConflictPrompt: GitConflictPromptPayload
  gitAuthors: GitAuthorsPayload
  gitAvatars: GitAvatarsPayload
  gitReflog: GitReflogPayload
  gitDiff: GitDiffPayload
  gitCommitFiles: GitCommitFilesPayload
  gitFileHistory: GitFileHistoryPayload
  gitSync: GitSyncPayload
  gitTree: GitTreePayload
  gitTreeOrder: GitTreeOrderPayload
  gitResult: GitResultPayload
  environmentTables: EnvironmentTablesPayload
  environmentKeys: EnvironmentKeysPayload
  streamUpdate: StreamUpdatePayload
  streamOutput: {
    slug: string
    output: StreamOutputLine[]
    /** Whether the output starts the whole output kept, replacing what the interface shows. */
    initial: boolean
    /** Whether more of the whole output kept follows in the next messages, the output after it following the command. */
    more: boolean
    /** The subscription the output is sent for, given back when acknowledging it. */
    subscription: number
  }
  /** Tells an interface not following a terminal that it wrote output, with its text when it is an error. */
  streamActivity: {
    slug: string
    stderr: string | null
  }
  streamRedirect: {
    streamSlug: string
  }
  streamRemove: {
    slug: string
  }
  mcpState: McpStatePayload
  mcpHistory: {
    entries: McpHistoryEntry[]
    /** Whether the entries replace the whole history rather than follow it. */
    initial: boolean
  }
  mcpMessage: McpMessagePayload
  /** Sent once a new interface has received the whole state of the server. */
  ready: null
}

/** How a call of an agent was decided. */
export type McpDecision = 'auto' | 'once' | 'session' | 'always' | 'denied' | 'config' | 'timeout' | 'noUi' | 'cancelled'

/** Whether an agent is accepted: waiting for an answer, for its session, always, by the configuration, or refused. */
export type McpClientStatus = 'pending' | 'session' | 'always' | 'config' | 'denied'

/** What an answer to a request of an agent grants. */
export type McpAnswer = 'deny' | 'once' | 'session' | 'always'

/** A labelled value describing a call of an agent. */
export interface McpDetail {
  label: string
  value: string
  /** Whether the value is shown in a request only, never kept in the history. */
  secret?: boolean
}

/** A session of an agent connected to the MCP server. */
export interface McpSessionPayload {
  id: string
  client: string
  version: string | null
  connectedAt: number
  calls: number
  status: McpClientStatus
}

/** An agent accepted or refused by name, by the configuration or always. */
export interface McpClientPayload {
  name: string
  source: 'allow' | 'deny' | 'always'
  /** When it was accepted always, null for the configuration. */
  date: number | null
}

/** A request of an agent waiting for an answer of a person. */
export interface McpRequestPayload {
  id: string
  /** `client` asks to accept the agent itself, `permission` to let it make a call. */
  kind: 'client' | 'permission'
  session: string
  client: string
  tool: string
  action: McpAction | null
  title: string
  details: McpDetail[]
  /** Named keys the call presses in a terminal. */
  keys: string[]
  /** The command of the configuration it runs, `<section>/<project>/<slug>`, whose inputs may be changed. */
  command: string | null
  /** The values of the inputs of that command, in order. */
  inputs: CommandInputValue[] | null
  /** The content of a file before and after the call. */
  diff: { path: string, before: string, after: string } | null
  notify: boolean
  createdAt: number
  expiresAt: number
  /** Names what an answer for the session or always grants, null when only this call can be granted. */
  grantKey: string | null
  /** Whether the call may be granted for the session, and always. */
  grantable: { session: boolean, always: boolean }
}

/** A call an agent may make without asking again, for its session or always. */
export interface McpGrantPayload {
  key: string
  label: string
  scope: 'session' | 'always'
  /** The session granted, null for always. */
  session: string | null
  client: string | null
  date: number
}

/** A call made by an agent, as the history keeps it. */
export interface McpHistoryEntry {
  id: string
  date: number
  session: string
  client: string
  tool: string
  /** What the call acted on, null when nothing in particular. */
  target: string | null
  action: McpAction | null
  details: McpDetail[]
  grantKey: string | null
  grantLabel: string | null
  decision: McpDecision
  /** The setting refusing the call, for a refusal by the configuration. */
  reason: string | null
  ok: boolean
  /** The error, or a short summary of the result. */
  message: string | null
  /** The arguments of the call, the private ones left out. */
  input: McpDetail[]
  duration: number
  /** The part of the duration spent waiting for a person to answer. */
  waited: number
  /** How the agent was accepted by a person during the call, null when it was accepted before. */
  acceptance: 'session' | 'always' | null
  /** The terminal the call acted on or started. */
  terminal: string | null
}

/** The MCP server as the interfaces show it. */
export interface McpStatePayload {
  enabled: boolean
  port: number
  sessions: McpSessionPayload[]
  clients: McpClientPayload[]
  pending: McpRequestPayload[]
  grants: McpGrantPayload[]
  /** The display names the agents connected since the start gave, by name. */
  titles: Record<string, string>
}

/** A message of an agent to the person using the devtool. */
export interface McpMessagePayload {
  id: string
  client: string
  message: string
  level: 'info' | 'warning' | 'error'
  date: number
}

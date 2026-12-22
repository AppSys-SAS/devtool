import { asRecord } from './configFiles'
import type { ConfigPath } from './useConfigurator'

export type FieldType = 'text' | 'number' | 'checkbox' | 'select' | 'list' | 'args' | 'map' | 'mcp' | 'union' | 'entries' | 'items'
export type OptionValue = string | number | boolean
export type ConfigReader = (path: ConfigPath) => unknown
export type OptionsSource = (read: ConfigReader, path: ConfigPath) => readonly string[]

/**
 * Labels of the forms a union field offers, shown in this order: false, true, a list, an object with its own fields.
 */
export interface UnionForms {
  off?: string
  on?: string
  list?: string
  fields?: string
}

/**
 * Fields added to an object depending on the value of one of its keys.
 */
export interface FieldVariants {
  /** Key whose value picks the fields. */
  by: string
  /** Fields by value of that key. */
  fields: Readonly<Record<string, readonly FieldDefinition[]>>
}

/**
 * One setting of the configurator, or a group of settings for maps and lists of objects.
 */
export interface FieldDefinition {
  /** Keys from the object holding the field. */
  path: ConfigPath
  label: string
  /** How the value is edited: text by default. */
  type?: FieldType
  /** Choices of a select, or a function listing them from the configuration and the path of the field. */
  options?: readonly OptionValue[] | OptionsSource
  placeholder?: string
  hint?: string
  /** Value the devtool uses when the key is missing: writing it removes the key. */
  defaultValue?: string | number | boolean
  /** Shown under More settings. */
  advanced?: boolean
  /** List items and map values made of digits are written as numbers. */
  numbers?: boolean
  /** A list holding one item is written as the item alone. */
  single?: boolean
  /** A command line may be command:<project>/<command> instead, a command of the configuration. */
  commands?: boolean
  /** A list left without items is written as an empty list instead of removing the key. */
  keepEmptyList?: boolean
  /** Map values are read as YAML: true, 42 and [a, b] keep their types. */
  yamlValues?: boolean
  /** MCP levels: keys is offered for read and write. */
  keys?: boolean
  /** Forms of a union field. */
  forms?: UnionForms
  /** Fields of each entry, item, or of the object form of a union. */
  fields?: readonly FieldDefinition[]
  /** Fields of each entry or item depending on one of its keys. */
  variants?: FieldVariants
  /** Slug of a new entry, suffixed with a number when taken. */
  base?: string
  addLabel?: string
  /** Value of a new entry or item. */
  newValue?: (read: ConfigReader) => unknown
}

/**
 * A folding group of the configurator.
 */
export interface FieldGroup {
  title: string
  description: string
  open?: boolean
  fields: readonly FieldDefinition[]
}

export const MCP_ACTIONS = ['read', 'run', 'input', 'control', 'write'] as const

const BOOLEANS = [true, false]
const ACCESS = ['local', 'network']
const SORTS = ['config', 'name', 'manual']
const FORMS = ['dialog', 'inline', 'inlineExpanded', 'page']
type ForgeKind = 'pullRequests' | 'issues'

const SHORTCUT_KINDS = [['command', 'commands'], ['files', 'files'], ['integration', 'integrations'], ['service', 'services']] as const

/**
 * Lists the slugs of a map of the configuration.
 * @param read Reads a value of the configuration.
 * @param path Keys of the map.
 * @returns The slugs, in order.
 */
function slugsAt (read: ConfigReader, path: ConfigPath): string[] {
  return Object.keys(asRecord(read(path)))
}

/**
 * Lists the sections of the configuration.
 * @param read Reads a value of the configuration.
 * @returns The section slugs.
 */
function sectionSlugs (read: ConfigReader): string[] {
  return slugsAt(read, ['sections'])
}

/**
 * Lists the backends of the environment.
 * @param read Reads a value of the configuration.
 * @returns The backend names.
 */
function backendNames (read: ConfigReader): string[] {
  return slugsAt(read, ['environment', 'backends'])
}

/**
 * Lists the shortcuts of the project holding a `default.action` field.
 * @param read Reads a value of the configuration.
 * @param path Path of the field, inside the project.
 * @returns The command:, files:, integration: and service: shortcuts of the project.
 */
function projectShortcuts (read: ConfigReader, path: ConfigPath): string[] {
  const project = path.slice(0, -2)
  return SHORTCUT_KINDS.flatMap(([kind, key]) => slugsAt(read, [...project, key]).map(slug => `${kind}:${slug}`))
}

/**
 * Builds the fields of an encryption setting.
 * @param prefix Keys of the encryption object, empty when the fields sit in the object holding them.
 * @param advanced Whether the fields go under More settings.
 * @returns The key, password and prompt fields.
 */
function encryptionFields (prefix: readonly string[], advanced: boolean): FieldDefinition[] {
  return [
    { path: [...prefix, 'key'], label: 'Encryption key', placeholder: '{{ op://dev/env/key }}', hint: '32 bytes in base64.', advanced },
    { path: [...prefix, 'password'], label: 'Encryption password', placeholder: '{{ op://dev/env/password }}', advanced },
    { path: [...prefix, 'prompt'], label: 'Ask the password', type: 'checkbox', advanced }
  ]
}

/**
 * Builds the fields of the groups allowed to pull and push.
 * @returns One union field per direction.
 */
function transferGroupFields (): FieldDefinition[] {
  return (['pull', 'push'] as const).map((direction): FieldDefinition => ({
    path: ['groups', direction],
    label: `Who may ${direction}`,
    type: 'union',
    forms: { off: 'Nobody', list: 'Groups' },
    placeholder: 'developers',
    hint: 'Everyone when unset.',
    advanced: true
  }))
}

/**
 * Builds the fields shared by the files, databases, buckets and Redis databases of the environment.
 * @param keys Whether the agent permission offers the keys level.
 * @returns The backend, encryption, pull, groups and agent permission fields.
 */
function environmentItemFields (keys: boolean): FieldDefinition[] {
  return [
    { path: ['backend'], label: 'Backend', type: 'select', options: backendNames, hint: 'The default backend when unset.' },
    ...encryptionFields(['encryption'], true),
    { path: ['pull', 'cron'], label: 'Pull on a schedule', placeholder: '0 8 * * 1-5', advanced: true },
    { path: ['pull', 'startup'], label: 'Pull when the server starts', type: 'checkbox', advanced: true },
    ...transferGroupFields(),
    { path: ['mcp'], label: 'Agents', type: 'mcp', keys, advanced: true }
  ]
}

/**
 * Builds the colors of one mode of a palette.
 * @param mode The mode.
 * @returns Its fields, the terminal and editor colors under More settings.
 */
function paletteModeFields (mode: 'light' | 'dark'): FieldDefinition[] {
  const name = mode === 'light' ? 'Light' : 'Dark'
  return [
    { path: [mode], label: `${name} colors`, type: 'map', placeholder: 'background=#1e1e2e\nprimary=#7c3aed', hint: 'name=CSS color: background, foreground, card, primary, accent, border, sidebar...' },
    { path: [mode, 'terminal'], label: `${name} terminal colors`, type: 'map', placeholder: 'background=#11111b', hint: 'background, foreground, cursor, selection.', advanced: true },
    { path: [mode, 'terminal', 'info'], label: `${name} terminal info lines`, type: 'map', placeholder: 'foreground=#89b4fa', hint: 'background, foreground.', advanced: true },
    { path: [mode, 'terminal', 'ansi'], label: `${name} ANSI colors`, type: 'list', placeholder: '#000000\n#cd3131', hint: '16 colors: black, red... then the bright ones.', advanced: true },
    { path: [mode, 'editor'], label: `${name} editor colors`, type: 'map', placeholder: 'background=#1e1e2e', hint: 'background, foreground, selection, lineHighlight, lineHighlightStyle (fill or border), lineNumber, lineNumberActive, cursor.', advanced: true },
    { path: [mode, 'editor', 'brackets'], label: `${name} bracket colors`, type: 'list', placeholder: '#f9e2af\n#cba6f7', advanced: true },
    { path: [mode, 'editor', 'syntax'], label: `${name} syntax colors`, type: 'map', placeholder: 'keyword=#cba6f7\nstring=#a6e3a1', advanced: true },
    { path: [mode, 'editor', 'styles'], label: `${name} syntax styles`, type: 'map', placeholder: 'comment=italic', hint: 'italic, bold, underline or strikethrough.', advanced: true }
  ]
}

const ICON_FIELD: FieldDefinition = { path: ['meta', 'icon'], label: 'Icon', placeholder: 'lucide:server', advanced: true }

const AUTOMATION_FIELDS: FieldDefinition[] = [
  { path: ['opAccount'], label: '1Password account', placeholder: 'my.1password.com', advanced: true },
  { path: ['unless'], label: 'Skip when this check succeeds', type: 'args', placeholder: 'test -d node_modules', advanced: true },
  {
    path: ['answers'],
    label: 'Answers',
    type: 'items',
    addLabel: 'Add an answer',
    newValue: () => ({ match: 'continue\\?', value: 'y' }),
    fields: [
      { path: ['match'], label: 'When the output matches', placeholder: 'continue\\?' },
      { path: ['value'], label: 'Type', placeholder: 'y' }
    ],
    advanced: true
  }
]

const RESTORE_FIELDS: FieldDefinition[] = [
  { path: ['restore', 'args'], label: 'Restore command', type: 'args', placeholder: 'git clone git@example.dev:acme/api.git %{ADT:PATH}', advanced: true },
  { path: ['restore', 'name'], label: 'Restore button', defaultValue: 'Restore', advanced: true }
]

const PULL_REQUEST_CRITERIA: FieldDefinition[] = [
  { path: ['reviewer'], label: 'Review requested', type: 'select', options: BOOLEANS },
  { path: ['draft'], label: 'Draft', type: 'select', options: BOOLEANS }
]

/**
 * Builds the criteria a pull request or an issue must match.
 * @param kind The kind of item: issues have no merged state, reviewer nor draft.
 * @param inherited Whether a missing state is taken from a default action, so an explicit open is written.
 * @returns The criteria fields.
 */
function criteriaFields (kind: ForgeKind, inherited: boolean): FieldDefinition[] {
  const pullRequests = kind === 'pullRequests'
  return [
    { path: ['state'], label: 'State', type: 'list', single: true, placeholder: pullRequests ? 'open\nclosed\nmerged' : 'open\nclosed', ...inherited ? {} : { defaultValue: 'open' } },
    { path: ['labels'], label: 'Labels', type: 'list', placeholder: 'bug\nurgent' },
    { path: ['author'], label: 'Written by you', type: 'select', options: BOOLEANS },
    { path: ['assignee'], label: 'Assigned to you', type: 'select', options: BOOLEANS },
    ...pullRequests ? PULL_REQUEST_CRITERIA : []
  ]
}

/**
 * Builds a map of agent actions.
 * @param path Keys of the map.
 * @param label Title of the map.
 * @param kind The kind of item the actions run on.
 * @returns The field.
 */
function agentActionsField (path: ConfigPath, label: string, kind: ForgeKind): FieldDefinition {
  return {
    path,
    label,
    type: 'entries',
    base: kind === 'pullRequests' ? 'review' : 'analyze',
    addLabel: 'Add an action',
    hint: kind === 'pullRequests' ? 'review or fix set to true keeps the default action.' : 'analyze or fix set to true keeps the default action.',
    newValue: () => ({ name: 'New action', prompt: 'Look at this item.' }),
    fields: [
      { path: ['name'], label: 'Button', placeholder: kind === 'pullRequests' ? 'Review' : 'Analyze' },
      { path: ['prompt'], label: 'Prompt', placeholder: kind === 'pullRequests' ? 'Review %{ADT:PR_URL}' : 'Analyze %{ADT:ISSUE_URL}' },
      { path: ['icon'], label: 'Icon', placeholder: 'lucide:bot' },
      ...criteriaFields(kind, true).map(field => ({ ...field, advanced: true }))
    ]
  }
}

/**
 * Builds the fields of a pull requests or issues integration.
 * @param kind The kind of integration.
 * @returns Its agent buttons and filters.
 */
function forgeIntegrationFields (kind: ForgeKind): FieldDefinition[] {
  return [
    {
      path: ['agentActions'],
      label: 'Agent buttons',
      type: 'union',
      defaultValue: false,
      forms: { off: 'None', on: 'Default actions', fields: 'Own actions' },
      fields: [agentActionsField([], 'Agent actions', kind)]
    },
    {
      path: ['filters'],
      label: 'Filters',
      type: 'entries',
      base: 'open',
      addLabel: 'Add a filter',
      hint: 'The tabs of the list, replacing the default ones.',
      newValue: () => ({ name: 'Open' }),
      fields: [
        { path: ['name'], label: 'Tab' },
        { path: ['badge'], label: 'Count in the sidebar', type: 'checkbox' },
        ...criteriaFields(kind, false)
      ],
      advanced: true
    }
  ]
}

const INTEGRATION_VARIANTS: FieldVariants = {
  by: 'type',
  fields: {
    pullRequests: forgeIntegrationFields('pullRequests'),
    issues: forgeIntegrationFields('issues')
  }
}

const INTEGRATION_FIELDS: FieldDefinition[] = [
  { path: ['name'], label: 'Name' },
  { path: ['type'], label: 'Type', type: 'select', options: ['web', 'pullRequests', 'issues'], defaultValue: 'web' },
  { path: ['url'], label: 'URL', placeholder: 'page, or repository by default' },
  { path: ['icon'], label: 'Icon', placeholder: 'lucide:git-pull-request' },
  { path: ['embed'], label: 'Show inside the devtool', type: 'checkbox', defaultValue: true },
  { path: ['rightSidebar'], label: 'Keep the right sidebar of the project', type: 'checkbox', defaultValue: true, advanced: true },
  { path: ['provider'], label: 'Forge', type: 'select', options: ['github', 'gitlab'], hint: 'Guessed from the host when unset.', advanced: true },
  { path: ['token'], label: 'Token', placeholder: '{{ $(gh auth token) }}', advanced: true },
  { path: ['refresh'], label: 'Minutes between reads', type: 'number', defaultValue: 5, advanced: true },
  { path: ['badge'], label: 'Count in the sidebar', type: 'checkbox', defaultValue: true, advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
  ...AUTOMATION_FIELDS
]

/**
 * Builds the filters of a block of pull requests or issues of the home page.
 * @param kind The kind of item the block shows.
 * @returns The field.
 */
function homeFiltersField (kind: ForgeKind): FieldDefinition {
  return {
    path: ['filters'],
    label: 'Filters',
    type: 'entries',
    base: 'mine',
    addLabel: 'Add a filter',
    hint: kind === 'pullRequests' ? 'Those waiting for your review and yours when empty.' : 'Those assigned to you and yours when empty.',
    newValue: () => ({ name: 'Mine', author: true }),
    fields: [{ path: ['name'], label: 'Name' }, ...criteriaFields(kind, false)]
  }
}

/** The fields of the blocks of the home page showing what belongs to sections and projects. */
const HOME_PLACED_FIELDS: FieldDefinition[] = [
  { path: ['limit'], label: 'Rows shown', type: 'number', hint: 'All when unset.', advanced: true },
  { path: ['only'], label: 'Only', type: 'list', placeholder: 'section:shop\nproject:api', hint: 'Every section and project when empty.', advanced: true },
  { path: ['ignore'], label: 'Leave out', type: 'list', placeholder: 'project:storybook', advanced: true }
]

const HOME_BLOCK_VARIANTS: FieldVariants = {
  by: 'type',
  fields: {
    attention: HOME_PLACED_FIELDS,
    running: HOME_PLACED_FIELDS,
    links: [{ path: ['links'], label: 'Buttons', type: 'list', placeholder: 'integration:mailpit\ncommand:api/seed', hint: 'Every root integration when empty.' }],
    pullRequests: [homeFiltersField('pullRequests'), ...HOME_PLACED_FIELDS],
    issues: [homeFiltersField('issues'), ...HOME_PLACED_FIELDS]
  }
}

/**
 * Builds a map of integrations.
 * @param path Keys of the map.
 * @param newValue The value of a new integration.
 * @returns The field.
 */
function integrationsField (path: ConfigPath, newValue: () => unknown): FieldDefinition {
  return { path, label: 'Integrations', type: 'entries', base: 'pulls', addLabel: 'Add an integration', newValue, fields: INTEGRATION_FIELDS, variants: INTEGRATION_VARIANTS }
}

const COMMAND_FIELDS: FieldDefinition[] = [
  { path: ['name'], label: 'Name' },
  { path: ['startWithSection'], label: 'Start with the section', type: 'checkbox' },
  { path: ['args'], label: 'Command line', type: 'args', placeholder: 'pnpm dev --port 5173' },
  { path: ['env'], label: 'Environment', type: 'map', placeholder: 'NODE_ENV=development', advanced: true },
  { path: ['shell'], label: 'Shell', placeholder: '/bin/zsh', advanced: true },
  { path: ['killSignal'], label: 'Stop signal', placeholder: 'SIGTERM', hint: 'Default: that of the project.', advanced: true },
  { path: ['detached'], label: 'Run without a terminal', type: 'checkbox', advanced: true },
  { path: ['prompt'], label: 'Questions in a dialog', type: 'checkbox', advanced: true },
  { path: ['form'], label: 'Inputs asked in', type: 'select', options: FORMS, defaultValue: 'dialog', advanced: true },
  { path: ['notifications'], label: 'Notify when it ends', type: 'select', options: BOOLEANS, advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
  ICON_FIELD,
  ...AUTOMATION_FIELDS
]

const SCRIPT_FIELDS: FieldDefinition[] = [
  { path: ['path'], label: 'Folder', placeholder: 'scripts' },
  { path: ['only'], label: 'Only the files', type: 'list', placeholder: '*.sh' },
  { path: ['prompt'], label: 'Questions in a dialog', type: 'checkbox', advanced: true },
  { path: ['form'], label: 'Inputs asked in', type: 'select', options: FORMS, defaultValue: 'inline', advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
  {
    path: ['scripts'],
    label: 'Settings by file name',
    type: 'entries',
    base: 'deploy.sh',
    addLabel: 'Add a script',
    newValue: () => ({ prompt: true }),
    fields: [
      { path: ['prompt'], label: 'Questions in a dialog', type: 'select', options: BOOLEANS },
      { path: ['form'], label: 'Inputs asked in', type: 'select', options: FORMS },
      { path: ['args'], label: 'Command line', type: 'args', placeholder: './deploy.sh --dry-run' },
      { path: ['mcp'], label: 'Agents', type: 'mcp' }
    ],
    advanced: true
  }
]

const SERVICE_FIELDS: FieldDefinition[] = [
  { path: ['host'], label: 'Host', type: 'list', single: true, placeholder: 'web.example.dev' },
  { path: ['target'], label: 'Target', type: 'list', single: true, numbers: true, placeholder: '5173\nhost:port or URL', hint: 'Several share the requests in turn.' },
  { path: ['tls'], label: 'Forward as HTTPS', type: 'checkbox' },
  { path: ['access'], label: 'Access', type: 'select', options: ACCESS, defaultValue: 'local' },
  { path: ['hosts'], label: 'More hosts', type: 'list', placeholder: 'www.example.dev', advanced: true },
  { path: ['path'], label: 'Only paths starting with', placeholder: '/api', advanced: true },
  { path: ['pathNot'], label: 'Except paths starting with', placeholder: '/api/public', advanced: true },
  { path: ['prefix'], label: 'Prefix removed', placeholder: '/api', advanced: true },
  { path: ['preserveHost'], label: 'Keep the Host header', type: 'checkbox', advanced: true },
  { path: ['headers'], label: 'Headers', type: 'map', placeholder: 'X-API-Key={{ file://~/.config/api-key }}', advanced: true },
  { path: ['cookies'], label: 'Cookies', type: 'map', placeholder: 'session={{ op://dev/web/session }}', advanced: true },
  { path: ['opAccount'], label: '1Password account', placeholder: 'my.1password.com', advanced: true },
  ICON_FIELD
]

const FILES_FIELDS: FieldDefinition[] = [
  { path: ['name'], label: 'Name' },
  { path: ['path'], label: 'Folder' },
  { path: ['type'], label: 'Type', type: 'select', options: ['files', 'agentSkills'], defaultValue: 'files' },
  { path: ['showHidden'], label: 'Show hidden files', type: 'checkbox', hint: 'Names starting with a dot, .git aside.' },
  { path: ['include'], label: 'Only the files', type: 'list', placeholder: 'services/*/.env', advanced: true },
  { path: ['exclude'], label: 'Hidden files', type: 'list', placeholder: '**/node_modules\n**/*.key', advanced: true },
  {
    path: ['mcpSkills'],
    label: 'Skills served over MCP',
    type: 'union',
    defaultValue: false,
    forms: { off: 'None', on: 'All', list: 'Matching globs' },
    placeholder: 'review\ndeploy-*',
    hint: 'agentSkills only.',
    advanced: true
  },
  { path: ['restore'], label: 'Restore command', placeholder: 'slug of a command', advanced: true },
  { path: ['commands'], label: 'Commands shown', type: 'list', placeholder: 'slugs of commands', advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', keys: true, advanced: true }
]

const PROJECT_FIELDS: FieldDefinition[] = [
  { path: ['name'], label: 'Name' },
  { path: ['path'], label: 'Folder', placeholder: 'the slug', hint: 'Relative to the section folder.' },
  { path: ['description'], label: 'Description' },
  { path: ['section'], label: 'Section', type: 'select', options: sectionSlugs },
  { path: ['default', 'action'], label: 'Default action', type: 'select', options: projectShortcuts },
  { path: ['default', 'trigger'], label: 'Default action from', type: 'select', options: ['icon', 'row', 'row-icon'], defaultValue: 'icon', advanced: true },
  { path: ['default', 'icon'], label: 'Default action icon', placeholder: 'lucide:play or own', advanced: true },
  { path: ['ports'], label: 'Ports', type: 'map', numbers: true, placeholder: 'http=3000', hint: 'name=port, read by %{ADT:PORT:<name>}.', advanced: true },
  { path: ['worktrees'], label: 'Run in worktrees', type: 'checkbox', defaultValue: true, advanced: true },
  { path: ['git'], label: 'Git on its repository', type: 'select', options: BOOLEANS, hint: 'Default: the section. Without git, its pull requests and issues alone show.', advanced: true },
  { path: ['gitList'], label: 'In the list of the Git page', type: 'select', options: BOOLEANS, hint: 'Default: the section.', advanced: true },
  { path: ['env'], label: 'Environment', type: 'map', placeholder: 'NODE_ENV=development', advanced: true },
  { path: ['shell'], label: 'Shell', placeholder: '/bin/zsh', advanced: true },
  { path: ['killSignal'], label: 'Stop signal', defaultValue: 'SIGTERM', advanced: true },
  { path: ['notifications'], label: 'Notify when a command ends', type: 'select', options: BOOLEANS, advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
  { path: ['icons'], label: 'Shortcut icons', type: 'list', placeholder: 'service:web\ncommand:test', advanced: true },
  { path: ['lines'], label: 'Shortcut rows', type: 'list', placeholder: 'files:config', advanced: true },
  ...RESTORE_FIELDS,
  ICON_FIELD,
  { path: ['commands'], label: 'Commands', type: 'entries', base: 'dev', addLabel: 'Add a command', newValue: () => ({ name: 'Dev server', args: ['pnpm', 'dev'] }), fields: COMMAND_FIELDS },
  { path: ['services'], label: 'Services', type: 'entries', base: 'web', addLabel: 'Add a service', newValue: () => ({ host: 'web.example.dev', target: 5173 }), fields: SERVICE_FIELDS },
  { path: ['files'], label: 'Files', type: 'entries', base: 'config', addLabel: 'Add a folder of files', newValue: () => ({ name: 'Config', path: 'config' }), fields: FILES_FIELDS },
  integrationsField(['integrations'], () => ({ name: 'Pull requests', type: 'pullRequests' })),
  { path: ['scripts'], label: 'Scripts', type: 'items', addLabel: 'Add a folder of scripts', newValue: () => ({ path: 'scripts' }), fields: SCRIPT_FIELDS }
]

const SECTION_FIELDS: FieldDefinition[] = [
  { path: ['name'], label: 'Name' },
  { path: ['path'], label: 'Folder', placeholder: 'relative to the workspace' },
  { path: ['description'], label: 'Description' },
  {
    path: ['worktrees'],
    label: 'Git worktrees',
    type: 'union',
    forms: { off: 'Off', on: 'On', fields: 'On, copying files' },
    fields: [{ path: ['copy'], label: 'Files copied to a worktree', type: 'list', placeholder: '.env\napps/*/.env' }]
  },
  { path: ['collapsible'], label: 'Folds in the sidebar', type: 'checkbox', defaultValue: false, advanced: true },
  { path: ['git'], label: 'Git on its repositories', type: 'checkbox', defaultValue: true, hint: 'Without git, their pull requests and issues alone show.', advanced: true },
  { path: ['gitList'], label: 'In the list of the Git page', type: 'select', options: BOOLEANS, hint: 'Default: adt.git.list.', advanced: true },
  { path: ['sort'], label: 'Sort by', type: 'select', options: SORTS, advanced: true },
  { path: ['order'], label: 'Shown first', type: 'list', placeholder: 'api\nintegration:pulls', advanced: true },
  { path: ['icons'], label: 'Integration icons', type: 'list', placeholder: 'integration:pulls', advanced: true },
  { path: ['lines'], label: 'Integration rows', type: 'list', placeholder: 'integration:issues', advanced: true },
  { path: ['notifications'], label: 'Notify when a command ends', type: 'select', options: BOOLEANS, advanced: true },
  { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
  ...RESTORE_FIELDS,
  ICON_FIELD,
  integrationsField(['integrations'], () => ({ name: 'Pull requests', type: 'pullRequests' }))
]

const BACKEND_FIELDS: FieldDefinition[] = [
  { path: ['type'], label: 'Type', type: 'select', options: ['cdn', 's3', 'sftp', 'git', 'scripts'] },
  { path: ['default'], label: 'Default backend', type: 'checkbox' },
  ...encryptionFields(['encryption'], true),
  ...transferGroupFields()
]

const BACKEND_VARIANTS: FieldVariants = {
  by: 'type',
  fields: {
    cdn: [
      { path: ['url'], label: 'CDN URL', placeholder: 'https://files.example.dev' }
    ],
    s3: [
      { path: ['bucket'], label: 'Bucket', placeholder: 'acme-dev-environment' },
      { path: ['prefix'], label: 'Prefix', placeholder: 'environment/' },
      { path: ['endpoint'], label: 'Endpoint', placeholder: 'AWS when empty' },
      { path: ['region'], label: 'Region', defaultValue: 'us-east-1' },
      { path: ['accessKeyId'], label: 'Access key', placeholder: '{{ op://dev/s3/key }}' },
      { path: ['secretAccessKey'], label: 'Secret key', placeholder: '{{ op://dev/s3/secret }}' },
      { path: ['pathStyle'], label: 'Path style', type: 'checkbox' }
    ],
    sftp: [
      { path: ['host'], label: 'Host', placeholder: 'nas.example.dev' },
      { path: ['port'], label: 'Port', type: 'number', defaultValue: 22 },
      { path: ['username'], label: 'User' },
      { path: ['path'], label: 'Folder', placeholder: '/srv/environment' },
      { path: ['privateKey'], label: 'Private key file', placeholder: 'the SSH agent when empty' },
      { path: ['passphrase'], label: 'Key passphrase', placeholder: '{{ op://dev/sftp/passphrase }}', advanced: true },
      { path: ['password'], label: 'Password', placeholder: '{{ op://dev/sftp/password }}', advanced: true }
    ],
    git: [
      { path: ['url'], label: 'Repository', placeholder: 'git@example.dev:acme/environment.git' },
      { path: ['branch'], label: 'Branch', defaultValue: 'main' },
      { path: ['path'], label: 'Folder in the repository' }
    ],
    scripts: [
      { path: ['cwd'], label: 'Folder of the scripts', placeholder: 'relative to the configuration folder' },
      { path: ['list'], label: 'List command', type: 'args', placeholder: './folder.sh list' },
      { path: ['download'], label: 'Download command', type: 'args', placeholder: './folder.sh download %{ADT:PATH} %{ADT:FILE}' },
      { path: ['upload'], label: 'Upload command', type: 'args', placeholder: './folder.sh upload %{ADT:PATH} %{ADT:FILE}' },
      { path: ['remove'], label: 'Remove command', type: 'args', placeholder: './folder.sh remove %{ADT:PATH}' },
      { path: ['env'], label: 'Environment', type: 'map', placeholder: 'TOKEN={{ op://dev/env/token }}', advanced: true }
    ]
  }
}

const ARCHIVE_FORMAT: FieldDefinition = { path: ['format'], label: 'Archive format', type: 'select', options: ['devtool', 'native'], defaultValue: 'devtool', hint: 'native: the tools of the engine, a tar.gz for a bucket.' }

const MCP_LIST_LEVELS = ['allow', 'ask', 'deny']

export const CONFIG_GROUPS: readonly FieldGroup[] = [
  {
    title: 'Your machine',
    description: 'Personal settings, written to config.local.yml and never shared.',
    open: true,
    fields: [
      { path: ['workspace'], label: 'Workspace', placeholder: '~/Workspace', hint: 'Folder holding your repositories.' }
    ]
  },
  {
    title: 'Devtool',
    description: 'How the devtool names and shows itself, its ports and its terminals.',
    fields: [
      { path: ['adt', 'displayName'], label: 'Display name', defaultValue: 'AppSys Devtool' },
      { path: ['adt', 'name'], label: 'Identifier', placeholder: 'acme-devtool' },
      { path: ['adt', 'icon'], label: 'Icon file', placeholder: 'assets/icon.svg' },
      { path: ['adt', 'host'], label: 'Host of the interface', placeholder: 'devtool.example.dev' },
      { path: ['adt', 'ports', 'server'], label: 'Server port', type: 'number', defaultValue: 6730 },
      { path: ['adt', 'ports', 'loadBalancer'], label: 'Load balancer port', type: 'number', defaultValue: 6731 },
      { path: ['adt', 'notifications'], label: 'Notifications', type: 'checkbox', defaultValue: true },
      { path: ['adt', 'exposeToDesktop'], label: 'Show in desktop applications', type: 'checkbox', defaultValue: true },
      { path: ['sectionPath'], label: 'Folder of the sections', defaultValue: '.', hint: 'From the workspace, for sections without a folder.', advanced: true },
      { path: ['include'], label: 'Include files', type: 'list', placeholder: 'projects/*.yml', advanced: true },
      { path: ['adt', 'access'], label: 'Interface access', type: 'select', options: ACCESS, defaultValue: 'local', advanced: true },
      { path: ['adt', 'ports', 'public'], label: 'Public port', type: 'number', placeholder: 'the load balancer port', advanced: true },
      { path: ['adt', 'httpVersion'], label: 'HTTP version', type: 'number', defaultValue: 2, hint: '1 for HTTP/1.1 only, 2 for HTTP/2 with HTTP/1.1 for older clients.', advanced: true },
      { path: ['adt', 'cacheDir'], label: 'Cache folder', defaultValue: '~/.cache/appsys/devtool', advanced: true },
      { path: ['adt', 'shell'], label: 'Shell', placeholder: '$SHELL', advanced: true },
      { path: ['adt', 'worktrees', 'ports'], label: 'Worktree ports', defaultValue: '20000-29999', advanced: true },
      { path: ['adt', 'terminals', 'history'], label: 'Terminal history (MB)', type: 'number', defaultValue: 8, advanced: true },
      { path: ['adt', 'terminals', 'scrollback'], label: 'Terminal scrollback lines', type: 'number', defaultValue: 10000, advanced: true },
      { path: ['adt', 'terminals', 'colors'], label: 'Terminal colors', defaultValue: 'palette', hint: 'palette, black, white or palette:<slug>.', advanced: true },
      { path: ['adt', 'editor', 'colors'], label: 'Editor colors', defaultValue: 'palette', hint: 'palette, black, white or palette:<slug>.', advanced: true }
    ]
  },
  {
    title: 'Sidebar and palettes',
    description: 'What the sidebar shows, and the colors of the interface.',
    fields: [
      { path: ['adt', 'sidebar', 'sort'], label: 'Sort the sidebar by', type: 'select', options: SORTS, defaultValue: 'config' },
      { path: ['adt', 'sidebar', 'environment'], label: 'Environment link', type: 'checkbox' },
      { path: ['adt', 'sidebar', 'configs'], label: 'Configs link', type: 'checkbox' },
      { path: ['adt', 'sidebar', 'git'], label: 'Git page', type: 'checkbox', hint: 'Off: no link, and the pull requests and issues of the repositories alone.' },
      { path: ['adt', 'sidebar', 'login'], label: 'Sign-in state', type: 'checkbox' },
      { path: ['adt', 'sidebar', 'worktrees'], label: 'Worktrees in section headers', type: 'checkbox', defaultValue: true },
      { path: ['adt', 'palette'], label: 'Default palette', defaultValue: 'default' },
      { path: ['adt', 'sidebar', 'order'], label: 'Sections shown first', type: 'list', placeholder: 'acme\ntools', hint: 'With sort: manual.', advanced: true },
      { path: ['adt', 'sidebar', 'icons'], label: 'Integration icons', type: 'list', placeholder: 'integration:grafana', advanced: true },
      { path: ['adt', 'sidebar', 'lines'], label: 'Integration rows', type: 'list', placeholder: 'integration:mailpit', advanced: true },
      { path: ['adt', 'builtinPalettes'], label: 'Built-in palettes offered', type: 'list', placeholder: 'default\nnord\ndracula', hint: 'All when empty.', advanced: true },
      {
        path: ['adt', 'palettes'],
        label: 'Palettes',
        type: 'entries',
        base: 'custom',
        addLabel: 'Add a palette',
        newValue: () => ({ name: 'Custom', dark: { primary: '#7c3aed' } }),
        fields: [
          { path: ['name'], label: 'Name', placeholder: 'the slug' },
          { path: ['family'], label: 'Group', defaultValue: 'Custom' },
          ...paletteModeFields('light'),
          ...paletteModeFields('dark')
        ],
        advanced: true
      }
    ]
  },
  {
    title: 'Home page',
    description: 'The blocks of the home page, in the order shown.',
    fields: [
      {
        path: ['adt', 'home'],
        label: '',
        type: 'entries',
        base: 'running',
        addLabel: 'Add a block',
        newValue: () => ({ type: 'running' }),
        fields: [
          { path: ['type'], label: 'Shows', type: 'select', options: ['attention', 'running', 'links', 'pullRequests', 'issues'] },
          { path: ['name'], label: 'Title', hint: 'The one of its type when unset.' },
          { path: ['size'], label: 'Width', type: 'select', options: ['full', 'half'], defaultValue: 'full', hint: 'The whole page, or half of it beside the next half block.' }
        ],
        variants: HOME_BLOCK_VARIANTS
      }
    ]
  },
  {
    title: 'Git page',
    description: 'Repositories of the Git page besides those of the projects, those it hides, the prompt of the agent resolving conflicts, and the order and groups of its list.',
    fields: [
      {
        path: ['adt', 'git', 'repositories'],
        label: 'More repositories',
        type: 'items',
        addLabel: 'Add a repository',
        newValue: () => ({ path: 'docs-site' }),
        fields: [
          { path: ['path'], label: 'Folder', placeholder: 'relative to the workspace' },
          ...RESTORE_FIELDS,
          integrationsField(['integrations'], () => ({ name: 'Pull requests', type: 'pullRequests' }))
        ]
      },
      { path: ['adt', 'git', 'ignore'], label: 'Hidden repositories', type: 'list', placeholder: 'vendor/legacy', advanced: true },
      { path: ['adt', 'git', 'list'], label: 'Repositories in the list', type: 'select', options: BOOLEANS, hint: 'Default: those git is on for.', advanced: true },
      { path: ['adt', 'git', 'conflictPrompt'], label: 'Prompt of Resolve with AI', placeholder: 'Resolve the conflicts of %{ADT:FILES}', hint: '%{ADT:OPERATION}, %{ADT:BRANCH} and %{ADT:FILES} are replaced.', advanced: true },
      { path: ['adt', 'git', 'sort'], label: 'Sort the repositories by', type: 'select', options: SORTS, defaultValue: 'config', advanced: true },
      { path: ['adt', 'git', 'order'], label: 'Repositories shown first', type: 'list', placeholder: 'shop\ndocs-site', advanced: true },
      {
        path: ['adt', 'git', 'groups'],
        label: 'Groups of repositories',
        type: 'items',
        addLabel: 'Add a group',
        newValue: () => ({ name: 'Tools', repositories: [] }),
        advanced: true,
        fields: [
          { path: ['name'], label: 'Name', placeholder: 'Tools' },
          { path: ['repositories'], label: 'Repositories', type: 'list', placeholder: 'docs-site\nacme-infra' }
        ]
      }
    ]
  },
  {
    title: 'Sections',
    description: 'Groups of projects in the sidebar, usually one per repository.',
    open: true,
    fields: [
      { path: ['sections'], label: '', type: 'entries', base: 'section', addLabel: 'Add a section', newValue: () => ({ name: 'New section' }), fields: SECTION_FIELDS }
    ]
  },
  {
    title: 'Projects',
    description: 'Folders with their commands, services, files and integrations.',
    open: true,
    fields: [
      {
        path: ['projects'],
        label: '',
        type: 'entries',
        base: 'project',
        addLabel: 'Add a project',
        newValue: read => ({ name: 'New project', section: sectionSlugs(read)[0] }),
        fields: PROJECT_FIELDS
      }
    ]
  },
  {
    title: 'Bootstrap',
    description: 'What the machine of each developer needs: a check, and the action proposed when it fails.',
    fields: [
      {
        path: ['bootstrap'],
        label: '',
        type: 'entries',
        base: 'setup',
        addLabel: 'Add an entry',
        newValue: () => ({ name: 'Install the tools', action: ['./setup.sh'], check: ['./check-setup.sh'], startup: true }),
        fields: [
          { path: ['name'], label: 'Name', hint: 'The name of the command, else the slug, when unset.' },
          { path: ['action'], label: 'Action', type: 'args', commands: true, placeholder: 'command:api/setup', hint: 'command:<project>/<command> or a command line.' },
          { path: ['check'], label: 'Check', type: 'args', commands: true, placeholder: 'command:api/check-setup', hint: 'Succeeds when nothing is to be done. Same forms as the action.' },
          { path: ['startup'], label: 'Check when the devtool starts', type: 'checkbox', defaultValue: false },
          { path: ['cron'], label: 'Check on a schedule', placeholder: '0 9 * * *' },
          { path: ['confirm'], label: 'Ask before running', type: 'checkbox', defaultValue: true },
          { path: ['prompt'], label: 'In a dialog', type: 'select', options: BOOLEANS, hint: 'As the command says when unset, else in a terminal.', advanced: true },
          { path: ['path'], label: 'Folder', placeholder: '~/setup', hint: 'Of a command line: the workspace when unset.', advanced: true },
          { path: ['env'], label: 'Environment', type: 'map', placeholder: 'NO_COLOR=1', hint: 'Of a command line.', advanced: true }
        ]
      }
    ]
  },
  {
    title: 'Integrations',
    description: 'Web tools shown under Env and Configs in the sidebar.',
    fields: [
      { ...integrationsField(['integrations'], () => ({ name: 'Mailpit', url: 'https://mail.example.dev' })), label: '' }
    ]
  },
  {
    title: 'Network',
    description: 'HTTPS certificates of the load balancer, TLS passthrough and the local DNS.',
    fields: [
      {
        path: ['loadBalancers'],
        label: 'Certificates',
        type: 'entries',
        base: 'example.dev',
        addLabel: 'Add a certificate',
        newValue: () => ({ crt: 'certs/example.dev.crt', key: 'certs/example.dev.key' }),
        fields: [
          { path: ['crt'], label: 'Certificate' },
          { path: ['key'], label: 'Private key' },
          { path: ['warn'], label: 'Warn days before expiry', type: 'number', defaultValue: 30 },
          { path: ['mcp'], label: 'Agents', type: 'mcp', advanced: true },
          { path: ['acme', 'trigger'], label: 'Renewal', type: 'select', options: ['button', 'auto', 'both'], defaultValue: 'button', advanced: true },
          { path: ['acme', 'before'], label: 'Renew days before expiry', type: 'number', defaultValue: 30, advanced: true },
          { path: ['acme', 'lego'], label: 'lego options', type: 'map', yamlValues: true, placeholder: 'email=dev@example.dev\ndns=cloudflare\ndomains=[example.dev, "*.example.dev"]', hint: 'name=value; true gives the option alone, a list repeats it.', advanced: true },
          { path: ['acme', 'command'], label: 'Renewal command', type: 'args', placeholder: './renew.sh %{ADT:CRT} %{ADT:KEY}', hint: 'Instead of lego.', advanced: true },
          { path: ['acme', 'env'], label: 'Renewal environment', type: 'map', placeholder: 'CF_DNS_API_TOKEN={{ op://dev/cf/token }}', advanced: true },
          ...AUTOMATION_FIELDS.map(field => ({ ...field, path: ['acme', ...field.path], label: `Renewal: ${field.label.toLowerCase()}` }))
        ]
      },
      {
        path: ['passthrough'],
        label: 'TLS passthrough',
        type: 'items',
        addLabel: 'Add a passthrough',
        newValue: () => ({ hosts: ['tool.example.dev'], target: '127.0.0.1:8443' }),
        fields: [
          { path: ['hosts'], label: 'Hosts', type: 'list', placeholder: 'tool.example.dev\n*.tool.example.dev' },
          { path: ['target'], label: 'Target', placeholder: '127.0.0.1:8443' },
          { path: ['access'], label: 'Access', type: 'select', options: ACCESS, defaultValue: 'local' }
        ],
        advanced: true
      },
      { path: ['dns', 'enabled'], label: 'Run the DNS', type: 'checkbox', defaultValue: true, advanced: true },
      { path: ['dns', 'port'], label: 'DNS port', type: 'number', defaultValue: 53, advanced: true },
      { path: ['dns', 'upstream'], label: 'Upstream DNS', placeholder: '127.0.0.1:5353', hint: 'The system resolver when empty.', advanced: true },
      { path: ['dns', 'access'], label: 'DNS access', type: 'select', options: ACCESS, defaultValue: 'local', advanced: true },
      {
        path: ['dns', 'records'],
        label: 'DNS records',
        type: 'entries',
        base: 'local',
        addLabel: 'Add a record',
        newValue: () => ({ names: ['*.example.dev'], address: 'auto' }),
        fields: [
          { path: ['names'], label: 'Names', type: 'list', placeholder: 'example.dev\n*.example.dev' },
          { path: ['address'], label: 'Address', placeholder: 'auto or an IPv4 address' }
        ],
        advanced: true
      }
    ]
  },
  {
    title: 'Environment',
    description: 'Files, databases, buckets and Redis databases shared through the backends.',
    fields: [
      { path: ['environment', 'folder'], label: 'Local folder', placeholder: '~/.config/appsys' },
      { path: ['environment', 'sections', 'by'], label: 'Group items by', type: 'select', options: ['folder', 'type'], defaultValue: 'folder' },
      { path: ['environment', 'sections', 'names'], label: 'Group names', type: 'map', placeholder: 'api=API\ndatabase=Databases', advanced: true },
      { path: ['environment', 'mcp'], label: 'Agents', type: 'mcp', keys: true, advanced: true },
      { path: ['environment', 's3', 'endpoint'], label: 'S3 endpoint', placeholder: 'http://localhost:9000', advanced: true },
      { path: ['environment', 's3', 'accessKeyId'], label: 'S3 access key', advanced: true },
      { path: ['environment', 's3', 'secretAccessKey'], label: 'S3 secret key', advanced: true },
      { path: ['environment', 's3', 'region'], label: 'S3 region', defaultValue: 'us-east-1', advanced: true },
      {
        path: ['environment', 'files'],
        label: 'Files',
        type: 'items',
        addLabel: 'Add a file',
        newValue: () => ({ path: 'api/config.yml' }),
        fields: [
          { path: ['path'], label: 'Path' },
          { path: ['local'], label: 'Personal override', type: 'checkbox', defaultValue: true },
          { path: ['sync'], label: 'Synchronized', type: 'checkbox', defaultValue: true },
          { path: ['display'], label: 'In the Configs tab', type: 'checkbox', defaultValue: true },
          { path: ['ignore'], label: 'Ignored keys', type: 'list', placeholder: 'connections.*.lastUsedAt' },
          ...environmentItemFields(true)
        ]
      },
      {
        path: ['environment', 'databases'],
        label: 'Databases',
        type: 'items',
        addLabel: 'Add a database',
        newValue: () => ({ path: 'api/db.gz', engine: 'postgres', container: 'postgres' }),
        fields: [
          { path: ['path'], label: 'Archive' },
          { path: ['engine'], label: 'Engine', type: 'select', options: ['postgres', 'mariadb', 'mongodb'] },
          { path: ['container'], label: 'Container' },
          { path: ['database'], label: 'Database', hint: 'Optional: the database the image creates when empty.' },
          ARCHIVE_FORMAT,
          ...environmentItemFields(false)
        ]
      },
      {
        path: ['environment', 'buckets'],
        label: 'Buckets',
        type: 'items',
        addLabel: 'Add a bucket',
        newValue: () => ({ path: 'api/s3.gz', bucket: 'uploads' }),
        fields: [
          { path: ['path'], label: 'Snapshot' },
          { path: ['bucket'], label: 'Bucket' },
          ARCHIVE_FORMAT,
          ...environmentItemFields(false)
        ]
      },
      {
        path: ['environment', 'redis'],
        label: 'Redis',
        type: 'items',
        addLabel: 'Add a Redis database',
        newValue: () => ({ path: 'api/redis.gz', url: 'redis://localhost:6379/0' }),
        fields: [
          { path: ['path'], label: 'Dump' },
          { path: ['url'], label: 'URL', placeholder: 'redis://localhost:6379/0' },
          ...environmentItemFields(false)
        ]
      },
      {
        path: ['environment', 'encryption'],
        label: 'Encryption by path',
        type: 'items',
        addLabel: 'Add an encryption rule',
        newValue: () => ({ paths: ['secrets/**'], prompt: true }),
        fields: [
          { path: ['paths'], label: 'Paths', type: 'list', placeholder: 'secrets/**\n**/*.env' },
          ...encryptionFields([], false)
        ],
        advanced: true
      }
    ]
  },
  {
    title: 'Backends',
    description: 'Where the environment is stored: a CDN, S3, SFTP, git or your own scripts.',
    fields: [
      {
        path: ['environment', 'backends'],
        label: '',
        type: 'entries',
        base: 'team',
        addLabel: 'Add a backend',
        newValue: () => ({ type: 'cdn', url: 'https://files.example.dev' }),
        fields: BACKEND_FIELDS,
        variants: BACKEND_VARIANTS
      }
    ]
  },
  {
    title: 'Sign-in',
    description: 'The identity provider signing developers in, for the cdn backends and the auth:// value blocks.',
    fields: [
      { path: ['auth', 'type'], label: 'Provider', type: 'select', options: ['openid'], defaultValue: 'openid' },
      { path: ['auth', 'name'], label: 'Name shown', placeholder: 'My SSO' },
      { path: ['auth', 'issuer'], label: 'OpenID issuer', placeholder: 'https://auth.example.dev' },
      { path: ['auth', 'clientId'], label: 'Client ID', placeholder: 'devtool' },
      { path: ['auth', 'scopes'], label: 'Scopes', type: 'list', placeholder: 'openid\noffline_access\ngroups\nprofile' },
      { path: ['auth', 'callbackPort'], label: 'Callback port', type: 'number', defaultValue: 6732, advanced: true }
    ]
  },
  {
    title: 'Agents',
    description: 'The MCP server coding agents connect to, what they may do, and the agents of pull requests and issues.',
    fields: [
      { path: ['adt', 'mcp', 'enabled'], label: 'Enable the MCP server', type: 'checkbox' },
      { path: ['adt', 'mcp', 'skills'], label: 'Serve the devtool skills', type: 'checkbox', defaultValue: true },
      { path: ['adt', 'mcp', 'timeout'], label: 'Seconds to answer', type: 'number', defaultValue: 120 },
      { path: ['adt', 'mcp', 'default'], label: 'Default level', type: 'mcp', hint: 'Read allow, everything else ask, when unset.' },
      { path: ['adt', 'mcp', 'clients', 'allow'], label: 'Agents always accepted', type: 'list', placeholder: 'claude-code\ncodex' },
      { path: ['adt', 'mcp', 'shell', 'level'], label: 'Shell commands', type: 'select', options: MCP_LIST_LEVELS, defaultValue: 'deny' },
      { path: ['adt', 'mcp', 'shell', 'allow'], label: 'Shell commands allowed', type: 'list', placeholder: 'git status*\npnpm test*' },
      { path: ['adt', 'mcp', 'notifications'], label: 'Notify on permission requests', type: 'select', options: BOOLEANS, advanced: true },
      { path: ['adt', 'mcp', 'ownTerminals'], label: 'Their own terminals', type: 'select', options: ['allow', 'ask'], defaultValue: 'allow', advanced: true },
      { path: ['adt', 'mcp', 'commands'], label: 'Commands', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'scripts'], label: 'Scripts', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'files'], label: 'Files', type: 'mcp', keys: true, advanced: true },
      { path: ['adt', 'mcp', 'terminals'], label: 'Terminals', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'certificates'], label: 'Certificates', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'devtool'], label: 'Devtool', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'integrations'], label: 'Integrations', type: 'mcp', advanced: true },
      { path: ['adt', 'mcp', 'clients', 'level'], label: 'Other agents', type: 'select', options: MCP_LIST_LEVELS, defaultValue: 'ask', advanced: true },
      { path: ['adt', 'mcp', 'clients', 'deny'], label: 'Agents refused', type: 'list', placeholder: 'unknown-*', advanced: true },
      { path: ['adt', 'mcp', 'shell', 'deny'], label: 'Shell commands denied', type: 'list', placeholder: 'rm *', advanced: true },
      {
        path: ['adt', 'agents'],
        label: 'Coding agents',
        type: 'entries',
        base: 'claude',
        addLabel: 'Add an agent',
        newValue: () => ({ name: 'Claude Code', args: ['claude', '%{ADT:PROMPT}'] }),
        fields: [
          { path: ['name'], label: 'Name' },
          { path: ['icon'], label: 'Icon', defaultValue: 'lucide:bot' },
          { path: ['args'], label: 'Command line', type: 'args', placeholder: 'claude %{ADT:PROMPT}', hint: 'Run in a terminal of the project.' },
          { path: ['url'], label: 'URL', placeholder: 'https://agent.example.dev/?q=%{ADT:PROMPT}', hint: 'Instead of a command line.' },
          { path: ['env'], label: 'Environment', type: 'map', placeholder: 'NO_COLOR=1', advanced: true },
          ...AUTOMATION_FIELDS
        ],
        advanced: true
      },
      { ...agentActionsField(['adt', 'agentActions', 'pullRequests'], 'Pull request actions', 'pullRequests'), advanced: true },
      { ...agentActionsField(['adt', 'agentActions', 'issues'], 'Issue actions', 'issues'), advanced: true }
    ]
  }
]

/**
 * Calls a visitor on every field and on the fields nested in it, with its path from the root.
 * @param fields The fields.
 * @param prefix Keys of the object holding them, * standing for any slug or list index.
 * @param visit Called with each field and its path.
 */
function walkFields (fields: readonly FieldDefinition[], prefix: readonly string[], visit: (field: FieldDefinition, path: string[]) => void): void {
  for (const field of fields) {
    const path = [...prefix, ...field.path.map(String)]
    visit(field, path)
    const inner = field.type === 'entries' || field.type === 'items' ? [...path, '*'] : path
    walkFields([...field.fields ?? [], ...Object.values(field.variants?.fields ?? {}).flat()], inner, visit)
  }
}

/**
 * Lists the configuration keys the fields edit, as dotted paths from the root.
 * @param groups The groups of fields, those of the configurator by default.
 * @returns The paths, * standing for any slug or list index, or for any key of a map edited as a whole.
 */
export function coveredPaths (groups: readonly FieldGroup[] = CONFIG_GROUPS): string[] {
  const paths = new Set<string>()
  walkFields(groups.flatMap(group => group.fields), [], (field, path) => {
    path.forEach((_, index) => paths.add(path.slice(0, index + 1).join('.')))
    if (field.type === 'mcp') {
      MCP_ACTIONS.forEach(action => paths.add([...path, action].join('.')))
    }
    if (field.type === 'map') {
      paths.add([...path, '*'].join('.'))
    }
  })
  return [...paths]
}

/**
 * Lists the objects kept when they become empty: the entries of maps such as projects, the object form of union
 * fields and the levels by action of MCP fields.
 * @param groups The groups of fields, those of the configurator by default.
 * @returns The paths of the objects, * standing for any slug or list index.
 */
export function keptObjectPaths (groups: readonly FieldGroup[] = CONFIG_GROUPS): ConfigPath[] {
  const paths: ConfigPath[] = []
  walkFields(groups.flatMap(group => group.fields), [], (field, path) => {
    if (field.type === 'entries') {
      paths.push([...path, '*'])
    }
    if ((field.type === 'union' && field.forms?.fields !== undefined) || field.type === 'mcp') {
      paths.push(path)
    }
  })
  return paths
}

/**
 * Lists the paths the fields write, nested fields included, from the object holding them.
 * @param fields The fields.
 * @returns The dotted paths, * standing for any slug or list index.
 */
export function fieldPaths (fields: readonly FieldDefinition[]): string[] {
  const paths: string[] = []
  walkFields(fields, [], (_, path) => {
    paths.push(path.join('.'))
  })
  return paths
}

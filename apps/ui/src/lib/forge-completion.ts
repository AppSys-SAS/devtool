import type { ForgeKind, ForgeReference, ForgeUser } from '@appsys-sas/devtool-shared'

/** What a character typed in a text of a forge starts suggesting. */
export type ForgeCompletionKind = 'users' | 'issues' | 'pullRequests' | 'references' | 'labels' | 'milestones' | 'emoji' | 'commands'

/** A suggestion being typed: what it suggests, the words typed after its character, and where it starts. */
export interface ForgeCompletionQuery {
  kind: ForgeCompletionKind
  search: string
  /** The place in the text of the character starting it. */
  start: number
}

/** A suggestion of a text: what it shows and what it writes. */
export interface ForgeCompletion {
  /** What is written in place of the words typed, its character included. */
  text: string
  label: string
  /** What is shown beside it. */
  detail: string
  /** The person it names, drawn with their picture. */
  user?: ForgeUser
  /** The color of the label it names. */
  color?: string | null
  /** The pull request or issue it refers to, drawn with its kind and state. */
  reference?: ForgeReference
  /** Whether {@link text} is a block of Markdown, `{}` standing for where the caret goes. */
  block?: boolean
  /** What it opens in place of writing a text. */
  action?: 'savedReplies'
}

/** The characters starting a suggestion on each forge, with what they suggest. */
const TRIGGERS: Record<string, Record<string, ForgeCompletionKind>> = {
  github: { '@': 'users', '#': 'references', ':': 'emoji', '/': 'commands' },
  gitlab: { '@': 'users', '#': 'issues', '!': 'pullRequests', '~': 'labels', '%': 'milestones', ':': 'emoji', '/': 'commands' }
}

/** The quick actions of GitLab, run from a comment, with what they do and the kind of item they apply to. */
export const GITLAB_COMMANDS: { name: string, detail: string, kinds: ForgeKind[] }[] = [
  { name: 'approve', detail: 'Approve the merge request', kinds: ['pullRequests'] },
  { name: 'unapprove', detail: 'Take back the approval', kinds: ['pullRequests'] },
  { name: 'assign @', detail: 'Assign people', kinds: ['pullRequests', 'issues'] },
  { name: 'unassign', detail: 'Remove the assignees', kinds: ['pullRequests', 'issues'] },
  { name: 'assign_reviewer @', detail: 'Ask people for a review', kinds: ['pullRequests'] },
  { name: 'request_review @', detail: 'Ask people for a review again', kinds: ['pullRequests'] },
  { name: 'unassign_reviewer', detail: 'Remove the reviewers', kinds: ['pullRequests'] },
  { name: 'label ~', detail: 'Add labels', kinds: ['pullRequests', 'issues'] },
  { name: 'unlabel ~', detail: 'Remove labels', kinds: ['pullRequests', 'issues'] },
  { name: 'relabel ~', detail: 'Replace the labels', kinds: ['pullRequests', 'issues'] },
  { name: 'milestone %', detail: 'Set the milestone', kinds: ['pullRequests', 'issues'] },
  { name: 'remove_milestone', detail: 'Remove the milestone', kinds: ['pullRequests', 'issues'] },
  { name: 'title ', detail: 'Change the title', kinds: ['pullRequests', 'issues'] },
  { name: 'close', detail: 'Close it', kinds: ['pullRequests', 'issues'] },
  { name: 'reopen', detail: 'Reopen it', kinds: ['pullRequests', 'issues'] },
  { name: 'draft', detail: 'Mark it as a draft', kinds: ['pullRequests'] },
  { name: 'ready', detail: 'Mark it as ready', kinds: ['pullRequests'] },
  { name: 'merge', detail: 'Merge it once the checks pass', kinds: ['pullRequests'] },
  { name: 'rebase', detail: 'Rebase its branch on its target', kinds: ['pullRequests'] },
  { name: 'submit_review', detail: 'Submit the pending review', kinds: ['pullRequests'] },
  { name: 'target_branch ', detail: 'Change the target branch', kinds: ['pullRequests'] },
  { name: 'due ', detail: 'Set the due date', kinds: ['issues'] },
  { name: 'remove_due_date', detail: 'Remove the due date', kinds: ['issues'] },
  { name: 'estimate ', detail: 'Set the time estimate', kinds: ['pullRequests', 'issues'] },
  { name: 'spend ', detail: 'Add time spent', kinds: ['pullRequests', 'issues'] },
  { name: 'confidential', detail: 'Make the issue confidential', kinds: ['issues'] },
  { name: 'duplicate #', detail: 'Close it as a duplicate of an issue', kinds: ['issues'] },
  { name: 'relate #', detail: 'Relate it to issues', kinds: ['issues'] },
  { name: 'copy_metadata ', detail: 'Copy the labels and milestone of another item', kinds: ['pullRequests', 'issues'] },
  { name: 'lock', detail: 'Lock the discussion', kinds: ['pullRequests', 'issues'] },
  { name: 'unlock', detail: 'Unlock the discussion', kinds: ['pullRequests', 'issues'] },
  { name: 'todo', detail: 'Add a to-do item', kinds: ['pullRequests', 'issues'] },
  { name: 'done', detail: 'Mark the to-do item as done', kinds: ['pullRequests', 'issues'] },
  { name: 'subscribe', detail: 'Subscribe to its notifications', kinds: ['pullRequests', 'issues'] },
  { name: 'unsubscribe', detail: 'Unsubscribe from its notifications', kinds: ['pullRequests', 'issues'] },
  { name: 'react :', detail: 'React with an emoji', kinds: ['pullRequests', 'issues'] },
  { name: 'cc @', detail: 'Mention people', kinds: ['pullRequests', 'issues'] },
  { name: 'shrug', detail: 'Append ¯\\_(ツ)_/¯', kinds: ['pullRequests', 'issues'] }
]

/** The slash commands of GitHub, writing a block of Markdown or opening the saved replies. */
const GITHUB_COMMANDS: { name: string, detail: string, block?: string, action?: 'savedReplies' }[] = [
  { name: 'code', detail: 'Insert a code block', block: '```\n{}\n```' },
  { name: 'details', detail: 'Insert a collapsible section', block: '<details>\n<summary>Details</summary>\n\n{}\n\n</details>' },
  { name: 'saved-replies', detail: 'Insert a saved reply', action: 'savedReplies' },
  { name: 'table', detail: 'Insert a table', block: '| Header | Header |\n| ------ | ------ |\n| {} | Cell |' }
]

/** Emojis both forges know by name, with their code points. */
const EMOJIS: [string, number[]][] = [
  ['+1', [0x1f44d]], ['-1', [0x1f44e]], ['smile', [0x1f604]], ['laughing', [0x1f606]], ['joy', [0x1f602]],
  ['wink', [0x1f609]], ['heart', [0x2764, 0xfe0f]], ['tada', [0x1f389]], ['rocket', [0x1f680]], ['eyes', [0x1f440]],
  ['thinking', [0x1f914]], ['confused', [0x1f615]], ['cry', [0x1f622]], ['fire', [0x1f525]], ['sparkles', [0x2728]],
  ['white_check_mark', [0x2705]], ['heavy_check_mark', [0x2714, 0xfe0f]], ['x', [0x274c]], ['warning', [0x26a0, 0xfe0f]],
  ['bug', [0x1f41b]], ['clap', [0x1f44f]], ['pray', [0x1f64f]], ['ok_hand', [0x1f44c]], ['wave', [0x1f44b]],
  ['100', [0x1f4af]], ['raised_hands', [0x1f64c]], ['muscle', [0x1f4aa]], ['point_up', [0x261d, 0xfe0f]],
  ['bulb', [0x1f4a1]], ['memo', [0x1f4dd]], ['lock', [0x1f512]], ['zap', [0x26a1]], ['boom', [0x1f4a5]],
  ['construction', [0x1f6a7]], ['hourglass', [0x231b]], ['question', [0x2753]], ['exclamation', [0x2757]],
  ['star', [0x2b50]], ['coffee', [0x2615]], ['beers', [0x1f37b]], ['see_no_evil', [0x1f648]], ['sweat_smile', [0x1f605]],
  ['slightly_smiling_face', [0x1f642]], ['upside_down_face', [0x1f643]], ['grimacing', [0x1f62c]], ['sob', [0x1f62d]],
  ['party_popper', [0x1f389]], ['recycle', [0x267b, 0xfe0f]], ['wastebasket', [0x1f5d1, 0xfe0f]], ['art', [0x1f3a8]],
  ['lipstick', [0x1f484]], ['wrench', [0x1f527]], ['hammer', [0x1f528]], ['package', [0x1f4e6]], ['books', [0x1f4da]]
]

/** The most suggestions shown. */
export const COMPLETIONS = 10

/**
 * Finds the suggestion being typed just before a place of a text: one of the characters of the forge at the start of
 * the text or after a space, then the words typed since, without a space (a quick action of GitLab only at the start
 * of a line).
 * @param text The text.
 * @param caret The place typed at.
 * @param provider The name of the forge.
 * @returns The suggestion being typed, null when none is.
 */
export function completionQuery (text: string, caret: number, provider: string | null): ForgeCompletionQuery | null {
  const triggers = TRIGGERS[provider ?? ''] ?? TRIGGERS.github
  const before = text.slice(0, caret)
  const found = /(?:^|[\s(])([^\s\w])([^\s@#!~%:/]*)$/.exec(before)
  const kind = found ? triggers[found[1]] : undefined
  if (!found || !kind) {
    return null
  }
  const start = before.length - found[2].length - 1
  if (kind === 'commands' && !/(?:^|\n)$/.test(before.slice(0, start))) {
    return null
  }
  return { kind, search: found[2], start }
}

/**
 * Gives the emojis whose name holds the words typed, those starting with them first.
 * @param search The words typed.
 * @returns The suggestions.
 */
export function emojiCompletions (search: string): ForgeCompletion[] {
  const words = search.toLowerCase()
  return EMOJIS
    .filter(([name]) => name.includes(words))
    .sort(([first], [second]) => Number(!first.startsWith(words)) - Number(!second.startsWith(words)))
    .slice(0, COMPLETIONS)
    .map(([name, points]) => ({ text: `:${name}: `, label: `${String.fromCodePoint(...points)} :${name}:`, detail: '' }))
}

/**
 * Gives the slash commands of a forge whose name starts with the words typed: the quick actions of GitLab for a kind of
 * item, the blocks and saved replies of GitHub.
 * @param search The words typed.
 * @param kind What the item is.
 * @param provider The name of the forge.
 * @returns The suggestions.
 */
export function commandCompletions (search: string, kind: ForgeKind, provider: string | null): ForgeCompletion[] {
  if (provider !== 'gitlab') {
    return GITHUB_COMMANDS
      .filter(command => command.name.startsWith(search.toLowerCase()))
      .map(command => ({ text: command.block ?? '', label: `/${command.name}`, detail: command.detail, block: command.block !== undefined, action: command.action }))
  }
  return GITLAB_COMMANDS
    .filter(command => command.kinds.includes(kind) && command.name.startsWith(search.toLowerCase()))
    .slice(0, COMPLETIONS)
    .map(command => ({ text: `/${command.name}${/[ @~%#:]$/.test(command.name) ? '' : ' '}`, label: `/${command.name.trim()}`, detail: command.detail }))
}

/**
 * Writes a label of GitLab as a text refers to it, quoted when it holds a space.
 * @param mark The character of the reference, `~` for a label, `%` for a milestone.
 * @param name The name of the label or the title of the milestone.
 * @returns The reference.
 */
export function quotedReference (mark: string, name: string): string {
  return /\s/.test(name) ? `${mark}"${name}" ` : `${mark}${name} `
}

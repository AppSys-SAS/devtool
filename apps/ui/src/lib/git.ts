import type { GitChange, GitCommit } from '@appsys-sas/devtool-shared'
import { isConflict } from '@appsys-sas/devtool-shared'
import { formatRelativeDate } from '@/lib/format'

/** The class of the color of each status letter of a file. */
const STATUS_CLASSES: Record<string, string> = {
  'A': 'text-emerald-600',
  'D': 'text-destructive',
  'R': 'text-sky-600',
  'C': 'text-sky-600',
  'U': 'text-destructive',
  '?': 'text-muted-foreground'
}

/**
 * Gives the class of the color of a status letter of a file.
 * @param letter The letter, such as `M`, `A` or `?`.
 * @returns The class.
 */
export function statusClass (letter: string): string {
  return STATUS_CLASSES[letter] ?? 'text-amber-600'
}

/**
 * Gives the letter shown for a change of a checkout in a group: the status of the index for a staged change, else the
 * one of the working tree, `?` for a file not tracked and `U` for a conflict.
 * @param change The change.
 * @param staged Whether it is shown among the staged changes.
 * @returns The letter.
 */
export function changeLetter (change: GitChange, staged: boolean): string {
  if (change.status === '??') {
    return '?'
  }
  if (isConflict(change)) {
    return 'U'
  }
  return change.status.charAt(staged ? 0 : 1)
}

/**
 * Shortens the hash of a commit as git clients show it.
 * @param hash The hash.
 * @returns Its first seven characters.
 */
export function shortHash (hash: string): string {
  return hash.slice(0, 7)
}

/** A block of a conflicted file between the markers git writes, its lines counted from 1. */
export interface ConflictBlock {
  /** The line of `<<<<<<<`. */
  start: number
  /** The line of `>>>>>>>`. */
  end: number
  /** The lines of the side checked out. */
  ours: string[]
  /** The lines of the common ancestor, when git wrote them (`|||||||`), else null. */
  base: string[] | null
  /** The lines of the side brought. */
  theirs: string[]
}

/**
 * Tells whether a line is a conflict marker as git writes it: seven times the character, then a space or nothing.
 * @param line The line.
 * @param character The character of the marker.
 * @returns True for a marker.
 */
export function isMarker (line: string, character: '<' | '>' | '|'): boolean {
  return line.startsWith(character.repeat(7)) && (line.length === 7 || line[7] === ' ')
}

/**
 * Finds the blocks of a conflicted file between the markers git writes, a block whose markers are not all there left
 * out.
 * @param text The file, its lines ending with LF or CRLF.
 * @returns The blocks, in order, their lines without their ending.
 */
export function conflictBlocks (text: string): ConflictBlock[] {
  const lines = text.split(/\r?\n/)
  const blocks: ConflictBlock[] = []
  let open: { start: number, part: 'ours' | 'base' | 'theirs', ours: string[], base: string[] | null, theirs: string[] } | null = null
  lines.forEach((line, index) => {
    if (isMarker(line, '<')) {
      open = { start: index + 1, part: 'ours', ours: [], base: null, theirs: [] }
    } else if (open && isMarker(line, '|') && open.part === 'ours') {
      open.part = 'base'
      open.base = []
    } else if (open && line === '=======' && open.part !== 'theirs') {
      open.part = 'theirs'
    } else if (open && isMarker(line, '>') && open.part === 'theirs') {
      blocks.push({ start: open.start, end: index + 1, ours: open.ours, base: open.base, theirs: open.theirs })
      open = null
    } else if (open) {
      (open.part === 'base' ? open.base! : open[open.part]).push(line)
    }
  })
  return blocks
}

/** Where the lines of one side of a block in conflict are in the file of that side, its lines counted from 1. */
export interface ConflictSpan {
  /** The first line, or the line the side would come before when it has none. */
  start: number
  count: number
}

/** The side of a block in conflict. */
export type ConflictSide = 'ours' | 'theirs'

/** The lines picked of each side of a block in conflict, null for a side not taken. */
export interface ConflictPick {
  ours: boolean[] | null
  theirs: boolean[] | null
  /** The side taken first, its lines put first. */
  first: ConflictSide | null
}

/**
 * Finds where the lines of one side of each block in conflict are in the file of that side, blocks being in the order
 * of the file; a side without lines is placed after the line before its block, when the file has it.
 * @param file The lines of the file of the side.
 * @param merged The lines of the file with the markers.
 * @param blocks The blocks in conflict of the file with the markers.
 * @param side The side, or the common ancestor.
 * @returns For each block, where its lines are; none counted when they are not found.
 */
export function locateConflictSides (file: string[], merged: string[], blocks: ConflictBlock[], side: ConflictSide | 'base'): ConflictSpan[] {
  let cursor = 0
  return blocks.map(block => {
    const lines = side === 'base' ? block.base ?? [] : block[side]
    if (lines.length) {
      const found = findLines(file, lines, cursor)
      if (found >= 0) {
        cursor = found + lines.length
        return { start: found + 1, count: lines.length }
      }
      return { start: cursor + 1, count: 0 }
    }
    const before = block.start >= 2 ? merged[block.start - 2] : undefined
    const found = before === undefined ? -1 : file.indexOf(before, cursor)
    cursor = found >= 0 ? found + 1 : cursor
    return { start: cursor + 1, count: 0 }
  })
}

/**
 * Finds a run of lines in a file, from a line on.
 * @param file The lines of the file.
 * @param lines The run.
 * @param from The index of the first line searched.
 * @returns The index of the first line of the run, -1 when it is not there.
 */
function findLines (file: string[], lines: string[], from: number): number {
  for (let index = from; index + lines.length <= file.length; index++) {
    if (lines.every((line, offset) => file[index + offset] === line)) {
      return index
    }
  }
  return -1
}

/**
 * Gives the lines resolving a block in conflict: those picked of the side taken first, then those of the other.
 * @param block The block.
 * @param pick The lines picked.
 * @returns The lines, null when no side is taken.
 */
export function pickedLines (block: ConflictBlock, pick: ConflictPick): string[] | null {
  if (!pick.ours && !pick.theirs) {
    return null
  }
  const order: ConflictSide[] = pick.first === 'theirs' ? ['theirs', 'ours'] : ['ours', 'theirs']
  return order.flatMap(side => block[side].filter((_, index) => pick[side]?.[index] === true))
}

/**
 * Takes or leaves a whole side of a block in conflict, or one of its lines, the side left once none of its lines is
 * picked.
 * @param block The block.
 * @param pick The lines picked so far.
 * @param side The side.
 * @param line The index of the line among those of the side, null for the whole side.
 * @returns The lines picked then.
 */
export function togglePick (block: ConflictBlock, pick: ConflictPick, side: ConflictSide, line: number | null): ConflictPick {
  const current = pick[side]
  let next: boolean[] | null
  if (line === null) {
    next = current ? null : block[side].map(() => true)
  } else {
    next = (current ?? block[side].map(() => false)).map((picked, index) => (index === line ? !picked : picked))
    next = next.some(Boolean) ? next : null
  }
  const other: ConflictSide = side === 'ours' ? 'theirs' : 'ours'
  const first = next && !pick.first ? side : pick.first === side && !next ? (pick[other] ? other : null) : pick.first
  return { ...pick, [side]: next, first }
}

/**
 * Gives the line of a file matching a line of another, between the pairs of lines known to match, in proportion.
 * @param anchors The pairs of lines known to match, in order.
 * @param line The line of the first file.
 * @returns The line of the second file.
 */
export function mapLine (anchors: [number, number][], line: number): number {
  const after = anchors.findIndex(([from]) => from >= line)
  if (after <= 0) {
    return after === 0 ? anchors[0][1] : anchors.at(-1)?.[1] ?? line
  }
  const [fromA, toA] = anchors[after - 1]
  const [fromB, toB] = anchors[after]
  return fromB === fromA ? toB : Math.round(toA + ((line - fromA) * (toB - toA)) / (fromB - fromA))
}

/** Orders names as people read them, numbers by their value and letters without regard to case. */
const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The key of local storage telling whether the lists of files show as a tree of their folders. */
export const FILES_TREE_KEY = 'devtool-git-files-tree'

/** A row of a list of files: a folder of the tree, or a file. */
export interface FileRow<T> {
  kind: 'folder' | 'file'
  /** Unique among the rows: the path of the file, or the one of the folder ending with `/`. */
  key: string
  /** How deep it sits in the tree, 0 in a flat list. */
  depth: number
  /** What it shows: the whole path in a flat list, else the part below its parent, folders with one folder in them joined. */
  label: string
  /** The files under it, 1 for a file. */
  count: number
  /** The file, null for a folder. */
  item: T | null
}

/** A folder of the tree of files while it is built. */
interface FileFolder<T> {
  folders: Map<string, FileFolder<T>>
  files: { name: string, item: T }[]
  count: number
}

/**
 * Lists files as rows, flat in their order, or as a tree of their folders, each level its folders first then its
 * files in alphabetical order, a folder holding only one folder shown with it on one row, the content of the folders
 * closed left out.
 * @param items The files.
 * @param pathOf Gives the path of a file; a path ending with `/` stands for a folder shown as one entry.
 * @param tree Whether to show the tree, else a flat list.
 * @param closed The keys of the folders closed.
 * @returns The rows.
 */
export function fileRows<T> (items: readonly T[], pathOf: (item: T) => string, tree: boolean, closed: ReadonlySet<string>): FileRow<T>[] {
  if (!tree) {
    return items.map(item => ({ kind: 'file', key: pathOf(item), depth: 0, label: pathOf(item), count: 1, item }))
  }
  const root: FileFolder<T> = { folders: new Map(), files: [], count: 0 }
  for (const item of items) {
    const path = pathOf(item)
    const parts = path.replace(/\/$/, '').split('/')
    const name = `${parts.pop() ?? path}${path.endsWith('/') ? '/' : ''}`
    let folder = root
    folder.count++
    for (const part of parts) {
      let child = folder.folders.get(part)
      if (!child) {
        child = { folders: new Map(), files: [], count: 0 }
        folder.folders.set(part, child)
      }
      child.count++
      folder = child
    }
    folder.files.push({ name, item })
  }
  const rows: FileRow<T>[] = []
  const walk = (folder: FileFolder<T>, prefix: string, depth: number): void => {
    for (const [name, child] of [...folder.folders].sort(([a], [b]) => NAME_ORDER.compare(a, b))) {
      let label = name
      let current = child
      while (current.files.length === 0 && current.folders.size === 1) {
        const [[next, inner]] = current.folders
        label = `${label}/${next}`
        current = inner
      }
      const key = `${prefix}${label}/`
      rows.push({ kind: 'folder', key, depth, label, count: current.count, item: null })
      if (!closed.has(key)) {
        walk(current, key, depth + 1)
      }
    }
    for (const file of [...folder.files].sort((a, b) => NAME_ORDER.compare(a.name, b.name))) {
      rows.push({ kind: 'file', key: pathOf(file.item), depth, label: file.name, count: 1, item: file.item })
    }
  }
  walk(root, '', 0)
  return rows
}

/** The value standing for the commit checked out where a branch may be chosen. */
export const HEAD = 'HEAD'

/** A folder of branches sharing a prefix up to a `/`, or a branch. */
export interface BranchNode {
  /** Unique among the nodes: the branch, or the prefix of the folder ending with `/`. */
  key: string
  /** The last part of its name. */
  label: string
  /** The whole name of the branch, null for a folder. */
  branch: string | null
  /** How many branches it holds, 1 for a branch. */
  count: number
  children: BranchNode[]
}

/**
 * Arranges branches in folders by the parts of their names split on `/`, each level its folders first, then its
 * branches, each in alphabetical order.
 * @param names The whole names of the branches.
 * @returns The nodes of the first level.
 */
export function branchTree (names: readonly string[]): BranchNode[] {
  const root: BranchNode = { key: '', label: '', branch: null, count: 0, children: [] }
  for (const name of names) {
    const parts = name.split('/')
    let parent = root
    parent.count++
    parts.slice(0, -1).forEach((part, index) => {
      const key = `${parts.slice(0, index + 1).join('/')}/`
      let folder = parent.children.find(child => child.key === key)
      if (!folder) {
        folder = { key, label: part, branch: null, count: 0, children: [] }
        parent.children.push(folder)
      }
      folder.count++
      parent = folder
    })
    parent.children.push({ key: name, label: parts.at(-1) ?? name, branch: name, count: 1, children: [] })
  }
  const sort = (nodes: BranchNode[]): BranchNode[] => nodes
    .sort((a, b) => Number(a.branch !== null) - Number(b.branch !== null) || NAME_ORDER.compare(a.label, b.label))
    .map(node => ({ ...node, children: sort(node.children) }))
  return sort(root.children)
}

/**
 * Lists the keys of every folder of a tree of branches.
 * @param nodes The nodes of the first level.
 * @returns The keys, from the first level down.
 */
export function branchFolderKeys (nodes: readonly BranchNode[]): string[] {
  return nodes.flatMap(node => (node.branch === null ? [node.key, ...branchFolderKeys(node.children)] : []))
}

/**
 * Lists the keys of every folder of the tree of files.
 * @param items The files.
 * @param pathOf Gives the path of a file.
 * @returns The keys of the folders, as the rows of the tree name them.
 */
export function fileFolderKeys<T> (items: readonly T[], pathOf: (item: T) => string): string[] {
  return fileRows(items, pathOf, true, new Set()).filter(row => row.kind === 'folder').map(row => row.key)
}

/**
 * Lists the folders holding a branch, from the first level down.
 * @param branch The whole name of the branch.
 * @returns The keys of its folders.
 */
export function branchFolders (branch: string): string[] {
  const parts = branch.split('/').slice(0, -1)
  return parts.map((_, index) => `${parts.slice(0, index + 1).join('/')}/`)
}

/**
 * Tells when a commit was made, relatively to now.
 * @param commit The commit.
 * @returns The relative date, such as `2 hours ago`.
 */
export function commitDate (commit: GitCommit): string {
  return formatRelativeDate(new Date(commit.date).toISOString())
}

/**
 * Gives the initials of an author, from the first letters of the first two words of the name, else of the email.
 * @param name The name of the author.
 * @param email The email of the author.
 * @returns One or two capital letters, `?` when neither gives any.
 */
export function authorInitials (name: string, email: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean)
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? email).slice(0, 1)
  return letters.toUpperCase() || '?'
}

/**
 * Gives the hue the picture of an author is drawn in when it has none, the same for an email every time.
 * @param email The email of the author.
 * @returns The hue, in degrees.
 */
export function authorHue (email: string): number {
  let hash = 0
  for (const char of email.toLowerCase()) {
    hash = (hash * 31 + char.charCodeAt(0)) % 360
  }
  return hash
}

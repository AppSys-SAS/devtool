import type { ForgeCheckState, IntegrationDefinition, ProjectRestore } from './types.js'

/** A file of a checkout git does not hold as it is: changed, added, removed, renamed, in conflict or not tracked. */
export interface GitChange {
  /** The status of the index then of the working tree, as `git status --porcelain` writes it, such as ` M`, `R `, `UU` or `??`. */
  status: string
  /** Its path from the root of the checkout, a folder ending with `/`. */
  path: string
  /** The path it had in the last commit when it was renamed or copied in the index, null otherwise. */
  from: string | null
  /** Whether it is a folder rather than a file: a folder git does not track, listed as one entry, or a submodule. */
  folder: boolean
}

/** A commit, as a list of commits shows it. */
export interface GitCommit {
  hash: string
  /** Its parents, the first one first, none for a root commit. */
  parents: string[]
  /** The first line of its message. */
  subject: string
  author: string
  /** The email of its author, empty when unknown. */
  email: string
  /** When it was committed, in milliseconds since the epoch. */
  date: number
}

/** A reference pointing at a commit: a local branch, a branch of a remote, a tag, or HEAD when it is detached. */
export interface GitRef {
  name: string
  kind: 'local' | 'remote' | 'tag' | 'head'
  /** Whether HEAD is this local branch. */
  current: boolean
}

/** A commit of the history of a repository, with the references pointing at it. */
export interface GitTreeCommit extends GitCommit {
  refs: GitRef[]
}

/** A file a commit, or a range of commits, changes. */
export interface GitFileChange {
  /** What happened to it: `A` added, `M` modified, `D` deleted, `R` renamed, `C` copied, `T` changed type. */
  status: string
  path: string
  /** The path it had before when it was renamed or copied, null otherwise. */
  from: string | null
  /** The lines added, null when unknown. */
  additions: number | null
  /** The lines removed, null when unknown. */
  deletions: number | null
}

/** The most bytes of each side of a change shown. */
export const MAX_CHANGE_BYTES = 10 * 1024 * 1024

/**
 * The two sides of a change of a file: both texts, the addresses the browser reads both versions of an image, a video
 * or a PDF of the media type given from, null when absent, or why neither is shown: one side is binary or larger than
 * the limit, sizes in bytes given, or the entry is a folder.
 */
export type GitDiffContent
  = | { kind: 'text', before: string, after: string }
    | { kind: 'media', mime: string, before: string | null, after: string | null, beforeSize: number | null, afterSize: number | null }
    | { kind: 'binary' | 'tooLarge', beforeSize: number | null, afterSize: number | null }
    | { kind: 'folder' }

/** A checkout of a repository: its main working tree or one of its worktrees. */
export interface GitCheckoutPayload {
  /** Its folder, as git lists it. */
  path: string
  /** Whether it is the main working tree. */
  main: boolean
  /** The commit checked out, empty before the first commit. */
  head: string
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
  /** The branch it follows, such as `origin/main`, null when it follows none. */
  upstream: string | null
  /** How many commits it has that the branch it follows has not, null without one. */
  ahead: number | null
  /** How many commits the branch it follows has that it has not, null without one. */
  behind: number | null
  /** The commit checked out, null before the first commit. */
  lastCommit: GitCommit | null
  /** The files changed, each file not tracked on its own, a repository inside as one entry, ignored files left out. */
  changes: GitChange[]
  /** The copies of sections in it, by slug. */
  sections: string[]
  /** The last command changing it that the page started, null when there is none or it was dismissed. */
  action: GitActionState | null
  /** Whether its folder is gone while git still lists it, the page then offering to forget it. */
  gone: boolean
  /** The operation git stopped in it to let conflicts be resolved, null when none runs. */
  operation: GitOperation | null
  /** The message its commits start from, as its `commit.template` gives it without comments, null for none. */
  commitTemplate: string | null
  /** Why it could not be read, null when it was. */
  error: string | null
}

/** A command changing a checkout started from the page, running or ended. */
export interface GitActionState {
  /** The kind of command: one started from the page, or the removal of the worktree of the checkout. */
  action: GitActionRequest['action'] | 'worktreeRemove'
  /** The command, such as `git push`. */
  label: string
  /** The folder of the checkout it runs in. */
  folder: string
  /**
   * Whether it runs, exited with 0, exited with an error, stopped on conflicts left to resolve, stopped on conflicts
   * resolved since, or was stopped.
   */
  status: 'running' | 'succeeded' | 'failed' | 'conflicts' | 'resolved' | 'stopped'
  /** What git wrote, its end kept. */
  output: string
  /** When it started, in milliseconds since the epoch. */
  startedAt: number
  /** When it ended, null while it runs. */
  endedAt: number | null
}

/** Where the agents of an integration of a repository work: a section, one of its projects, or the repository itself. */
export interface GitIntegrationPlace {
  /** The section, null for the repository itself. */
  projectSlug: string | null
  /** The project, null for the section or the repository. */
  directorySlug: string | null
  /** Its folder. */
  path: string
}

/** An integration of a repository listing its pull requests or its issues, with the key of its items. */
export interface GitRepositoryIntegration {
  /** The key of its items. */
  key: string
  integration: IntegrationDefinition
  place: GitIntegrationPlace
}

/** A section or a project leading to a repository. */
export interface GitRepositoryOwner {
  section: string
  /** The project, null for the section. */
  project: string | null
  /** The name shown. */
  name: string
}

/** A repository the Git page shows. */
export interface GitRepositoryPayload {
  /** Its identifier, unique among the repositories, drawn from the folder of its main working tree. */
  id: string
  /** The path of its `origin` repository on its forge, such as `acme/shop`, else the name of its folder. */
  name: string
  /** Its main working tree. */
  path: string
  /** The sections and projects leading to it, in the order of the configuration. */
  owners: GitRepositoryOwner[]
  /** Its integrations, one per kind at most. */
  integrations: GitRepositoryIntegration[]
  /** Whether git is off for it: it shows its integrations alone, and nothing of it is read or changed with git. */
  limited: boolean
  /** Whether the list of the page shows it, a repository left out opening by its address. */
  listed: boolean
  /** Its main working tree then its worktrees, empty when it could not be read. */
  checkouts: GitCheckoutPayload[]
  /** The folder `adt.git.repositories` declares it with, null when only projects lead to it. */
  declared: string | null
  /** The group of `adt.git.groups` the list shows it in, null for none. */
  group: string | null
  /** Whether that folder is missing on this machine, the repository then holding no checkout. */
  missing: boolean
  /** The command bringing back that folder, null when the configuration declares none. */
  restore: ProjectRestore | null
  /** The last command changing its branches started from its Branches tab, null when none or dismissed. */
  branchAction: GitActionState | null
  /** The last command started from its Stash tab, null when none or dismissed. */
  stashAction: GitActionState | null
  /** The email it commits as, `user.email`, null when none is set. */
  me: string | null
  /** Names its references as read, as the pages of its history name them, null when they could not be read. */
  refs: string | null
  /** Why it could not be read, null when it was. */
  error: string | null
}

/** The repositories the Git page shows, as read last. */
export interface GitRepositoriesPayload {
  repositories: GitRepositoryPayload[]
}

/** The branches of a repository a checkout may switch to. */
export interface GitBranchesPayload {
  repository: string
  /** The local branches. */
  local: string[]
  /** The branches of its remotes, such as `origin/feat/login`. */
  remote: string[]
  /** Its remotes, by name. */
  remotes: string[]
  /** Its default branch, such as `origin/main`, null when none is found. */
  base: string | null
  error: string | null
}

/** A branch of a repository, local or of a remote, as the Branches tab shows it. */
export interface GitBranchInfo {
  /** Its name, such as `feat/login`, or `origin/feat/login` for a branch of a remote. */
  name: string
  /** The remote it belongs to, null for a local branch. */
  remote: string | null
  /** The branch it follows, such as `origin/feat/login`, null when it follows none. */
  upstream: string | null
  /** How many commits it has that the branch it follows has not, null without one or when that branch is gone. */
  ahead: number | null
  /** How many commits the branch it follows has that it has not, null without one or when that branch is gone. */
  behind: number | null
  /** Whether the branch it follows is gone from its remote. */
  upstreamGone: boolean
  /** Its last commit. */
  lastCommit: { hash: string, subject: string, author: string, email: string, date: number }
  /** Whether the default branch of the repository holds all its commits, false when the repository has none. */
  merged: boolean
  /** Whether it is `main`, `master` or the default branch, which the page never deletes. */
  protected: boolean
  /** The folder of the checkout it is checked out in, null when none. */
  checkout: string | null
}

/**
 * The prompt an agent resolving the conflicts of a checkout is started with, unless `adt.git.conflictPrompt` gives
 * another: `%{ADT:OPERATION}` stands for the operation, `%{ADT:BRANCH}` for the branch, `%{ADT:FILES}` for the files in
 * conflict, one per line.
 */
export const DEFAULT_CONFLICT_PROMPT = [
  'Resolve the git conflicts of this checkout, stopped by a %{ADT:OPERATION} on the branch %{ADT:BRANCH}.',
  'Files in conflict:',
  '%{ADT:FILES}',
  'For each file, keep what both sides meant to do, remove every conflict marker, keep the code building, then stage the file with git add.',
  'Do not commit, and do not continue nor abort the operation: that is left to me.'
].join('\n')

/** The prompt an agent resolving the conflicts of a checkout is started with, or why it cannot be. */
export interface GitConflictPromptPayload {
  repository: string
  checkout: string
  prompt: string | null
  error: string | null
}

/** How a pull brings the commits of the branch followed: fast-forward only, rebasing the local commits, or merging. */
export type GitPullMode = 'ff' | 'rebase' | 'merge'

/**
 * What the optimization of a repository does: its maintenance, which changes only how git stores it, or one of the
 * settings of the repository making git faster on many files.
 */
export type GitOptimizeOption = 'maintenance' | 'untrackedCache' | 'indexVersion' | 'indexThreads' | 'changedPaths' | 'fsmonitor'

/** The steps of the optimization of a repository, in the order they run: the settings first, the maintenance last. */
export const GIT_OPTIMIZE_OPTIONS: readonly GitOptimizeOption[] = ['untrackedCache', 'indexVersion', 'indexThreads', 'changedPaths', 'fsmonitor', 'maintenance']

/** An operation git stopped in a checkout to let conflicts be resolved, null for the conflicts of a stash applied. */
export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert'

/** The versions of a conflicted file: the common ancestor, the side checked out, the side brought, and the file. */
export interface GitConflictPayload {
  repository: string
  checkout: string
  path: string
  base: GitDiffSide
  ours: GitDiffSide
  theirs: GitDiffSide
  /** The file of the checkout, with the markers git wrote. */
  current: GitDiffSide
  /** The fingerprint of the text of the file of the checkout, which a resolution writing a content gives back. */
  seen: string | null
  error: string | null
}

/** A version of a file: its text, or why it is not given. */
export type GitDiffSide = { kind: 'text', text: string } | { kind: 'absent' } | { kind: 'binary', size: number } | { kind: 'tooLarge', size: number }

/** A stash of a repository, shared by its worktrees. */
export interface GitStashEntry {
  /** Its place, 0 for the last one stashed: `stash@{index}`, which changes when another is stashed or dropped. */
  index: number
  /** Its whole hash, which never changes. */
  hash: string
  /** What git says of it, such as `On main: half done`. */
  subject: string
  /** When it was stashed, in milliseconds since the epoch. */
  date: number
  /** Whether it holds untracked files. */
  untracked: boolean
}

/** The stashes of a repository for its Stash tab. */
export interface GitStashListPayload {
  repository: string
  /** The stashes, the last one first. */
  stashes: GitStashEntry[]
  error: string | null
}

/** The files a stash holds. */
export interface GitStashFilesPayload {
  repository: string
  /** The whole hash of the stash. */
  stash: string
  files: GitFileChange[]
  error: string | null
}

/** The branches of a repository for its Branches tab. */
export interface GitBranchListPayload {
  repository: string
  /** The branch the others are compared with to tell whether they are merged, such as `origin/main`; null when none. */
  base: string | null
  local: GitBranchInfo[]
  remote: GitBranchInfo[]
  /** The tags, the newest commit first. */
  tags: GitTagInfo[]
  error: string | null
}

/** What an ignore file of a checkout is made to leave out from a file: itself, its folder, every file of its extension, or what a pattern given matches. */
export type GitIgnoreKind = 'file' | 'folder' | 'extension' | 'pattern'

/** Where a file of a checkout is opened outside the devtool: shown in the file manager, or in VS Code. */
export type GitOpenTarget = 'reveal' | 'editor'

/** Every place outside the devtool a file of a checkout can be opened in. */
export const GIT_OPEN_TARGETS: readonly GitOpenTarget[] = ['reveal', 'editor']

/** Where a checkout ignores files: its `.gitignore`, shared through commits, or `.git/info/exclude`, kept on this computer. */
export type GitIgnoreFile = 'gitignore' | 'exclude'

/** A position HEAD of a checkout held, as its reflog keeps it. */
export interface GitReflogEntry {
  /** The commit HEAD named. */
  hash: string
  /** How git names the position, such as `HEAD@{2}`. */
  selector: string
  /** What moved HEAD there, such as `commit: fix the build` or `reset: moving to HEAD~1`. */
  subject: string
  /** When, in milliseconds since the epoch. */
  date: number
}

/** The positions HEAD of a checkout held, the latest first. */
export interface GitReflogPayload {
  repository: string
  checkout: string
  entries: GitReflogEntry[]
  error: string | null
}

/** A tag of a repository. */
export interface GitTagInfo {
  name: string
  /** The commit it names. */
  commit: string
  /** The message of an annotated tag, null for a lightweight one. */
  message: string | null
  /** When its commit was made, in milliseconds since the epoch. */
  date: number
}

/** How many commits local branches hold that no other branch, remote branch or tag holds, lost if they were deleted together. */
export interface GitBranchLostPayload {
  repository: string
  /** The local branches deleted together. */
  branches: string[]
  /** The commits only each branch holds once all of them are gone, in order, null when they cannot be counted. */
  lost: number[] | null
  /** The commits lost with all of them, each counted once. */
  total: number | null
  error: string | null
}

/**
 * A file whose diff is asked for: a change of a checkout, a file a commit or a range of commits changes, a file of a
 * stash, or a file of a checkout as on disk against its version in a commit, at the path it had there.
 */
export type GitDiffTarget
  = | { repository: string, checkout: string, path: string, staged: boolean }
    | { repository: string, base: string | null, tip: string, path: string }
    | { repository: string, stash: string, path: string }
    | { repository: string, worktree: string, commit: string, from: string, path: string }

/** Where the history of a file is read from: the commit a checkout has checked out, or a commit of the repository. */
export type GitHistoryStart = { checkout: string } | { commit: string }

/** A commit of the history of a file, with what it did to the file. */
export interface GitFileHistoryCommit extends GitCommit {
  /** What the commit did to the file, as git tells it: `A`, `M`, `D`, `R`, `C` or `T`. */
  status: string
  /** The path of the file once the commit is made. */
  path: string
  /** For a rename or a copy, the path the file had before the commit, null otherwise. */
  from: string | null
  /** How many lines the commit adds to the file and takes off it, null for a binary file. */
  additions: number | null
  deletions: number | null
}

/**
 * Where a page of the history of a file starts: the commits its history is read from, the path the file has there,
 * and how many commits of that path were read before.
 */
export interface GitFileHistoryCursor {
  /** The whole hashes of the commits. */
  revisions: string[]
  path: string
  skip: number
}

/** A page of the history of a file, renames followed, the newest commit first. */
export interface GitFileHistoryPayload {
  repository: string
  /** The number of the request it answers. */
  request: number
  path: string
  /** Where the page was asked to start, null for the first page. */
  after: GitFileHistoryCursor | null
  /** Where the next page starts, null once the page ends the history. */
  next: GitFileHistoryCursor | null
  /** Whether the commit asked for is not in the repository, the history then read from its HEAD. */
  fallback: boolean
  commits: GitFileHistoryCommit[]
  error: string | null
}

/** The diff of a file. */
export interface GitDiffPayload {
  target: GitDiffTarget
  /** The diff, null when it could not be read. */
  content: GitDiffContent | null
  /** For a change of a checkout, the fingerprint of the diff, which a change of some of its lines gives back. */
  seen: string | null
  /** For a change of the working tree shown as text, the fingerprint of the file on disk, which a save gives back. */
  written?: string | null
  error: string | null
}

/** What is done with lines of the diff of a change of a checkout: put in the index, taken out of it, or thrown away. */
export type GitLinesAction = 'stage' | 'unstage' | 'discard'

/**
 * A change of a diff, as the diff editor gives it: the lines it replaces in the text before and those it puts in the
 * text after, numbered from 1; a change that only adds lines has an original end of 0, its original start being the
 * line they follow, and one that only removes lines has a modified end of 0, its modified start being the line they
 * followed.
 */
export interface GitLineChange {
  originalStartLineNumber: number
  originalEndLineNumber: number
  modifiedStartLineNumber: number
  modifiedEndLineNumber: number
}

/** The files a commit, or a range of commits, changes. */
export interface GitCommitFilesPayload {
  repository: string
  /** The commit the range starts after, null for the first parent of the tip. */
  base: string | null
  tip: string
  files: GitFileChange[]
  error: string | null
}

/** What a push or a pull of a checkout would send or bring. */
export interface GitSyncPayload {
  repository: string
  checkout: string
  direction: 'push' | 'pull'
  /** The commits, the newest first. */
  commits: GitCommit[]
  /** Whether there are more commits than those listed. */
  more: boolean
  /** The commit the whole range starts after, null when there is none. */
  base: string | null
  /** The last commit of the range, null when there is none. */
  tip: string | null
  /** The branch it follows, null when it follows none. */
  upstream: string | null
  /** The branch checked out, empty when HEAD is detached. */
  branch: string
  /** Whether the push or the pull can run. */
  canRun: boolean
  /** Whether a pull can fast-forward: the checkout has no commit the branch it follows has not. */
  fastForward: boolean
  error: string | null
}

/** A page of the history of every branch of a repository, the newest first in topological order. */
export interface GitTreePayload {
  repository: string
  /** The number of the request it answers. */
  request: number
  /** The filter of the history the page was read with. */
  filter: GitTreeFilter
  /** How many commits come before the page. */
  skip: number
  commits: GitTreeCommit[]
  /** Whether the history changed since the pages before were read, which must then be read again from the top. */
  restart: boolean
  /** Whether the page ends the history. */
  end: boolean
  /** Names the references the page was read with: pages of the same name show the same history and references. */
  version: string | null
  error: string | null
}

/**
 * The order of the whole history of a repository, as its pages list it, for the graph of the commits shown to be
 * placed from the whole history.
 */
export interface GitTreeOrderPayload {
  repository: string
  /** The number of the request, given back. */
  request: number
  /** The filter of the history the order was read with. */
  filter: GitTreeFilter
  /** The hash of every commit, in the order of the pages. */
  hashes: string[]
  /** Names the references the order was read with, as the pages name them. */
  version: string | null
  error: string | null
}

/**
 * Tells whether a text is a date a history may start or end at: an instant in UTC as `2026-12-31T08:30:00.000Z`, a
 * day as `2026-12-31`, or a time before now as `3.weeks.ago`.
 * @param value The text.
 * @returns Whether it is.
 */
export function isGitTreeDate (value: unknown): value is string {
  return typeof value === 'string'
    && (/^[1-9]\d{0,3}\.(hour|day|week|month|year)s?\.ago$/.test(value)
      || (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?Z)?$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10)))
}

/** Which commits of the history are shown; every field left empty shows them all. */
export interface GitTreeFilter {
  /** Text the message holds, whatever its case. */
  text: string
  /** The emails of the authors whose commits are shown, none for every author. */
  authors: string[]
  /**
   * The history shown: of every branch, remote branch and tag but the hidden ones (`all`), or of the branch checked
   * out in a checkout (`head`).
   */
  branches: 'all' | 'head'
  /** The folder of the checkout whose branch `head` shows, null for the main folder. */
  checkout: string | null
  /** The date it starts at, as {@link isGitTreeDate} reads it, null from the first commit. */
  since: string | null
  /** The date it ends at, the day given included, null up to now. */
  until: string | null
  /** Whether merge commits are left out. */
  noMerges: boolean
  /** A file or folder the commits change, from the root of the repository, empty for any. */
  path: string
  /** Whether only the first parent of each commit is followed, the branches merged into it left out. */
  firstParent: boolean
  /**
   * The order of the commits, each after all its children: the commits of a branch together (`topo`), or by the date
   * they were committed (`date`).
   */
  order: 'topo' | 'date'
  /**
   * The references left out of the history of every branch, by short name: `*` for a whole group, `<remote>/*` for
   * every branch of a remote. The commits only they lead to are left out with them.
   */
  hidden: GitRefNames
  /** The only references whose history is shown, by short name, unless the branch of a checkout is; none for every one. */
  solo: GitRefNames
  /** Whether the references shown alone show only the commits the default branch of the repository does not hold. */
  soloOwn: boolean
}

/** Names of references of a repository, by kind, short as git shows them: `main`, `origin/main`, `v1.0`. */
export interface GitRefNames {
  local: string[]
  remote: string[]
  tag: string[]
}

/** No reference. */
export const NO_REF_NAMES: GitRefNames = { local: [], remote: [], tag: [] }

/**
 * Tells whether a text names a reference of a kind as git may name one, never taken for an option nor a pattern; or,
 * with patterns, also `*` for the whole kind and `<remote>/*` for the branches of a remote.
 * @param kind The kind of the reference.
 * @param name The text.
 * @param patterns Whether patterns are allowed.
 * @returns Whether it does.
 */
export function isGitRefName (kind: keyof GitRefNames, name: unknown, patterns: boolean): name is string {
  const plain = (text: string): boolean => text !== '' && !text.startsWith('-') && !/[ *?[\\~^:]/.test(text) && ![...text].some(character => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f)
  if (typeof name !== 'string') {
    return false
  }
  return plain(name) || (patterns && (name === '*' || (kind === 'remote' && name.endsWith('/*') && plain(name.slice(0, -2)))))
}

/** The history shown when nothing is filtered. */
export const NO_TREE_FILTER: GitTreeFilter = { text: '', authors: [], branches: 'all', checkout: null, since: null, until: null, noMerges: false, path: '', firstParent: false, order: 'topo', hidden: NO_REF_NAMES, solo: NO_REF_NAMES, soloOwn: false }

/** The authors of the commits of a repository, the most frequent first, and the author the repository commits as. */
export interface GitAuthorsPayload {
  repository: string
  authors: { name: string, email: string, commits: number }[]
  /** The email of `user.email`, null when none is set. */
  me: string | null
  error: string | null
}

/** A commit some lines of a file come from, as git blame tells it. */
export interface GitBlameCommit {
  author: string
  email: string
  /** When it was written, in seconds since the epoch. */
  time: number
  /** The first line of its message. */
  summary: string
}

/** The lines of a file, each with the commit it last changed in. */
export interface GitBlame {
  /** Each line, with the whole hash of its commit, made of zeros for a line not committed yet. */
  lines: { commit: string, text: string }[]
  /** The commits of the lines, by whole hash. */
  commits: Record<string, GitBlameCommit>
}

/** The blame of a file of a checkout as on disk, or of a file as a commit holds it, or why it cannot be read. */
export interface GitBlamePayload extends GitBlame {
  repository: string
  /** The folder of the checkout, null for a file read in a commit. */
  checkout: string | null
  /** The commit the file is read in, null for a file of a checkout. */
  commit: string | null
  path: string
  error: string | null
}

/**
 * Tells whether a hash git blame gives is the one of the lines not committed yet: only zeros, whatever its length.
 * @param hash The hash.
 * @returns True for lines not committed yet.
 */
export function isUncommittedHash (hash: string): boolean {
  return /^0+$/.test(hash)
}

/** Who a forge says an author of commits is. */
export interface GitAvatar {
  /** The address of the picture, null when the forge shows none. */
  url: string | null
  /** The username of the person, null when the forge gives none, as for a robot. */
  username: string | null
}

/** The authors of a repository as its forge knows them, by email in lower case. */
export interface GitAvatarsPayload {
  repository: string
  /** Each author, null for one the forge does not know, an author it failed to read left out. */
  avatars: Record<string, GitAvatar | null>
}

/** How many authors a request for their pictures names at most. */
export const AVATARS_PER_REQUEST = 50

/** An author of commits whose picture is asked for. */
export interface GitAvatarAuthor {
  email: string
  /** The name the commits give. */
  name: string
}

/**
 * A command changing a checkout, run by the server: fetch every remote, pull its branch by fast-forward only, push it,
 * switch to a branch, local or of a remote, commit what its index holds, add a worktree on a new branch, from a
 * branch or from HEAD, forget a worktree whose folder is gone, its branch kept, or, from the main working tree, create
 * or rename a local branch, delete local branches, `lost` being for each the commits only it holds someone accepted to
 * lose, or delete a branch of a remote on that remote; stash the changes of the checkout, apply or pop a stash in it,
 * drop a stash, or bring back files of a stash in it, `overwrite` accepting to lose the changes of those files; bring
 * a file back on disk as a commit holds it at the same path, `overwrite` accepting to lose its changes. A
 * stash is named by its place and its hash, which must still match. A conflicted file is resolved with the content
 * given, written only while the file is still the one `seen` names, one side as it is, or deleted; the operation in
 * conflict is aborted, continued once nothing conflicts, or goes on past its current commit. A commit of the
 * repository, by its hash, is cherry-picked or reverted in the checkout, checked out alone, or the branch of the
 * checkout is reset to it; the last commit is undone, its changes kept staged, or amended by the next commit; a reset,
 * an undo or an amend runs only while HEAD is still the commit `head` names, and never during an operation. A branch
 * is created from a branch, a commit or HEAD. A push may replace the remote branch, `force`, only while it holds
 * nothing the checkout has not seen. A branch, local or of a remote, is merged into the branch of the checkout, or
 * that branch is rebased onto it. A stash may take only what is staged, or keep the index as it is. A tag is created
 * on a commit, annotated when given a message, deleted, pushed to `origin`, or deleted there; a local branch follows
 * a branch of a remote, or none. An untracked file, its folder or every file of its extension is left out through the
 * `.gitignore` of the checkout. The last commit of a pull request, `head`, fetched from the reference the forge keeps
 * of it, is checked out from the main working tree on a branch, in that tree or a new worktree: the branch is created
 * there, following the branch of `origin` of the same name unless it comes from a fork, or, when it exists, moved
 * forward to it only if that loses none of its commits, never for a fork, whose branch takes a name of its own.
 */
export type GitActionRequest = { repository: string, checkout: string } & (
  | { action: 'fetch' | 'worktreeForget' | 'conflictAbort' | 'conflictContinue' | 'conflictSkip' }
  | { action: 'undoCommit', head: string }
  | { action: 'push', force?: boolean }
  | { action: 'cherryPick' | 'revert' | 'checkoutCommit', commit: string }
  | { action: 'reset', commit: string, mode: GitResetMode, head: string }
  | { action: 'pull', mode: GitPullMode }
  | { action: 'conflictResolve', path: string, take: 'content' | 'ours' | 'theirs' | 'delete', content: string, seen: string | null }
  | { action: 'branchCreate', name: string, base: string | null }
  | { action: 'branchRename', branch: string, name: string }
  | { action: 'branchDelete', branches: { branch: string, lost: number }[] }
  | { action: 'branchDeleteRemote', branch: string }
  | { action: 'stashPush', message: string, untracked: boolean, staged?: boolean, keepIndex?: boolean, include?: string[], paths?: string[] }
  | { action: 'tagCreate', name: string, commit: string, message: string }
  | { action: 'tagDelete' | 'tagPush' | 'tagDeleteRemote', tag: string }
  | { action: 'upstreamSet', branch: string, upstream: string | null }
  | { action: 'branchUpdate', branch: string }
  | { action: 'optimize', options: GitOptimizeOption[] }
  | { action: 'ignore', path: string, kind: GitIgnoreKind, pattern?: string, into?: GitIgnoreFile, untrack?: boolean }
  | { action: 'untrack', path: string }
  | { action: 'stashApply', stash: string, index: number, pop: boolean }
  | { action: 'stashDrop', stashes: { stash: string, index: number }[] }
  | { action: 'stashRestoreFiles', stash: string, index: number, paths: string[], overwrite: boolean }
  | { action: 'restoreFile', commit: string, path: string, overwrite: boolean }
  | { action: 'switch' | 'merge' | 'rebase', branch: string }
  | { action: 'commit', message: string, amend?: boolean, head?: string, include?: string[], signOff?: boolean, noVerify?: boolean, all?: 'everything' | 'tracked', push?: boolean }
  | { action: 'worktreeAdd', name: string, branch: string, base: string | null }
  | { action: 'requestCheckout', ref: string, head: string, branch: string, fork: boolean, worktree: string | null }
)

/** The patch or the diff of a pull request asked of the server, git making it from the repository. */
export interface GitRequestDownloadRequest {
  /** The identifier of the repository. */
  repository: string
  /** A patch, one mail per commit, or a diff of all the changes. */
  format: 'patch' | 'diff'
  /** The reference the forge keeps of the pull request, such as `refs/pull/12/head`. */
  ref: string
  /** The whole hash of the commit its changes start from. */
  base: string
  /** The whole hash of its last commit. */
  head: string
}

/** Where the patch or the diff of a pull request is served, git making it once the address is opened. */
export interface GitRequestDownloadPayload {
  repository: string
  format: 'patch' | 'diff'
  head: string
  /** The address, from the root of the server, null when refused. */
  address: string | null
  /** Why it was refused, null when it was not. */
  error: string | null
}

/**
 * How a branch is reset to a commit: its changes since kept staged, kept in the working tree, or thrown away with
 * every change of the checkout.
 */
export type GitResetMode = 'soft' | 'mixed' | 'hard'

/** The folder git worktrees are added in, at the root of the main working tree of their repository. */
export const WORKTREES_FOLDER_NAME = '.worktrees'

/** Why a change asked for in a checkout was refused, null once it was made or started. */
export interface GitResultPayload {
  repository: string
  checkout: string
  error: string | null
}

/** The answer to a write of a file of a checkout with its edits: the fingerprint of the file written, null when refused. */
export interface GitSavedPayload {
  repository: string
  checkout: string
  path: string
  written: string | null
}

/**
 * Which changes of a pull request are read besides the whole pull request: those from a commit to another, or those of
 * a version of its diff as GitLab keeps them, against its base or against a commit.
 */
export type ForgeChangesTarget = { type: 'range', from: string, to: string } | { type: 'version', version: string, from: string | null }

/**
 * Names which changes of a pull request are read, the same name for the same changes.
 * @param target The changes, null for the whole pull request.
 * @returns The name, empty for the whole pull request.
 */
export function forgeChangesTargetName (target: ForgeChangesTarget | null): string {
  if (!target) {
    return ''
  }
  return target.type === 'range' ? `${target.from}..${target.to}` : `version ${target.version}${target.from ? ` from ${target.from}` : ''}`
}

/**
 * Reads which changes of a pull request a name given by {@link forgeChangesTargetName} stands for.
 * @param name The name.
 * @returns The changes, null for the whole pull request or a name standing for no changes.
 */
export function forgeChangesTargetOf (name: string): ForgeChangesTarget | null {
  const range = /^([\da-f]{4,64})\.\.([\da-f]{4,64})$/i.exec(name)
  if (range) {
    return { type: 'range', from: range[1], to: range[2] }
  }
  const version = /^version (\S+)(?: from ([\da-f]{4,64}))?$/i.exec(name)
  return version ? { type: 'version', version: version[1], from: version[2] ?? null } : null
}

/** The number standing for two branches compared before a pull request opens between them, their changes kept under it. */
export const FORGE_COMPARED_BRANCHES = 0

/**
 * Names the changes of two branches compared before a pull request opens between them, read under
 * {@link FORGE_COMPARED_BRANCHES}.
 * @param comparison The common ancestor of the branches, null for none, and the last commit of the source branch.
 * @param comparison.base The common ancestor, null for none.
 * @param comparison.head The last commit of the source branch.
 * @returns Which changes they are.
 */
export function forgeComparisonTarget (comparison: { base: string | null, head: string }): ForgeChangesTarget {
  return { type: 'range', from: comparison.base ?? comparison.head, to: comparison.head }
}

/** A commit of a pull request, as its forge tells it. */
export interface ForgeCommit extends GitCommit {
  /** Its message after its first line, without the blank lines around it, empty for none. */
  body: string
  /** The address of the picture of its author, null when unknown. */
  avatarUrl: string | null
  /** The username of its author, null when the forge knows no such person. */
  username: string | null
  /** Its address on the forge, null when unknown. */
  url: string | null
  /** Whether the forge verified its signature, null when it is not signed or the forge does not tell. */
  verified: boolean | null
  /** Where the checks of the commit stand, null when it has none or the forge does not tell. */
  checks: ForgeCheckState | null
}

/** The commits and files of a pull request, or of part of it, as its forge gives them. */
export interface ForgeChangesPayload {
  key: string
  number: number
  /** Which of its changes the files are, null for the whole pull request. */
  target: ForgeChangesTarget | null
  /** The commits of the pull request, the oldest first; signatures and checks are told only for the whole pull request. */
  commits: ForgeCommit[]
  /** The commit the files are compared with, null when there is none. */
  base: string | null
  /** The commit holding the files as changed. */
  head: string | null
  files: ForgeFileChange[]
  /** Whether the forge gave only part of the files, from its own limit. */
  truncated: boolean
  error: string | null
}

/** A file a pull request, or part of it, changes, as its forge gives it. */
export interface ForgeFileChange extends GitFileChange {
  /** A fingerprint of its changes, which changes when they do, as far as the forge tells them. */
  fingerprint: string
  /**
   * Whether the person marked it viewed on the forge, `changed` when it changed since; null when the forge keeps no
   * such mark or tells it only for the whole pull request.
   */
  viewed: 'viewed' | 'changed' | 'unviewed' | null
  /** The lines of each version the forge takes comments on, as ranges of a first and a last line; null for any line. */
  commentLines: ForgeCommentLines | null
}

/** The lines of each version of a file that may be commented on, as ranges of a first and a last line. */
export interface ForgeCommentLines {
  old: [number, number][]
  new: [number, number][]
}

/** The diff of a file of a pull request, or of part of it, read through its forge. */
export interface ForgeDiffPayload {
  key: string
  number: number
  /** Which of its changes the diff is of, null for the whole pull request. */
  target: ForgeChangesTarget | null
  path: string
  /** The diff, null when it could not be read. */
  content: GitDiffContent | null
  error: string | null
}

/**
 * Tells whether a change of a checkout is in the index, waiting for the next commit.
 * @param change The change.
 * @returns True when the index holds a change of it.
 */
export function isStaged (change: GitChange): boolean {
  return !isConflict(change) && !' ?'.includes(change.status.charAt(0))
}

/**
 * Tells whether a change of a checkout is in its working tree only: changed, removed or not tracked since the index,
 * or in conflict.
 * @param change The change.
 * @returns True when the working tree holds a change of it the index does not.
 */
export function isUnstaged (change: GitChange): boolean {
  return isConflict(change) || change.status.charAt(1) !== ' '
}

/**
 * Tells whether a change of a checkout is a file only its working tree holds: not tracked, or only announced to the
 * index (`git add -N`), so that throwing its change away removes it.
 * @param change The change.
 * @returns True when no commit and no content staged hold the file.
 */
export function isNewFile (change: GitChange): boolean {
  return change.status === '??' || change.status === ' A'
}

/** The statuses of the files a merge left in conflict, as `git status` writes them. */
const CONFLICT_STATUSES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/**
 * Tells whether a change of a checkout is a conflict left by a merge.
 * @param change The change.
 * @returns True when the file is unmerged.
 */
export function isConflict (change: GitChange): boolean {
  return CONFLICT_STATUSES.has(change.status)
}

/**
 * Gives the key of the items of an integration declared on a repository of the Git page.
 * @param repository The folder the repository is declared with.
 * @param slug The slug of the integration.
 * @returns The key.
 */
export function gitIntegrationKey (repository: string, slug: string): string {
  return `git:${repository}:${slug}`
}

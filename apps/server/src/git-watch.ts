import path from 'node:path'
import { type AsyncSubscription, type Event, subscribe } from '@parcel/watcher'
import { logger } from '@appsys-sas/devtool-shared'

/**
 * How long the changes of a repository are gathered from the first of them before it is read again, as VS Code waits
 * before its status; changes going on longer are read once per such delay.
 */
const GATHER_MS = 1000
/**
 * The paths whose changes never change what a repository shows, left out as VS Code leaves them out of its watching
 * (`files.watcherExclude`): the objects git stores and the dependencies installed.
 */
const IGNORED = ['**/.git/objects/**', '**/.git/subtree-cache/**', '**/node_modules/*/**', '**/.hg/store/**']

/** A repository to watch: the folders holding its checkouts and what git keeps of it. */
export interface WatchedRepository {
  id: string
  /** The folder git keeps the repository in, shared by its worktrees. */
  gitFolder: string
  /** The folders, those inside another one of them left to it. */
  folders: readonly string[]
}

/**
 * Tells whether a folder lies inside another one.
 * @param folder The folder.
 * @param other The other folder.
 * @returns Whether it does.
 */
function isInside (folder: string, other: string): boolean {
  return folder.startsWith(`${other}${path.sep}`)
}

/**
 * Watches repositories as VS Code and IntelliJ do, through the file events of the system (`@parcel/watcher`, the
 * watcher of VS Code): every change of the files of a checkout or of what git keeps, but the files git writes aside in
 * its folder before putting them in place (`*.lock`, as the watcher of VS Code leaves `index.lock` out), the paths of
 * {@link IGNORED} and the folders of the other repositories lying inside, tells that the repository changed
 * {@link GATHER_MS} after the first change gathered, so that changes that never stop are still told; a failure of a
 * watching, whose changes may be lost, tells it too. A folder that
 * cannot be watched is told in the log and watched again by the next {@link GitWatchers.watch}, and so is a folder
 * removed, whose watching follows the folder gone on some systems rather than a folder put at its place.
 */
export class GitWatchers {
  /** The watching of each folder, null once it failed, by folder. */
  private readonly _subscriptions = new Map<string, Promise<AsyncSubscription | null>>()
  /** The repository each folder watched belongs to, by folder. */
  private _owners = new Map<string, string>()
  /** The folder git keeps each repository in, by identifier. */
  private _gitFolders = new Map<string, string>()
  /** The changes of each repository being gathered, by identifier. */
  private readonly _gathering = new Map<string, ReturnType<typeof setTimeout>>()
  /** Whether the watching stopped for good. */
  private _closed = false

  /**
   * @param _changed What is told, with its identifier, once a repository changed.
   */
  constructor (private readonly _changed: (id: string) => void) {}

  /**
   * Watches repositories from now on, the folders no longer among them left unwatched; nothing once closed.
   * @param repositories The repositories.
   */
  watch (repositories: readonly WatchedRepository[]): void {
    if (this._closed) {
      return
    }
    const owners = new Map<string, string>()
    this._gitFolders = new Map(repositories.map(repository => [repository.id, path.resolve(repository.gitFolder)]))
    for (const repository of repositories) {
      const folders = [...new Set(repository.folders.map(folder => path.resolve(folder)))]
      for (const folder of folders.filter(candidate => !folders.some(other => other !== candidate && isInside(candidate, other)))) {
        owners.set(folder, repository.id)
      }
    }
    this._owners = owners
    for (const [folder, subscription] of this._subscriptions) {
      if (!owners.has(folder)) {
        this._subscriptions.delete(folder)
        void this.unsubscribe(subscription)
      }
    }
    for (const folder of owners.keys()) {
      if (!this._subscriptions.has(folder)) {
        const nested = [...owners].filter(([other, id]) => id !== owners.get(folder) && isInside(other, folder)).map(([other]) => other)
        const subscription = this.subscribe(folder, nested)
        this._subscriptions.set(folder, subscription)
        void subscription.then(watching => {
          if (watching === null && this._subscriptions.get(folder) === subscription) {
            this._subscriptions.delete(folder)
          }
        })
      }
    }
  }

  /**
   * Stops watching every folder for good and forgets the changes being gathered.
   */
  async close (): Promise<void> {
    this._closed = true
    for (const gathering of this._gathering.values()) {
      clearTimeout(gathering)
    }
    this._gathering.clear()
    this._owners = new Map()
    const subscriptions = [...this._subscriptions.values()]
    this._subscriptions.clear()
    await Promise.all(subscriptions.map(async subscription => this.unsubscribe(subscription)))
  }

  /**
   * Starts watching a folder.
   * @param folder The folder.
   * @param nested The folders of other repositories lying inside, left out.
   * @returns The watching, null when the folder cannot be watched.
   */
  private async subscribe (folder: string, nested: readonly string[]): Promise<AsyncSubscription | null> {
    try {
      return await subscribe(folder, (error, events) => this.changed(folder, error, events), { ignore: [...IGNORED, ...nested] })
    } catch (error) {
      logger.warn('Git', 'watch', `${folder} is not watched: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  /**
   * Stops a watching, a failure told in the log.
   * @param subscription The watching.
   */
  private async unsubscribe (subscription: Promise<AsyncSubscription | null>): Promise<void> {
    try {
      await (await subscription)?.unsubscribe()
    } catch (error) {
      logger.warn('Git', 'watch', `A folder is still watched: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Gathers the changes of a folder watched into the changes of its repository, the first one starting the delay
   * before it is told; a failure of the watching is told in the log, its changes left out.
   * @param folder The folder.
   * @param error Why the watching failed, null when it did not.
   * @param events The changes.
   */
  private changed (folder: string, error: Error | null, events: Event[]): void {
    const id = this._owners.get(folder)
    if (error !== null) {
      logger.warn('Git', 'watch', `${folder}: ${error.message}`)
    }
    const gitFolder = id === undefined ? undefined : this._gitFolders.get(id)
    const isGitLock = (file: string): boolean => file.endsWith('.lock') && gitFolder !== undefined && isInside(file, gitFolder)
    const subscription = this._subscriptions.get(folder)
    if (subscription && events.some(event => event.type === 'delete' && event.path === folder)) {
      this._subscriptions.delete(folder)
      void this.unsubscribe(subscription)
    }
    if (this._closed || id === undefined || (error === null && !events.some(event => !isGitLock(event.path))) || this._gathering.has(id)) {
      return
    }
    this._gathering.set(id, setTimeout(() => {
      this._gathering.delete(id)
      this._changed(id)
    }, GATHER_MS))
  }
}

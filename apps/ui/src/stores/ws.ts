import { ref, shallowRef } from 'vue'
import { defaultDocument, useEventListener } from '@vueuse/core'
import type { DependencySource, EnvironmentAction, EnvironmentKeyChoicePayload, FileEntryPayload, ForgeChangesTarget, ForgeItemPayload, ForgePipelinesPayload, ForgeTimelinePayload, GitActionRequest, GitAvatarAuthor, GitDiffTarget, GitFileHistoryCursor, GitHistoryStart, GitLineChange, GitLinesAction, GitOpenTarget, GitOrdering, GitRequestDownloadRequest, GitTreeFilter, PortConflictAction, SidebarOrderChange, WorktreeFilesApproval, WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
import type { WorktreeSharedHost } from '@/lib/services'
import type { WsConfigPayload } from '@/types'
import bootstrapStore from './bootstrap'
import configStore from './config'
import { connectStreamOutput } from './command-stream-output'
import filesStore from './files'
import certificatesStore from './certificates'
import forgeItemsStore from './forge-items'
import forgeListsStore from './forge-lists'
import gitStore from './git'
import environmentStore from './environment'
import mcpStore from './mcp'
import secretsStore from './secrets'
import sessionStore from './session'
import worktreesStore from './worktrees'

/** How long a connection lost while the page is being left waits before being shown as lost. */
const LEAVING_GRACE_MS = 3000

/** The wait before the first attempt to connect again once the connection is lost, doubled after each failed attempt. */
const RETRY_FIRST_MS = 1000

/** The longest wait between two attempts to connect again. */
const RETRY_MAX_MS = 30_000

class WsStore {
  connected = ref(false)

  loading = ref(false)

  /** Whether the whole state of the server has been received since the connection opened. */
  ready = ref(false)

  error = ref<string | null>(null)

  /** Whether the connection was lost and is being opened again, until the whole state of the server is received. */
  reconnecting = shallowRef(false)

  private socket: WebSocket | null = null

  /** Whether the page started to be left since the last connection loss. */
  private _leaving = false

  /** The connection loss waiting for the page to go away, null when none waits. */
  private _pendingLoss: ReturnType<typeof setTimeout> | null = null

  /** The next attempt to connect again, null when none waits. */
  private _retryTimer: ReturnType<typeof setTimeout> | null = null

  /** The attempts to connect again since the whole state of the server was last received. */
  private _retries = 0

  /** The version of the devtool the page first connected to. */
  private _version: string | null = null

  /**
   * Notes when the page starts to be left, a browser closing the connection of a page it unloads, and tries to connect
   * again at once when the network comes back or the page is shown again.
   */
  constructor () {
    useEventListener('beforeunload', () => {
      this._leaving = true
    })
    useEventListener('online', () => {
      this.retryNow()
    })
    useEventListener(defaultDocument, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.retryNow()
      }
    })
  }

  /**
   * Opens the connection to the server, leaving the handshake timeout to the browser; once closed, the
   * interface shows the reason the server gave, if any, and connects again by itself.
   */
  connect (): void {
    if (this.socket) {
      return
    }

    this.clearRetry()
    this.loading.value = true
    this.ready.value = false
    if (!this.reconnecting.value) {
      this.error.value = null
    }
    this.connected.value = false
    configStore.loadConfig(null)

    const protocol = `ws${window.location.protocol === 'https:' ? 's' : ''}`
    this.socket = new WebSocket(`${protocol}://${window.location.host}/ws/`)
    const socket = this.socket

    socket.onmessage = event => {
      if (socket !== this.socket) {
        return
      }
      try {
        const payload = JSON.parse(event.data as string) as { type: string, data: unknown }
        switch (payload.type) {
          case 'config':
            if (this.servedByAnotherVersion(socket, payload.data as WsConfigPayload)) {
              return
            }
            if (this.loading.value || !this.connected.value) {
              this.loading.value = false
              this.connected.value = true
            }
            configStore.loadConfig(payload.data as never)
            break
          case 'fileTree':
            filesStore.loadTree(payload.data as never)
            break
          case 'file':
            filesStore.loadFile(payload.data as never)
            break
          case 'authSession':
            sessionStore.load(payload.data as never)
            break
          case 'environment':
            environmentStore.load(payload.data as never)
            break
          case 'secretRequest':
            secretsStore.add(payload.data as never)
            break
          case 'secretDone':
            secretsStore.remove((payload.data as { id: string }).id)
            break
          case 'bootstrap':
            bootstrapStore.load(payload.data as never)
            break
          case 'certificates':
            certificatesStore.load(payload.data as never)
            break
          case 'forgeItems':
            forgeItemsStore.load(payload.data as never)
            break
          case 'forgeTimeline': {
            const timeline = payload.data as ForgeTimelinePayload
            if (!forgeListsStore.holdWhileActing(timeline.key, timeline.number, () => forgeItemsStore.loadTimeline(timeline))) {
              forgeItemsStore.loadTimeline(timeline)
            }
            break
          }
          case 'forgeList':
            forgeListsStore.load(payload.data as never)
            break
          case 'forgeItem': {
            const item = payload.data as ForgeItemPayload
            if (!forgeListsStore.holdWhileActing(item.key, item.number, () => forgeListsStore.loadItem(item))) {
              forgeListsStore.loadItem(item)
            }
            break
          }
          case 'forgeUser':
            forgeListsStore.loadUser(payload.data as never)
            break
          case 'forgeTarget':
            forgeListsStore.loadTarget(payload.data as never)
            break
          case 'forgeNoteVersions':
            forgeListsStore.loadNoteVersions(payload.data as never)
            break
          case 'forgeIssueCreated':
            forgeListsStore.loadIssueCreated(payload.data as never)
            break
          case 'forgeIssueForm':
            forgeListsStore.loadIssueForm(payload.data as never)
            break
          case 'forgePullRequestForm':
            forgeListsStore.loadPullRequestForm(payload.data as never)
            break
          case 'forgePullRequestCreated':
            forgeListsStore.loadPullRequestCreated(payload.data as never)
            break
          case 'forgeIssueBranchCreated':
            forgeListsStore.loadIssueBranch(payload.data as never)
            break
          case 'forgeArtifacts':
            forgeListsStore.loadArtifacts(payload.data as never)
            break
          case 'forgeArtifactAddress':
            forgeListsStore.loadArtifactAddress(payload.data as never)
            break
          case 'forgeCommitRequests':
            forgeListsStore.loadCommitRequests(payload.data as never)
            break
          case 'forgeAction':
            forgeListsStore.loadAction(payload.data as never)
            break
          case 'forgePipelines': {
            const pipelines = payload.data as ForgePipelinesPayload
            if (!forgeListsStore.holdWhileActing(pipelines.key, pipelines.target, () => forgeListsStore.loadPipelines(pipelines))) {
              forgeListsStore.loadPipelines(pipelines)
            }
            break
          }
          case 'forgeWorkflows':
            forgeListsStore.loadWorkflows(payload.data as never)
            break
          case 'forgeReports':
            forgeListsStore.loadReports(payload.data as never)
            break
          case 'forgeTestCases':
            forgeListsStore.loadTestCases(payload.data as never)
            break
          case 'forgeFindings':
            forgeListsStore.loadFindings(payload.data as never)
            break
          case 'forgeJobLog':
            forgeListsStore.loadJobLog(payload.data as never)
            break
          case 'forgeMarkdown':
          case 'forgeUpload':
            forgeListsStore.loadAnswer(payload.data as never)
            break
          case 'forgeOptions':
            forgeListsStore.loadOptions(payload.data as never)
            break
          case 'forgeLocal':
            forgeListsStore.loadLocal(payload.data as never)
            break
          case 'worktreeFiles':
            worktreesStore.loadFiles(payload.data as never)
            break
          case 'worktreeRemoval':
            worktreesStore.loadRemoval(payload.data as never)
            break
          case 'gitRepositories':
            gitStore.loadRepositories(payload.data as never)
            break
          case 'gitBranches':
            gitStore.loadBranches(payload.data as never)
            break
          case 'gitBranchList':
            gitStore.loadBranchList(payload.data as never)
            break
          case 'gitBranchLost':
            gitStore.loadBranchLost(payload.data as never)
            break
          case 'gitStashList':
            gitStore.loadStashList(payload.data as never)
            break
          case 'gitStashFiles':
            gitStore.loadStashFiles(payload.data as never)
            break
          case 'gitBlame':
            gitStore.loadBlame(payload.data as never)
            break
          case 'gitConflict':
            gitStore.loadConflict(payload.data as never)
            break
          case 'gitConflictPrompt':
            gitStore.loadConflictPrompt(payload.data as never)
            break
          case 'gitDiff':
            gitStore.loadDiff(payload.data as never)
            break
          case 'gitCommitFiles':
            gitStore.loadCommitFiles(payload.data as never)
            break
          case 'gitFileHistory':
            gitStore.loadFileHistory(payload.data as never)
            break
          case 'gitSync':
            gitStore.loadSync(payload.data as never)
            break
          case 'gitTree':
            gitStore.loadTree(payload.data as never)
            break
          case 'gitTreeOrder':
            gitStore.loadTreeOrder(payload.data as never)
            break
          case 'gitAuthors':
            gitStore.loadAuthors(payload.data as never)
            break
          case 'gitAvatars':
            gitStore.loadAvatars(payload.data as never)
            break
          case 'gitRequestDownload':
            gitStore.loadRequestDownload(payload.data as never)
            break
          case 'gitReflog':
            gitStore.loadReflog(payload.data as never)
            break
          case 'gitResult':
            gitStore.loadResult(payload.data as never)
            break
          case 'gitSaved':
            gitStore.loadSaved(payload.data as never)
            break
          case 'forgeChanges':
            gitStore.loadForgeChanges(payload.data as never)
            break
          case 'forgeDiff':
            gitStore.loadForgeDiff(payload.data as never)
            break
          case 'environmentKeys':
            environmentStore.loadKeys(payload.data as never)
            break
          case 'environmentTables':
            environmentStore.loadTables(payload.data as never)
            break
          case 'streamUpdate':
            configStore.streamUpdate(payload.data as never)
            break
          case 'streamRedirect':
            configStore.streamRedirect(payload.data as never)
            break
          case 'ready':
            this.ready.value = true
            this.reconnecting.value = false
            this.error.value = null
            this._retries = 0
            break
          case 'streamOutput':
            configStore.streamOutput(payload.data as never)
            break
          case 'streamActivity':
            configStore.streamActivity(payload.data as never)
            break
          case 'streamRemove':
            configStore.streamRemove(payload.data as never)
            break
          case 'streamCleared':
            configStore.getCommandStreamsOutput((payload.data as { slug: string }).slug)?.clear(true)
            break
          case 'mcpState':
            mcpStore.load(payload.data as never)
            break
          case 'mcpHistory':
            mcpStore.loadHistory(payload.data as never)
            break
          case 'mcpMessage':
            mcpStore.addMessage(payload.data as never)
            break
          default:
            break
        }
      } catch {
        // No-op.
      }
    }

    socket.onclose = event => {
      this.lose(socket, event.reason || null, 'The connection has been lost.', true)
    }

    socket.onerror = () => {
      this.lose(socket, null, 'A connection error has occurred.', false)
    }
  }

  /**
   * Shows a connection as lost, once, then connects again by itself: while the page is being left, only after
   * {@link LEAVING_GRACE_MS}, so that a page that goes away keeps showing the interface until it is replaced. The
   * reason shown stays the one of the first loss while connecting again, unless the server gives one.
   * @param socket The connection lost.
   * @param reason Why the server closed it, null when it gave no reason.
   * @param fallback Why it was lost, shown when nothing else explains it.
   * @param alreadyClosed Whether the connection is closed already.
   */
  private lose (socket: WebSocket, reason: string | null, fallback: string, alreadyClosed: boolean): void {
    if (socket !== this.socket || this._pendingLoss) {
      return
    }
    if (this._leaving) {
      this._leaving = false
      this._pendingLoss = setTimeout(() => {
        this._pendingLoss = null
        this.lose(socket, reason, fallback, alreadyClosed)
      }, LEAVING_GRACE_MS)
      return
    }
    this.error.value = reason ?? this.error.value ?? fallback
    this.disconnect(alreadyClosed)
    this.reconnecting.value = true
    const delay = Math.min(RETRY_FIRST_MS * 2 ** this._retries, RETRY_MAX_MS)
    this._retries += 1
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null
      this.connect()
    }, delay)
  }

  /**
   * Connects again at once when an attempt is waiting, leaving alone a connection open or being opened.
   */
  private retryNow (): void {
    if (this._retryTimer) {
      this.connect()
    }
  }

  /**
   * Cancels the attempt to connect again waiting, if any.
   */
  private clearRetry (): void {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer)
      this._retryTimer = null
    }
  }

  /**
   * Tells whether the server answering runs another version of the devtool than the one the page first connected to,
   * the page then closing the connection and reloading to get the interface of that version.
   * @param socket The connection the configuration came on.
   * @param config The configuration sent by the server.
   * @returns True when the page reloads.
   */
  private servedByAnotherVersion (socket: WebSocket, config: WsConfigPayload): boolean {
    this._version ??= config.version
    if (config.version === this._version) {
      return false
    }
    this.socket = null
    socket.close()
    window.location.reload()
    return true
  }

  send (type: string, data: unknown): void {
    this.socket?.send(JSON.stringify({ type, data }))
  }

  /**
   * Sends a message about the output of a terminal while the connection is open, the server forgetting the
   * terminals followed by a closed connection.
   * @param type The type of the message.
   * @param data Its payload.
   */
  sendWhileOpen (type: string, data: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.send(type, data)
    }
  }

  newCommandStream (
    projectSlug: string | null,
    directorySlug: string | null,
    primary: boolean,
    args: string[],
    env: Record<string, string>,
    killSignal: string | null,
    notifications: boolean,
    name: string | null = null,
    options: Record<string, unknown> = {}
  ): void {
    this.send('newCommandStream', {
      projectSlug,
      directorySlug,
      primary,
      args,
      env,
      killSignal,
      notifications,
      name: name ?? args.join(' '),
      options
    })
  }

  newCommandDetached (projectSlug: string, directorySlug: string, args: string[], env: Record<string, string>, options: Record<string, unknown> = {}): void {
    this.send('newCommandDetached', {
      projectSlug,
      directorySlug,
      args,
      env,
      options
    })
  }

  updateCommandStream (streamSlug: string, action: 'start' | 'stop' | 'restart' | 'close', options: Record<string, unknown> = {}): void {
    this.send('updateCommandStream', { streamSlug, action, options })
  }

  /**
   * Asks to free the port a command could not use, or to forget the conflict.
   * @param streamSlug The stream of the command.
   * @param action Stop the holders, also running the command again, or leave them.
   */
  resolvePortConflict (streamSlug: string, action: PortConflictAction): void {
    this.send('portConflict', { streamSlug, action })
  }

  streamInput (streamSlug: string, data: string): void {
    this.send('streamInput', { streamSlug, data })
  }

  streamResize (streamSlug: string, cols: number, rows: number): void {
    this.send('streamResize', { streamSlug, cols, rows })
  }

  /**
   * Asks the server to forget the output of a terminal, for every interface and agent.
   * @param streamSlug The terminal.
   */
  streamClear (streamSlug: string): void {
    this.send('streamClear', { streamSlug })
  }

  reconfigure (): void {
    this.send('reconfigure', {})
  }

  /**
   * Asks the server to sign the developer in.
   */
  authLogin (): void {
    this.send('authLogin', {})
  }

  /**
   * Asks the server to sign the developer out.
   */
  authLogout (): void {
    this.send('authLogout', {})
  }

  /**
   * Asks the server to download the shared devtool configuration and load it.
   */
  envPullConfig (): void {
    this.send('envPullConfig', {})
  }

  /**
   * Asks the server to renew a certificate now.
   * @param name The name of the certificate in the configuration.
   * @param tag Identifies the renewal command for this interface.
   */
  certificateRenew (name: string, tag: string): void {
    this.send('certificateRenew', { name, tag })
  }

  /**
   * Asks the server to read the pull requests or issues of an integration now.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   */
  forgeItemsRefresh (key: string): void {
    this.send('forgeItemsRefresh', { key })
  }

  /**
   * Asks the server for a part of the timeline of a pull request or an issue.
   * @param key The integration, `<section>[/<project>]/<slug>`.
   * @param number The number of the item.
   * @param before Where the events asked for start, as the previous part gave it, null for the last events.
   */
  forgeTimelineRead (key: string, number: number, before: string | null = null): void {
    this.send('forgeTimelineRead', { key, number, before })
  }

  /**
   * Asks the server for the commits of a pull request and the files it, or part of it, changes.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param target Which of its changes, null for the whole pull request.
   */
  forgeChangesRead (key: string, number: number, target: ForgeChangesTarget | null): void {
    this.send('forgeChangesRead', { key, number, target })
  }

  /**
   * Asks the server for the diff of a file of a pull request, or of part of it.
   * @param key The integration.
   * @param number The number of the pull request.
   * @param target Which of its changes, null for the whole pull request.
   * @param path The path of the file.
   */
  forgeDiffRead (key: string, number: number, target: ForgeChangesTarget | null, path: string): void {
    this.send('forgeDiffRead', { key, number, target, path })
  }

  /**
   * Asks the server to read the repositories of the Git page again.
   * @param kept Whether those it read last are given at once, read again behind and sent again when they changed.
   */
  gitRead (kept = false): void {
    gitStore.reading.value = true
    this.send('gitRead', { kept })
  }

  /**
   * Asks the server for the branches of a repository.
   * @param repository The identifier of the repository.
   */
  gitBranchesRead (repository: string): void {
    this.send('gitBranchesRead', { repository })
  }

  /**
   * Asks the server for the branches of a repository as its Branches tab shows them.
   * @param repository The identifier of the repository.
   */
  gitBranchListRead (repository: string): void {
    this.send('gitBranchListRead', { repository })
  }

  /**
   * Asks the server how many commits only local branches deleted together hold.
   * @param repository The identifier of the repository.
   * @param branches The local branches.
   */
  gitBranchLostRead (repository: string, branches: string[]): void {
    this.send('gitBranchLostRead', { repository, branches })
  }

  /**
   * Asks the server for the diff of a file of a checkout or of a range of commits.
   * @param target The file.
   */
  gitDiffRead (target: GitDiffTarget): void {
    this.send('gitDiffRead', { target })
  }

  /**
   * Asks the server for the files a commit, or a range of commits, changes.
   * @param repository The identifier of the repository.
   * @param base The commit the range starts after, null for the first parent of the tip.
   * @param tip The last commit of the range.
   */
  gitCommitFilesRead (repository: string, base: string | null, tip: string): void {
    this.send('gitCommitFilesRead', { repository, base, tip })
  }

  /**
   * Asks the server what a push or a pull of a checkout would send or bring.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param direction Whether it is a push or a pull.
   */
  gitSyncRead (repository: string, checkout: string, direction: 'push' | 'pull'): void {
    this.send('gitSyncRead', { repository, checkout, direction })
  }

  /**
   * Asks the server for a page of the history of a repository.
   * @param repository The identifier of the repository.
   * @param request The number of the request, given back with the page.
   * @param skip How many commits are loaded.
   * @param after The last commit loaded, null for the first page.
   * @param filter Which commits are read.
   */
  gitTreeRead (repository: string, request: number, skip: number, after: string | null, filter: GitTreeFilter): void {
    this.send('gitTreeRead', { repository, request, skip, after, filter })
  }

  /**
   * Asks the server for the order of the whole history of a repository, for the graph of the commits shown to be placed
   * from the whole history.
   * @param repository The identifier of the repository.
   * @param request The number of the request, given back with the order.
   * @param filter Which commits are read.
   */
  gitTreeOrderRead (repository: string, request: number, filter: GitTreeFilter): void {
    this.send('gitTreeOrderRead', { repository, request, filter })
  }

  /**
   * Asks the server for the authors of the commits of a repository.
   * @param repository The identifier of the repository.
   */
  gitAuthorsRead (repository: string): void {
    this.send('gitAuthorsRead', { repository })
  }

  /**
   * Asks the server for the pictures the forge of a repository shows for authors.
   * @param repository The identifier of the repository.
   * @param authors The authors, by email and name.
   */
  gitAvatarsRead (repository: string, authors: GitAvatarAuthor[]): void {
    this.send('gitAvatarsRead', { repository, authors })
  }

  /**
   * Asks the server for the address of the patch or the diff of a pull request, git making it from the repository.
   * @param request The pull request and the format.
   */
  gitRequestDownloadRead (request: GitRequestDownloadRequest): void {
    this.send('gitRequestDownloadRead', request)
  }

  /**
   * Asks the server for the positions HEAD of a checkout held.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   */
  gitReflogRead (repository: string, checkout: string): void {
    this.send('gitReflogRead', { repository, checkout })
  }

  /**
   * Asks the server to put changes of a checkout in its index, or to take them out of it.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param paths The changes, as shown.
   * @param staged Whether they go in the index, else out of it.
   */
  gitStage (repository: string, checkout: string, paths: string[], staged: boolean): void {
    this.send('gitStage', { repository, checkout, paths, staged })
  }

  /**
   * Asks the server to throw away changes of a checkout someone confirmed.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param paths The changes, as shown when confirmed.
   */
  gitDiscard (repository: string, checkout: string, paths: string[]): void {
    this.send('gitDiscard', { repository, checkout, paths })
  }

  /**
   * Asks the server to stage, unstage or throw away lines of the diff of a file of a checkout.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param path The path of the file.
   * @param action What is done with the changes.
   * @param changes The changes, as the diff gives them, in the order of the file.
   * @param seen The fingerprint of the diff they were chosen in.
   * @param edited The text of the file as edited in the diff, the changes to stage chosen against it, null for none.
   */
  gitStageLines (repository: string, checkout: string, path: string, action: GitLinesAction, changes: GitLineChange[], seen: string, edited: string | null): void {
    this.send('gitStageLines', { repository, checkout, path, action, changes, seen, edited })
  }

  /**
   * Asks the server to write a file of a checkout with the text edited in its diff, only while the file on disk still
   * holds the text the edit started from.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param path The path of the file.
   * @param content The text to write.
   * @param written The fingerprint of the text of the file the edit started from, as its diff gave it.
   */
  gitSaveFile (repository: string, checkout: string, path: string, content: string, written: string): void {
    this.send('gitSaveFile', { repository, checkout, path, content, written })
  }

  /**
   * Asks the server to run a command changing a checkout, its outcome shown on the checkout.
   * @param request The command.
   */
  gitRun (request: GitActionRequest): void {
    this.send('gitRun', request)
  }

  /**
   * Asks the server to stop the command running in a checkout or on a tab, or to forget the last one once it ended.
   * @param repository The identifier of the repository.
   * @param place The folder of the checkout, or `branches` or `stash` for those tabs.
   * @param stop Whether to stop it, else to forget it.
   */
  gitAction (repository: string, place: string, stop: boolean): void {
    this.send(stop ? 'gitActionStop' : 'gitActionDismiss', { repository, place })
  }

  /**
   * Asks the server for the versions of a conflicted file of a checkout.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param path The path of the file.
   */
  gitConflictRead (repository: string, checkout: string, path: string): void {
    this.send('gitConflictRead', { repository, checkout, path })
  }

  /**
   * Asks the server for the prompt of an agent resolving the conflicts of a checkout.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   */
  gitConflictPromptRead (repository: string, checkout: string): void {
    this.send('gitConflictPromptRead', { repository, checkout })
  }

  /**
   * Asks the server for the stashes of a repository.
   * @param repository The identifier of the repository.
   */
  gitStashListRead (repository: string): void {
    this.send('gitStashListRead', { repository })
  }

  /**
   * Asks the server for the files a stash holds.
   * @param repository The identifier of the repository.
   * @param stash The whole hash of the stash.
   */
  gitStashFilesRead (repository: string, stash: string): void {
    this.send('gitStashFilesRead', { repository, stash })
  }

  /**
   * Asks the server which commit last changed each line of a file: of a checkout, as on disk, or as a commit holds it.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout, null for a file read in a commit.
   * @param path The path of the file, from the root of the checkout or of the commit.
   * @param commit The commit the file is read in, null for a file of a checkout.
   */
  gitBlameRead (repository: string, checkout: string | null, path: string, commit: string | null = null): void {
    this.send('gitBlameRead', { repository, checkout, path, commit })
  }

  /**
   * Asks the server for a page of the history of a file, renames followed.
   * @param repository The identifier of the repository.
   * @param request The number of the request, given back with the page.
   * @param start Where the first page is read from.
   * @param path The path of the file, from the root of the repository.
   * @param after Where the page starts, as the page before told it, null for the first page.
   */
  gitFileHistoryRead (repository: string, request: number, start: GitHistoryStart, path: string, after: GitFileHistoryCursor | null): void {
    this.send('gitFileHistoryRead', { repository, request, start, path, after })
  }

  /**
   * Asks the server to open a file of a checkout in the file manager or VS Code.
   * @param repository The identifier of the repository.
   * @param checkout The folder of the checkout.
   * @param path The path of the file, from the root of the checkout.
   * @param target Where it is opened.
   */
  gitOpen (repository: string, checkout: string, path: string, target: GitOpenTarget): void {
    this.send('gitOpen', { repository, checkout, path, target })
  }

  /**
   * Asks the server for the local files a worktree is missing, or to copy those shown.
   * @param section The copy of a section in the worktree.
   * @param approved The files shown and their folders, to copy them; null to list the files missing only.
   */
  worktreeFiles (section: string, approved: WorktreeFilesApproval | null): void {
    this.send('worktreeFiles', { section, approved })
  }

  /**
   * Asks the server what removing a worktree would lose and stop, or to remove it.
   * @param section The copy of a section in the worktree.
   * @param removal The folder, fingerprint and commands of the worktree when shown, to remove it; omitted to only read
   * what removing it would lose.
   */
  worktreeRemove (section: string, removal?: Pick<WorktreeRemovalPayload, 'path' | 'fingerprint' | 'running'>): void {
    this.send('worktreeRemove', removal ? { section, removal } : { section })
  }

  /**
   * Asks the server to have a worktree serve hosts services share with their copies there, or to give them back,
   * one request per service.
   * @param hosts The shared hosts.
   * @param worktree The name of the worktree, null to give the hosts back to the section.
   */
  worktreeServe (hosts: WorktreeSharedHost[], worktree: string | null): void {
    const services = new Map<string, { section: string, directory: string, service: string, hosts: string[] }>()
    for (const shared of hosts) {
      const key = `${shared.section}:${shared.directory}:${shared.service}`
      const entry = services.get(key) ?? { section: shared.section, directory: shared.directory, service: shared.service, hosts: [] }
      entry.hosts.push(shared.host)
      services.set(key, entry)
    }
    for (const service of services.values()) {
      this.send('worktreeServe', { ...service, worktree })
    }
  }

  /**
   * Asks the server to take dependencies of a project from the copies of their projects in worktrees, or from the
   * sections themselves, all in one change.
   * @param section The section holding the project, the copy of a section in a worktree included.
   * @param directory The project.
   * @param sources The dependencies and where each comes from.
   */
  worktreeDepend (section: string, directory: string, sources: DependencySource[]): void {
    this.send('worktreeDepend', { section, directory, sources })
  }

  /**
   * Asks the server to start an agent run by a command, in a terminal of a project, of one of its directories or of a
   * repository of the Git page, shown once started.
   * @param agent The slug of the agent.
   * @param projectSlug The project the agent works in, null for a repository.
   * @param directorySlug The directory the agent works in, null for the project itself.
   * @param prompt The prompt given to the agent.
   * @param name The name of the terminal.
   * @param repository The repository of the Git page the agent works in when no project is given.
   * @param checkout The checkout of that repository the agent works in, its main working tree when null.
   */
  agentStart (agent: string, projectSlug: string | null, directorySlug: string | null, prompt: string, name: string, repository: string | null = null, checkout: string | null = null): void {
    this.send('agentStart', { agent, projectSlug, directorySlug, prompt, name, repository, checkout })
  }

  /**
   * Asks the server to write how lists of the sidebar are ordered, then to reload the configuration.
   * @param changes The lists, their modes and orders, and the files written.
   */
  sidebarSetOrder (changes: SidebarOrderChange[]): void {
    this.send('sidebarSetOrder', { changes })
  }

  /**
   * Asks the server to write how the repositories of the Git page are ordered and grouped.
   * @param ordering The mode, the order chosen by hand and the groups.
   * @param file The file written: the personal override, or the file declaring `adt.git`.
   */
  gitOrderSet (ordering: GitOrdering, file: 'local' | 'declared'): void {
    this.send('gitOrderSet', { ordering, file })
  }

  /**
   * Asks the server to describe the development environment again.
   */
  envRefresh (): void {
    this.send('envRefresh', {})
  }

  /**
   * Asks the server for the tables of the local database of an environment item.
   * @param path The path of the item.
   */
  envTables (path: string): void {
    this.send('envTables', { path })
  }

  /**
   * Asks the server for the keys differing between the local and backend copies of a YAML item.
   * @param path The path of the item.
   */
  envKeys (path: string): void {
    this.send('envKeys', { path })
  }

  /**
   * Asks the server to run an action over environment items.
   * @param action Pull or push the items, restore their local data from their local copies, or remove those copies.
   * @param targets The items, with the tables of the databases and the keys of the YAML files (null for the whole item).
   * @param revision The configuration the items were chosen on, the server refusing the action once it changed.
   */
  envRun (action: EnvironmentAction, targets: { path: string, tables: string[] | null, keys: EnvironmentKeyChoicePayload[] | null }[], revision: number): void {
    this.send('envRun', { action, targets, revision })
  }

  /**
   * Asks the server to cancel transfers of a pull or a push in progress.
   * @param run The run.
   * @param index The step of the item, null for every step not finished.
   */
  envCancel (run: string, index: number | null): void {
    this.send('envCancel', { run, index })
  }

  /**
   * Asks the server to forget a finished run.
   * @param run The run.
   */
  envDismissRun (run: string): void {
    this.send('envDismissRun', { run })
  }

  /**
   * Asks the server for the files of a file space.
   * @param space The identifier of the space.
   */
  filesList (space: string): void {
    this.send('filesList', { space })
  }

  /**
   * Asks the server for a file of a file space.
   * @param space The identifier of the space.
   * @param path The path of the file.
   */
  fileRead (space: string, path: string): void {
    this.send('fileRead', { space, path })
  }

  /**
   * Asks the server to replace a file of a file space.
   * @param space The identifier of the space.
   * @param path The path of the file.
   * @param content The new content.
   * @param baseUpdatedAt Last change of the file the content was edited from, null when it did not exist.
   */
  fileWrite (space: string, path: string, content: string, baseUpdatedAt: string | null): void {
    this.send('fileWrite', { space, path, content, baseUpdatedAt })
  }

  /**
   * Asks the server to create an empty file, or a folder, in a file space.
   * @param space The identifier of the space.
   * @param path The path of the file or folder.
   * @param kind Whether a file or a folder is created.
   */
  fileCreate (space: string, path: string, kind: FileEntryPayload['kind']): void {
    this.send('fileCreate', { space, path, kind })
  }

  /**
   * Asks the server to remove a file, or a folder with everything it holds, from a file space.
   * @param space The identifier of the space.
   * @param path The path of the file or folder.
   */
  fileRemove (space: string, path: string): void {
    this.send('fileRemove', { space, path })
  }

  /**
   * Asks the server to rename or move a file or folder inside a file space.
   * @param space The identifier of the space.
   * @param from Its current path.
   * @param to Its new path.
   */
  fileRename (space: string, from: string, to: string): void {
    this.send('fileRename', { space, from, to })
  }

  /**
   * Closes the connection to the server, no longer connecting again, and forgets the state it sent.
   * @param alreadyClosed Whether the connection is already closed.
   */
  disconnect (alreadyClosed = false): void {
    if (!alreadyClosed && this.socket) {
      this.socket.close()
    }
    this.clearRetry()
    this.reconnecting.value = false
    this.loading.value = false
    this.ready.value = false
    this.connected.value = false
    this.socket = null
    configStore.reset()
    sessionStore.load(null)
    environmentStore.load(null)
    secretsStore.reset()
    bootstrapStore.load([])
    certificatesStore.load([])
    forgeItemsStore.load([])
    forgeListsStore.disconnected()
  }
}

const wsStore = new WsStore()

connectStreamOutput({
  subscribe: streamSlug => wsStore.sendWhileOpen('streamSubscribe', { streamSlug }),
  unsubscribe: streamSlug => wsStore.sendWhileOpen('streamUnsubscribe', { streamSlug }),
  acknowledge: (streamSlug, subscription, characters) => wsStore.sendWhileOpen('streamAck', { streamSlug, subscription, characters })
})

export default wsStore

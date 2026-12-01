import { shallowRef } from 'vue'
import type { StreamOutputLine } from '@appsys-sas/devtool-shared'
import notificationStore from './notification'
import { getStreamRoute, isCurrentRoute } from '@/router/utils'
import type { CommandStreamLine } from '@/types'

const NOTIFICATION_GROUP_MS = 3_000
const CHANGE_DELAY_MS = 100
const LINE_OVERHEAD = 64

/** Shows the output of a terminal. */
export interface StreamOutputView {
  /**
   * Shows output following what is shown.
   * @param lines The output.
   * @param done Called once it is shown.
   */
  write: (lines: CommandStreamLine[], done: () => void) => void
  /**
   * Shows again the whole output kept, which may come in several parts: the first erases what is shown, the last
   * ends the replay.
   * @param lines The part of the output.
   * @param first Whether it is the first part.
   * @param last Whether it is the last part.
   * @param done Called once it is shown.
   */
  replay: (lines: CommandStreamLine[], first: boolean, last: boolean, done: () => void) => void
  /** Erases what is shown. */
  clear: () => void
  /** Frees what the view holds once the stream is gone. */
  dispose?: () => void
}

/** Asks the server for the output of the terminals shown. */
export interface StreamOutputConnection {
  subscribe: (slug: string) => void
  unsubscribe: (slug: string) => void
  acknowledge: (slug: string, subscription: number, characters: number) => void
}

let connection: StreamOutputConnection | null = null

/**
 * Sets how the stores of output reach the server.
 * @param value The connection.
 */
export function connectStreamOutput (value: StreamOutputConnection): void {
  connection = value
}

/**
 * Keeps the output of a terminal while a view shows it, the server sending it then, and notifies its errors, grouped
 * while they keep coming.
 */
export class CommandStreamOutputStore {
  private readonly defaultNotificationName: string | null

  private readonly history: () => number

  slug: string | null = null

  name: string | null = null

  projectSlug: string | null = null

  directorySlug: string | null = null

  primary = false

  notificationName: string | null = null

  route: { name: string, params: Record<string, string> } | null = null

  /** The output kept while followed, not reactive: {@link version} tells its changes. */
  lines: CommandStreamLine[] = []

  /** Changes shortly after the output kept changed. */
  readonly version = shallowRef(0)

  private _linesLength = 0

  private readonly _views = new Set<StreamOutputView>()

  private _subscribed = false

  private _subscription: number | null = null

  /** Whether more parts of the whole output kept are to come from the server. */
  private _replaying = false

  /** Whether the parts of the whole output kept still to come were cleared, and are dropped once received. */
  private _clearedReplay = false

  /** The output received and not shown by every view yet, with the views still showing it. */
  private _unshown: { views: Set<StreamOutputView>, acknowledge: () => void }[] = []

  private _changeTimer: ReturnType<typeof setTimeout> | null = null

  private _groupTimer: ReturnType<typeof setTimeout> | null = null

  private _grouped = 0

  private _groupedLast = ''

  /**
   * @param defaultNotificationName The name of the notifications of the main command of a project.
   * @param history Gives the characters of output kept at most.
   */
  constructor (defaultNotificationName: string | null, history: () => number) {
    this.defaultNotificationName = defaultNotificationName
    this.history = history
  }

  update ({
    slug,
    name,
    projectSlug,
    directorySlug,
    primary,
    notifications
  }: {
    slug: string
    name: string
    projectSlug: string | null
    directorySlug: string | null
    primary: boolean
    notifications: boolean
  }): void {
    this.slug = slug
    this.name = name
    this.projectSlug = projectSlug
    this.directorySlug = directorySlug
    this.primary = primary
    this.notificationName = null

    if (notifications) {
      notificationStore.askPermission()
      if (this.primary) {
        this.notificationName = this.defaultNotificationName
      }
      if (!this.notificationName) {
        this.notificationName = this.name ?? this.slug
      }
    }

    this.route = getStreamRoute(this.projectSlug, this.directorySlug, this.slug, this.primary)
  }

  /**
   * Shows the output in a view: what is kept at once when the output is already followed, else from the server.
   * @param view The view.
   */
  attach (view: StreamOutputView): void {
    this._views.add(view)
    if (this._subscribed) {
      if (this._subscription !== null) {
        view.replay(this.lines, true, !this._replaying, () => undefined)
      }
      return
    }
    this.follow()
  }

  /**
   * Stops showing the output in a view, the output it was still showing taken as shown, and no longer follows the
   * output once no view shows it.
   * @param view The view.
   */
  detach (view: StreamOutputView): void {
    this._views.delete(view)
    for (const unshown of [...this._unshown]) {
      this.shown(unshown, view)
    }
    if (!this._views.size) {
      this.unfollow()
    }
  }

  /**
   * Stops following the output once its stream is gone, the views showing it told to free what they hold.
   */
  dispose (): void {
    const views = [...this._views]
    this._views.clear()
    this.unfollow()
    for (const view of views) {
      view.dispose?.()
    }
  }

  /**
   * Takes output sent by the server, shows it in the views and acknowledges it once they all have, the whole output
   * kept being replayed until its last part; output of a subscription no longer followed is dropped, its errors still
   * notified.
   * @param outputs The output.
   * @param initial Whether it starts the whole output kept, replacing what is shown.
   * @param more Whether more parts of the whole output kept follow.
   * @param subscription The subscription it was sent for.
   * @returns Whether it makes the terminal unread, its page not being shown.
   */
  receive (outputs: StreamOutputLine[], initial: boolean, more: boolean, subscription: number): boolean {
    if (!this._subscribed || (!initial && subscription !== this._subscription) || !this.slug) {
      const errors = initial ? [] : outputs.filter(item => item.type === 'stderr')
      errors.forEach(output => this.notify(output.content))
      return errors.length > 0 && this.isUnread()
    }
    this._subscription = subscription
    if (!initial && this._clearedReplay) {
      this._replaying = more
      this._clearedReplay = more
      connection?.acknowledge(this.slug, subscription, outputs.reduce((sum, output) => sum + output.content.length, 0))
      return false
    }
    this._clearedReplay = false
    const lines = outputs.map(output => ({ type: output.type, date: this.convertDate(output.date), content: output.content, cols: output.cols, rows: output.rows }))
    const replayed = initial || this._replaying
    if (initial) {
      this.lines = []
      this._linesLength = 0
    }
    this._replaying = replayed && more
    this.keep(lines)

    const slug = this.slug
    const characters = outputs.reduce((sum, output) => sum + output.content.length, 0)
    const unshown = { views: new Set(this._views), acknowledge: () => connection?.acknowledge(slug, subscription, characters) }
    this._unshown.push(unshown)
    if (!unshown.views.size) {
      this.shown(unshown, null)
    }
    for (const view of unshown.views) {
      const done = (): void => this.shown(unshown, view)
      if (replayed) {
        view.replay(lines, initial, !more, done)
      } else {
        view.write(lines, done)
      }
    }

    if (!replayed) {
      for (const output of outputs.filter(item => item.type === 'stderr')) {
        this.notify(output.content)
      }
    }
    return !replayed && this.isUnread()
  }

  /**
   * Takes the news that the terminal wrote output while not followed here.
   * @param stderr The error it wrote, null for any other output.
   * @returns Whether it makes the terminal unread, its page not being shown.
   */
  activity (stderr: string | null): boolean {
    if (stderr !== null) {
      this.notify(stderr)
    }
    return this.isUnread()
  }

  /**
   * Forgets the output kept, the views showing it being told to clear their terminal. Cleared here first, the parts of
   * the whole output kept still on their way are dropped; cleared by the server, which sent them all before, the output
   * that follows is new.
   * @param confirmed Whether the server cleared the output.
   */
  clear (confirmed = false): void {
    this.lines = []
    this._linesLength = 0
    this._clearedReplay = !confirmed && this._replaying
    if (confirmed) {
      this._replaying = false
    }
    this.changed()
    for (const view of this._views) {
      view.clear()
    }
  }

  /**
   * Takes output as shown by a view, acknowledging it to the server once every view it was given to has.
   * @param unshown The output and the views still showing it.
   * @param view The view that showed it, null for none.
   */
  private shown (unshown: { views: Set<StreamOutputView>, acknowledge: () => void }, view: StreamOutputView | null): void {
    if (view) {
      unshown.views.delete(view)
    }
    if (unshown.views.size || !this._unshown.includes(unshown)) {
      return
    }
    this._unshown.splice(this._unshown.indexOf(unshown), 1)
    unshown.acknowledge()
  }

  /**
   * Asks the server for the output when a view shows it.
   */
  private follow (): void {
    if (this._subscribed || !this._views.size || !this.slug) {
      return
    }
    this._subscribed = true
    this._subscription = null
    this._replaying = false
    connection?.subscribe(this.slug)
  }

  /**
   * Stops following the output, forgetting what was kept.
   */
  private unfollow (): void {
    if (!this._subscribed || !this.slug) {
      return
    }
    this._subscribed = false
    this._subscription = null
    this._replaying = false
    this._unshown = []
    this.lines = []
    this._linesLength = 0
    this.changed()
    connection?.unsubscribe(this.slug)
  }

  /**
   * Keeps output, the oldest dropped beyond the history, each piece counted with the cost of keeping it.
   * @param lines The output.
   */
  private keep (lines: CommandStreamLine[]): void {
    this.lines.push(...lines)
    this._linesLength += lines.reduce((sum, line) => sum + line.content.length + LINE_OVERHEAD, 0)
    let dropped = 0
    while (this._linesLength > this.history() && dropped < this.lines.length - 1) {
      this._linesLength -= this.lines[dropped].content.length + LINE_OVERHEAD
      dropped += 1
    }
    if (dropped) {
      this.lines.splice(0, dropped)
    }
    this.changed()
  }

  /**
   * Tells that the output kept changed, at most once in a short while.
   */
  private changed (): void {
    this._changeTimer ??= setTimeout(() => {
      this._changeTimer = null
      this.version.value += 1
    }, CHANGE_DELAY_MS)
  }

  /**
   * Notifies an error of the terminal, the errors that follow shortly after grouped in one notification with their count.
   * @param content The error.
   */
  private notify (content: string): void {
    if (!this.notificationName) {
      return
    }
    if (this._groupTimer) {
      this._grouped += 1
      this._groupedLast = content
      return
    }
    notificationStore.send(this.notificationName, content, this.route)
    this._groupTimer = setTimeout(() => this.notifyGrouped(), NOTIFICATION_GROUP_MS)
  }

  /**
   * Notifies the errors grouped since the last notification, if any, as one notification.
   */
  private notifyGrouped (): void {
    this._groupTimer = null
    if (!this._grouped || !this.notificationName) {
      return
    }
    const count = this._grouped
    this._grouped = 0
    notificationStore.send(this.notificationName, `${count} more message${count > 1 ? 's' : ''}, the last: ${this._groupedLast}`, this.route)
    this._groupTimer = setTimeout(() => this.notifyGrouped(), NOTIFICATION_GROUP_MS)
  }

  /**
   * Tells whether output now makes the terminal unread.
   * @returns Whether the page of the terminal is not the one shown.
   */
  private isUnread (): boolean {
    return this.route !== null && !isCurrentRoute(this.route)
  }

  private convertDate (value: number): string {
    const date = new Date(value)
    const hours = String(date.getHours()).padStart(2, '0')
    const minutes = String(date.getMinutes()).padStart(2, '0')
    const seconds = String(date.getSeconds()).padStart(2, '0')
    const milliseconds = String(date.getMilliseconds()).padStart(3, '0')
    return `${hours}:${minutes}:${seconds}:${milliseconds}`
  }
}

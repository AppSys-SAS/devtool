import type { StreamOutputLine, WsPayloadMap } from '@appsys-sas/devtool-shared'

/** Characters an interface may have received and not shown yet before the output waits for it. */
export const VIEWER_WINDOW = 256 * 1024

/** Characters of output sent at most in one message, a single longer piece aside. */
export const VIEWER_MESSAGE = 64 * 1024

/** An interface showing the terminal. */
interface Viewer {
  /** Identifies the subscription, given back with the acknowledgements. */
  subscription: number
  /** The position in the whole output of the next piece to send, before the output kept for a fresh subscription. */
  next: number
  /** Characters sent and not acknowledged yet. */
  unacked: number
  /** The position in the whole output where the output kept sent last ends, the output after it following it. */
  snapshotEnd: number
}

/** The output of a terminal and the position in the whole output of its first piece. */
export interface ViewedOutput {
  start: number
  lines: StreamOutputLine[]
  /** The lines a terminal of an interface keeps, its screen included. */
  shown: number
}

/**
 * Finds where the output holding the last lines a terminal of an interface keeps starts, the piece where they start
 * taken whole.
 * @param output The output kept.
 * @returns The position in the whole output of the first piece holding those lines.
 */
function shownStart ({ start, lines, shown }: ViewedOutput): number {
  let breaks = 0
  for (let index = lines.length - 1; index > 0; index -= 1) {
    const content = lines[index].content
    for (let at = content.indexOf('\n'); at !== -1; at = content.indexOf('\n', at + 1)) {
      breaks += 1
    }
    if (breaks > shown) {
      return start + index
    }
  }
  return start
}

/** Sends a payload to one interface. */
export type ViewerSender = <K extends keyof WsPayloadMap>(viewer: object, type: K, data: WsPayloadMap[K]) => void

/**
 * Sends the output of a terminal to the interfaces showing it, each at its own pace: the output kept holding the
 * lines their terminal keeps first, at once, then the output that follows while it has acknowledged enough of what it
 * received, the output kept holding those lines again, at once, when what it missed was dropped meanwhile. The
 * interfaces not showing it are told once that it wrote output, and of each error.
 */
export class TerminalViewers {
  private readonly _viewers = new Map<object, Viewer>()

  private readonly _told = new Set<object>()

  private _subscriptions = 0

  /**
   * @param _slug The slug of the terminal.
   * @param _output Gives the output kept.
   * @param _send Sends a payload to one interface.
   */
  constructor (
    private readonly _slug: string,
    private readonly _output: () => ViewedOutput,
    private readonly _send: ViewerSender
  ) {}

  /**
   * Starts sending the output to an interface, from the output kept holding the lines its terminal keeps.
   * @param viewer The connection of the interface.
   */
  subscribe (viewer: object): void {
    this._told.delete(viewer)
    this._subscriptions += 1
    this._viewers.set(viewer, { subscription: this._subscriptions, next: -1, unacked: 0, snapshotEnd: -1 })
    this.pump(viewer)
  }

  /**
   * Stops sending the output to an interface, such as one whose connection closed, telling it again of the output
   * that follows.
   * @param viewer The connection of the interface.
   */
  unsubscribe (viewer: object): void {
    this._viewers.delete(viewer)
    this._told.delete(viewer)
  }

  /**
   * Takes the acknowledgement of output an interface has shown, sending it what follows.
   * @param viewer The connection of the interface.
   * @param subscription The subscription the output was sent for.
   * @param characters The characters shown.
   */
  acknowledge (viewer: object, subscription: number, characters: number): void {
    const state = this._viewers.get(viewer)
    if (state?.subscription !== subscription || !Number.isFinite(characters)) {
      return
    }
    state.unacked = Math.max(0, state.unacked - characters)
    this.pump(viewer)
  }

  /**
   * Sends a new piece of output to the interfaces showing the terminal, and tells the others.
   * @param line The piece.
   * @param interfaces Every open interface.
   */
  added (line: StreamOutputLine, interfaces: Iterable<object>): void {
    for (const viewer of interfaces) {
      if (this._viewers.has(viewer)) {
        this.pump(viewer)
      } else if (line.type === 'stderr') {
        this._told.add(viewer)
        this._send(viewer, 'streamActivity', { slug: this._slug, stderr: line.content })
      } else if (!this._told.has(viewer)) {
        this._told.add(viewer)
        this._send(viewer, 'streamActivity', { slug: this._slug, stderr: null })
      }
    }
  }

  /**
   * Skips the output forgotten by a clear, which the interfaces erase on their own.
   */
  cleared (): void {
    const { start, lines } = this._output()
    for (const state of this._viewers.values()) {
      state.next = Math.max(state.next, start + lines.length)
    }
  }

  /**
   * Sends an interface the output it has not received while it has room for it, the output kept it is sent again
   * being sent whole.
   * @param viewer The connection of the interface.
   */
  private pump (viewer: object): void {
    const state = this._viewers.get(viewer)
    if (!state) {
      return
    }
    const kept = this._output()
    const { start, lines } = kept
    const end = start + lines.length
    while (state.unacked < VIEWER_WINDOW || state.next < state.snapshotEnd) {
      const initial = state.next < start
      if (initial) {
        state.next = shownStart(kept)
        state.snapshotEnd = end
      } else if (state.next >= end) {
        return
      }
      const last = state.next < state.snapshotEnd ? state.snapshotEnd : end
      const output: StreamOutputLine[] = []
      let characters = 0
      while (state.next < last && (!output.length || characters + lines[state.next - start].content.length <= VIEWER_MESSAGE)) {
        const line = lines[state.next - start]
        output.push(line)
        characters += line.content.length
        state.next += 1
      }
      state.unacked += characters
      this._send(viewer, 'streamOutput', { slug: this._slug, output, initial, more: state.next < state.snapshotEnd, subscription: state.subscription })
      if (initial && !output.length) {
        return
      }
    }
  }
}

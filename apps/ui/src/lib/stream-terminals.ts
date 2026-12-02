import { watch } from 'vue'
import { FitAddon } from '@xterm/addon-fit'
import { type ISearchDecorationOptions, SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { type ITheme, Terminal } from '@xterm/xterm'
import { isDark } from '@/lib/palettes'
import appearanceStore from '@/stores/appearance'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'
import type { CommandStreamOutputStore, StreamOutputView } from '@/stores/command-stream-output'
import type { CommandStreamLine } from '@/types'

const CLEAR_NORMAL_SCREEN = '\u001b[H\u001b[2J\u001b[3J'
const CLEAR_BOTH_SCREENS = `\u001b[?1047l${CLEAR_NORMAL_SCREEN}\u001b7\u001b[?1047h\u001b[H\u001b[2J`
const FULL_RESET = '\u001bc'
const CLEAR_KEY = '\u000c'
const END_OF_INPUT_KEY = '\u0004'
const REVEAL_MS = 150
/** Whether the background of a terminal is dark or light. */
type TerminalShade = 'dark' | 'light'

/** The colors of the matches of a search, on a dark and on a light terminal. */
const SEARCH_DECORATIONS: Record<TerminalShade, ISearchDecorationOptions> = {
  dark: {
    matchBackground: '#5c4a00',
    matchOverviewRuler: '#b38f00',
    activeMatchBackground: '#f2c94c',
    activeMatchBorder: '#ffffff',
    activeMatchColorOverviewRuler: '#f2c94c'
  },
  light: {
    matchBackground: '#ffe58f',
    matchOverviewRuler: '#b38f00',
    activeMatchBackground: '#f2c94c',
    activeMatchBorder: '#000000',
    activeMatchColorOverviewRuler: '#b38f00'
  }
}

/** How the text searched in a terminal is matched. */
export interface TerminalSearchFlags {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

/** What a terminal tells the view showing it, and what its keyboard shortcuts do there. */
export interface StreamTerminalHandlers {
  clear: () => void
  /** Called on Ctrl+D, which the terminal also sends to its command. */
  endOfInput: () => void
  /**
   * Called when the terminal shows its last line or stops showing it.
   * @param atBottom Whether the last line is shown.
   */
  scrolled: (atBottom: boolean) => void
  /**
   * Called when the matches of the text searched change.
   * @param index The position of the current match, -1 when no match is current.
   * @param count The number of matches.
   */
  searched: (index: number, count: number) => void
}

/**
 * The terminal of a stream, kept alive while the stream exists so that the views showing it in turn show it at once:
 * it follows the output of the stream from its first view on, the output kept replayed once, hidden, then the output
 * that follows.
 */
export class StreamTerminal implements StreamOutputView {
  /** The element holding the terminal, moved into the view showing it. */
  readonly host: HTMLDivElement

  private readonly _terminal: Terminal

  private readonly _fit = new FitAddon()

  private readonly _search = new SearchAddon({ highlightLimit: Infinity })

  /** The options of the last search, its highlights found again from scratch when they change. */
  private _searchFlags = ''

  /** How the text of the last search is matched. */
  private _searchOptions: TerminalSearchFlags = { caseSensitive: false, wholeWord: false, regex: false }

  /** The shade of the terminal the matches of the last search are highlighted for, their highlights found again from scratch when it changes. */
  private _searchShade: TerminalShade | null = null

  /** The text of the last search, empty once the search is cleared. */
  private _searchQuery = ''

  /** Whether the terminal takes the keyboard when it first appears. */
  private _focusOnReveal = false

  /** The element holding the keyboard when the terminal first asked for it before it appeared. */
  private _focusFrom: Element | null = null

  private _opened = false

  private _replaying = false

  /** Whether the terminal was freed, the output it queued before still calling back. */
  private _disposed = false

  private _replayRun = 0

  private _replaySize = ''

  private _held: CommandStreamLine[] | null = null

  private _handlers: StreamTerminalHandlers | null = null

  private _fitFrame: number | null = null

  /**
   * Builds the terminal of a stream and follows its output.
   * @param slug The stream.
   * @param store The output of the stream.
   */
  constructor (
    readonly slug: string,
    readonly store: CommandStreamOutputStore
  ) {
    this.host = document.createElement('div')
    this.host.className = 'h-full w-full'
    this.host.style.visibility = 'hidden'
    this.host.style.opacity = '0'
    this._terminal = new Terminal({
      convertEol: true,
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.1,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, Courier New, monospace',
      scrollback: configStore.terminals.value.scrollback,
      allowProposedApi: true,
      theme: appearanceStore.terminalTheme.value,
      overviewRuler: {
        width: 9
      }
    })
    this._terminal.loadAddon(this._fit)
    this._terminal.loadAddon(this._search)
    this._terminal.loadAddon(new Unicode11Addon())
    this._terminal.loadAddon(
      new WebLinksAddon((_, url) => {
        window.open(url, '_blank', 'noreferrer')
      })
    )
    this._terminal.unicode.activeVersion = '11'
    this._terminal.onData(data => {
      if (!this._replaying) {
        wsStore.streamInput(this.slug, data)
      }
    })
    this._terminal.onKey(event => {
      if (event.key === CLEAR_KEY) {
        event.domEvent.preventDefault()
        this._handlers?.clear()
      } else if (event.key === END_OF_INPUT_KEY) {
        event.domEvent.preventDefault()
        this._handlers?.endOfInput()
      }
    })
    this._terminal.onScroll(() => this._handlers?.scrolled(this.atBottom()))
    this._search.onDidChangeResults(({ resultIndex, resultCount }) => this._handlers?.searched(resultIndex, resultCount))
    store.attach(this)
  }

  /**
   * Shows the terminal in a view, fitted to it, at the lines it showed when it left its view last, following the
   * output when it showed the last line.
   * @param container The element of the view holding the terminal.
   * @param handlers What the terminal tells the view and what its keyboard shortcuts do there.
   */
  show (container: HTMLElement, handlers: StreamTerminalHandlers): void {
    container.appendChild(this.host)
    if (!this._opened) {
      this._terminal.open(this.host)
      this._opened = true
    }
    this._handlers = handlers
    handlers.scrolled(this.atBottom())
    this.fit()
  }

  /**
   * Takes the terminal out of a view when that view shows it, its search cleared, the terminal following the output
   * still.
   * @param container The element of the view, any view when null.
   */
  hide (container: HTMLElement | null = null): void {
    if (container && this.host.parentElement !== container) {
      return
    }
    this.clearSearch()
    this._focusOnReveal = false
    this._focusFrom = null
    this.host.remove()
    this._handlers = null
    if (this._fitFrame !== null) {
      window.cancelAnimationFrame(this._fitFrame)
      this._fitFrame = null
    }
  }

  /**
   * Fits the terminal to its view on the next frame, unless it is not shown or the output kept is being written, which
   * fits it once done.
   */
  fit (): void {
    if (this._replaying || !this.host.isConnected) {
      return
    }
    if (this._fitFrame !== null) {
      window.cancelAnimationFrame(this._fitFrame)
    }
    this._fitFrame = window.requestAnimationFrame(() => {
      this._fitFrame = null
      if (!this._replaying) {
        this.fitNow()
      }
    })
  }

  /**
   * Gives the keyboard to the terminal, once it appears when it is not shown yet unless the keyboard moved meanwhile.
   */
  focus (): void {
    if (this.host.style.visibility === 'hidden') {
      if (!this._focusOnReveal) {
        this._focusOnReveal = true
        this._focusFrom = document.activeElement
      }
      return
    }
    this._terminal.focus()
  }

  /**
   * Shows the last line of the terminal, which then follows the output.
   */
  scrollToBottom (): void {
    this._terminal.scrollToBottom()
  }

  /**
   * Tells whether the terminal shows its last line.
   * @returns Whether the last line is shown.
   */
  atBottom (): boolean {
    const buffer = this._terminal.buffer.active
    return buffer.viewportY >= buffer.baseY
  }

  /**
   * Finds a text in the terminal, every match highlighted and the current one apart.
   * @param query The text, an empty text clearing the matches, a valid pattern when looked for as a regular expression.
   * @param flags How the text is matched.
   * @param backwards Whether the text is looked for above the current match, or from the last line without one.
   * @param incremental Whether the current match stays while it still matches the text, as when the text is typed.
   */
  find (query: string, flags: TerminalSearchFlags, backwards: boolean, incremental = false): void {
    if (!query) {
      this.clearSearch()
      return
    }
    const shade = terminalShade()
    const key = `${flags.caseSensitive}/${flags.wholeWord}/${flags.regex}`
    if (incremental && key === this._searchFlags && shade === this._searchShade && query === this._searchQuery) {
      return
    }
    if (key !== this._searchFlags || shade !== this._searchShade) {
      this._search.clearDecorations()
    }
    this._searchFlags = key
    this._searchOptions = { ...flags }
    this._searchShade = shade
    this._searchQuery = query
    const decorations = SEARCH_DECORATIONS[shade]
    if (backwards) {
      this._search.findPrevious(query, { ...flags, decorations })
    } else {
      this._search.findNext(query, { ...flags, incremental, decorations })
    }
  }

  /**
   * Removes the highlights of the matches of the text searched and the selection of the current match, the next
   * search starting from the last line.
   */
  clearSearch (): void {
    if (this._searchQuery) {
      this._searchQuery = ''
      this._terminal.clearSelection()
    }
    this._search.clearDecorations()
    this._handlers?.searched(-1, 0)
  }

  /**
   * Changes the lines the terminal keeps above its screen.
   * @param scrollback The lines.
   */
  setScrollback (scrollback: number): void {
    this._terminal.options.scrollback = scrollback
  }

  /**
   * Changes the colors of the terminal, the matches of a search made for a terminal of the other shade highlighted
   * again for this one, the lines shown kept.
   * @param theme The colors.
   */
  setTheme (theme: ITheme): void {
    this._terminal.options.theme = theme
    if (this._searchQuery && this._searchShade !== terminalShade()) {
      const top = this._terminal.buffer.active.viewportY
      this.find(this._searchQuery, this._searchOptions, false, true)
      this._terminal.scrollToLine(top)
    }
  }

  /**
   * Shows output following what is shown.
   * @param lines The output.
   * @param done Called once it is shown.
   */
  write (lines: CommandStreamLine[], done: () => void): void {
    lines.forEach(line => this.writeLine(line))
    this._terminal.write('', done)
  }

  /**
   * Replaces what the terminal shows by the output kept, each piece written at the size of the terminal it was written
   * for so that its cursor moves land where they did; the output may come in several parts, the first erasing what is
   * shown and the last ending the replay, which fits the terminal and shows it. While the output is written, the
   * answers the terminal gives to the queries it holds are not sent to the command, which asked them long ago.
   * @param lines The part of the output kept.
   * @param first Whether it is the first part.
   * @param last Whether it is the last part.
   * @param done Called once the part is shown.
   */
  replay (lines: CommandStreamLine[], first: boolean, last: boolean, done: () => void): void {
    const terminal = this._terminal
    if (first) {
      this._held = null
      this._replayRun += 1
      this._replaying = true
      this._replaySize = ''
      terminal.write(FULL_RESET)
    }
    for (const line of lines) {
      if (`${line.cols}x${line.rows}` !== this._replaySize) {
        const { cols, rows } = line
        this._replaySize = `${cols}x${rows}`
        terminal.write('', () => {
          if (!this._disposed) {
            terminal.resize(cols, rows)
          }
        })
      }
      this.writeLine(line)
    }
    const run = this._replayRun
    terminal.write('', () => {
      if (last && run === this._replayRun) {
        this.endReplay()
      }
      done()
    })
  }

  /**
   * Erases the terminal once the output written before has been shown: its screen, cursor row and scrollback, and the
   * normal screen too while a program shows the alternate one, which stays shown, the cursor the program goes back to
   * on leaving it being moved to the top like a terminal showing only the output after the erase; the output that
   * arrives meanwhile is held, then written after the erase. An erase is dropped when the output is shown again
   * meanwhile, and a replay in progress ends once the output it queued is written.
   */
  clear (): void {
    const run = ++this._replayRun
    if (this._replaying) {
      this._terminal.write('', () => {
        if (run === this._replayRun) {
          this.endReplay()
        }
      })
    }
    if (this._held) {
      this._held.length = 0
      return
    }
    const held: CommandStreamLine[] = []
    this._held = held
    this._terminal.write('', () => {
      if (this._held !== held || this._disposed) {
        return
      }
      this._held = null
      this._terminal.write(this._terminal.buffer.active.type === 'alternate' ? CLEAR_BOTH_SCREENS : CLEAR_NORMAL_SCREEN)
      held.forEach(line => this.writeLine(line))
    })
  }

  /**
   * Frees the terminal once its stream is gone.
   */
  dispose (): void {
    this._disposed = true
    this.hide()
    this.store.detach(this)
    if (terminals.get(this.slug) === this) {
      terminals.delete(this.slug)
    }
    this._terminal.dispose()
  }

  /**
   * Writes a piece of output in the terminal, held instead while the terminal is being erased.
   * @param line The piece of output.
   */
  private writeLine (line: CommandStreamLine): void {
    if (this._held) {
      this._held.push(line)
      return
    }
    if (line.type === 'stdout' || line.type === 'stderr' || line.type === 'stdin') {
      this._terminal.write(line.content)
      return
    }
    this._terminal.writeln(`\r\n${line.content}`)
  }

  /**
   * Ends the replay of the output kept, if any, the terminal then fitted to its view and shown.
   */
  private endReplay (): void {
    if (!this._replaying || this._disposed) {
      return
    }
    this._replaying = false
    this.fitNow()
    this._terminal.scrollToBottom()
    this.reveal()
  }

  /**
   * Shows the terminal the first time with a short fade, at once when the system asks for reduced motion, giving it
   * the keyboard when it was asked for meanwhile and the keyboard has not moved since.
   */
  private reveal (): void {
    if (this.host.style.visibility !== 'hidden') {
      return
    }
    this.host.style.visibility = ''
    const active = document.activeElement
    if (this._focusOnReveal && (active === this._focusFrom || active === null || active === document.body)) {
      this._terminal.focus()
    }
    this._focusOnReveal = false
    this._focusFrom = null
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.host.style.opacity = ''
      return
    }
    this.host.style.transition = `opacity ${REVEAL_MS}ms ease-out`
    window.requestAnimationFrame(() => {
      this.host.style.opacity = ''
    })
  }

  /**
   * Fits the terminal to its view at once, when shown, gives the server its new size and tells the view whether the
   * last line is still shown.
   */
  private fitNow (): void {
    if (!this.host.isConnected) {
      return
    }
    this._fit.fit()
    wsStore.streamResize(this.slug, this._terminal.cols, this._terminal.rows)
    this._handlers?.scrolled(this.atBottom())
  }
}

const terminals = new Map<string, StreamTerminal>()

/**
 * Tells whether the terminals are dark or light.
 * @returns The shade of their background.
 */
function terminalShade (): TerminalShade {
  return isDark(appearanceStore.terminalColors.value.background) ? 'dark' : 'light'
}

/**
 * Gives the terminal of a stream, built the first time it is shown and kept until the stream is gone.
 * @param slug The stream.
 * @param store The output of the stream.
 * @returns The terminal.
 */
export function streamTerminal (slug: string, store: CommandStreamOutputStore): StreamTerminal {
  const kept = terminals.get(slug)
  if (kept?.store === store) {
    return kept
  }
  kept?.dispose()
  const created = new StreamTerminal(slug, store)
  terminals.set(slug, created)
  return created
}

watch(
  () => configStore.terminals.value.scrollback,
  scrollback => {
    for (const terminal of terminals.values()) {
      terminal.setScrollback(scrollback)
    }
  }
)

watch(
  () => appearanceStore.terminalTheme.value,
  theme => {
    for (const terminal of terminals.values()) {
      terminal.setTheme(theme)
    }
  }
)

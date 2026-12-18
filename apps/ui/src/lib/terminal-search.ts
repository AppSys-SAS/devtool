import { type ISearchDecorationOptions, SearchAddon } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import { isDark } from '@/lib/palettes'
import appearanceStore from '@/stores/appearance'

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

/**
 * Tells whether the terminals are dark or light.
 * @returns The shade of their background.
 */
function terminalShade (): TerminalShade {
  return isDark(appearanceStore.terminalColors.value.background) ? 'dark' : 'light'
}

/**
 * The search of a text in a terminal, every match highlighted for the shade of the terminal and the current one apart;
 * the terminal must allow the proposed API, which the highlights use.
 */
export class TerminalSearch {
  private readonly _addon = new SearchAddon({ highlightLimit: Infinity })

  /** The options of the last search, its highlights found again from scratch when they change. */
  private _flags = ''

  /** How the text of the last search is matched. */
  private _options: TerminalSearchFlags = { caseSensitive: false, wholeWord: false, regex: false }

  /** The shade of the terminal the matches of the last search are highlighted for, their highlights found again from scratch when it changes. */
  private _shade: TerminalShade | null = null

  /** The text of the last search, empty once the search is cleared. */
  private _query = ''

  /**
   * Adds the search to a terminal.
   * @param _terminal The terminal.
   * @param searched Called when the matches change, with the position of the current match, -1 when no match is
   * current, and the number of matches.
   */
  constructor (
    private readonly _terminal: Terminal,
    private readonly searched: (index: number, count: number) => void
  ) {
    _terminal.loadAddon(this._addon)
    this._addon.onDidChangeResults(({ resultIndex, resultCount }) => searched(resultIndex, resultCount))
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
      this.clear()
      return
    }
    const shade = terminalShade()
    const key = `${flags.caseSensitive}/${flags.wholeWord}/${flags.regex}`
    if (incremental && key === this._flags && shade === this._shade && query === this._query) {
      return
    }
    if (key !== this._flags || shade !== this._shade) {
      this._addon.clearDecorations()
    }
    this._flags = key
    this._options = { ...flags }
    this._shade = shade
    this._query = query
    const decorations = SEARCH_DECORATIONS[shade]
    if (backwards) {
      this._addon.findPrevious(query, { ...flags, decorations })
    } else {
      this._addon.findNext(query, { ...flags, incremental, decorations })
    }
  }

  /**
   * Removes the highlights of the matches of the text searched and the selection of the current match, the next
   * search starting from the last line.
   */
  clear (): void {
    if (this._query) {
      this._query = ''
      this._terminal.clearSelection()
    }
    this._addon.clearDecorations()
    this.searched(-1, 0)
  }

  /**
   * Highlights again the matches of a search made for a terminal of the other shade, once its colors changed, the
   * lines shown kept.
   */
  refreshShade (): void {
    if (this._shade !== terminalShade()) {
      this.again()
    }
  }

  /**
   * Highlights again the matches of the last search from scratch, as once the text of the terminal was written again,
   * the lines shown kept.
   */
  again (): void {
    if (!this._query) {
      return
    }
    const top = this._terminal.buffer.active.viewportY
    this._flags = ''
    this.find(this._query, this._options, false, true)
    this._terminal.scrollToLine(top)
  }
}

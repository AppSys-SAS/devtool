import { computed, type ComputedRef, watch } from 'vue'
import { useColorMode, useStorage } from '@vueuse/core'
import { PALETTE_UI_KEYS, type PaletteModeName } from '@appsys-sas/devtool-shared'
import { backgroundColorOf, BLACK_TERMINAL, canvasColorReader, editorThemeOf, imposedMode, offeredPalettes, paletteNamed, shownColors, shownPalette, terminalColorsOf, themeColorOf, xtermTheme } from '@/lib/palettes'
import configStore from './config'

/** The light or dark mode chosen in a browser, `auto` following the system. */
export type ColorModePreference = 'auto' | 'light' | 'dark'

/** The mode chosen after each one, by the mode button. */
const NEXT_PREFERENCE: Record<ColorModePreference, ColorModePreference> = { auto: 'light', light: 'dark', dark: 'auto' }

/** The CSS variable holding the background of the terminals. */
const TERMINAL_BACKGROUND = '--terminal-background'

/** The browser storage key of the page background last shown in each mode, read by the page before it loads. */
const PAGE_BACKGROUND_KEY = 'devtool-page-background'

/**
 * Builds a computed value that keeps its previous object while it computes an equal one, so that what follows it
 * runs only when the value really changes.
 * @param compute Computes the value, plain data only.
 * @returns The computed value.
 */
function stableComputed<T> (compute: () => T): ComputedRef<T> {
  return computed(previous => {
    const next = compute()
    return previous !== undefined && JSON.stringify(previous) === JSON.stringify(next) ? previous : next
  })
}

/** The mode and the palette of this browser, and the colors they give the page, the terminals and the editors. */
class AppearanceStore {
  /** The mode chosen in this browser, the store setting the class of the page itself. */
  readonly preference = useColorMode<ColorModePreference>({ storageKey: 'devtool-color-mode', emitAuto: true, onChanged: () => {} })

  /** The palette chosen in this browser, null to follow the configuration. */
  readonly choice = useStorage<string | null>('devtool-palette', null)

  /** Reads the colors of the palettes as the browser does. */
  private readonly _read = canvasColorReader()

  /** The palettes offered, grouped by family. */
  readonly families = computed(() => offeredPalettes(configStore.appearance.value))

  /** The palette shown. */
  readonly palette = computed(() => shownPalette(this.choice.value, configStore.appearance.value))

  /** The mode the palette shown imposes, null when it has both. */
  readonly imposedMode = computed(() => {
    const definition = paletteNamed(configStore.appearance.value, this.palette.value)
    return definition ? imposedMode(definition) : null
  })

  /** The mode chosen in this browser, `auto` for an unknown stored value. */
  readonly chosenMode = computed<ColorModePreference>(() => (Object.hasOwn(NEXT_PREFERENCE, this.preference.value) ? this.preference.value : 'auto'))

  /** The mode shown: the one the palette imposes, else the one chosen, else the one of the system. */
  readonly mode = computed<PaletteModeName>(() => {
    const chosen = this.chosenMode.value
    return this.imposedMode.value ?? (chosen === 'auto' ? this.preference.system.value : chosen)
  })

  /** The page background last shown in each mode, kept in this browser. */
  private readonly _pageBackgrounds = useStorage<Record<PaletteModeName, string>>(PAGE_BACKGROUND_KEY, { light: '', dark: '' })

  /** Every color of the palette shown, null for the default palette. */
  private readonly _colors = stableComputed(() => shownColors(configStore.appearance.value, this.palette.value, this.mode.value, this._read))

  /** The colors of the terminals. */
  readonly terminalColors = stableComputed(() => terminalColorsOf(configStore.terminals.value.colors, configStore.appearance.value, this.palette.value, this.mode.value, this._read))

  /** The xterm theme of the terminals. */
  readonly terminalTheme = computed(() => xtermTheme(this.terminalColors.value))

  /** The theme of the editors. */
  readonly editorTheme = stableComputed(() => editorThemeOf(configStore.editor.value.colors, configStore.appearance.value, this.palette.value, this.mode.value, this._read))

  /**
   * Shows the mode and the colors of the interface on the page as they change: the colors of the palette as the
   * variables of the page, none for the default palette, the background of the terminals, unless the page and the
   * terminals keep their default colors, the color around the interface as the theme color of the page, and, once a
   * configuration is received, the background of the palette as that of the page, kept per mode for the next load.
   */
  constructor () {
    watch(this.mode, mode => document.documentElement.classList.toggle('dark', mode === 'dark'), { immediate: true })
    watch(this._colors, colors => {
      const style = document.documentElement.style
      for (const key of PALETTE_UI_KEYS) {
        const property = `--${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
        if (colors) {
          style.setProperty(property, colors.ui[key])
        } else {
          style.removeProperty(property)
        }
      }
    }, { immediate: true })
    watch([this._colors, this.terminalColors], ([colors, terminal]) => {
      if (colors || terminal.background !== BLACK_TERMINAL.background) {
        document.documentElement.style.setProperty(TERMINAL_BACKGROUND, terminal.background)
      } else {
        document.documentElement.style.removeProperty(TERMINAL_BACKGROUND)
      }
    }, { immediate: true })
    watch([this._colors, this.mode], ([colors, mode]) => {
      const color = themeColorOf(colors?.ui ?? null, mode, this._read)
      let meta = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      if (!color) {
        meta?.remove()
        return
      }
      if (!meta) {
        meta = document.createElement('meta')
        meta.name = 'theme-color'
        document.head.append(meta)
      }
      meta.content = color
    }, { immediate: true })
    watch([this._colors, this.mode, configStore.loadedAt], ([colors, mode, loadedAt]) => {
      const color = loadedAt ? backgroundColorOf(colors?.ui ?? null, mode, this._read) : null
      if (!color) {
        return
      }
      document.documentElement.style.backgroundColor = color
      this._pageBackgrounds.value = { ...this._pageBackgrounds.value, [mode]: color }
    }, { immediate: true })
  }

  /**
   * Shows a palette in this browser.
   * @param slug The palette.
   */
  choose (slug: string): void {
    this.choice.value = slug
  }

  /**
   * Chooses the next mode of this browser: automatic, light, then dark.
   */
  toggleMode (): void {
    this.preference.value = NEXT_PREFERENCE[this.chosenMode.value]
  }
}

export default new AppearanceStore()

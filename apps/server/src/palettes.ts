import { type AppearanceSettings, BUILTIN_PALETTES, CUSTOM_PALETTE_FAMILY, DEFAULT_PALETTE, defaultAppearance, PALETTE_EDITOR_KEYS, PALETTE_FONT_STYLES, PALETTE_LINE_HIGHLIGHT_STYLES, PALETTE_MAX_BRACKETS, PALETTE_SYNTAX_KEYS, PALETTE_TERMINAL_KEYS, PALETTE_UI_KEYS, type PaletteColors, type PaletteDefinition, type PaletteEditor, type PaletteLineHighlightStyle, type PaletteMode, type PaletteModeName, type PaletteTerminal } from '@appsys-sas/devtool-shared'
import { isObject } from './utils.js'

/** A setting of the palettes the configuration gets wrong, and what is wrong with it. */
export interface PaletteProblem {
  setting: string
  message: string
}

/** The modes a palette may give its colors in. */
const MODE_NAMES: readonly PaletteModeName[] = ['light', 'dark']
/** The number of ANSI colors of a terminal. */
const ANSI_COLORS = 16
/** The colors of the terminals or of the editor naming no palette. */
const FIXED_COLORS = ['palette', 'black', 'white']

/**
 * Reads the palettes of the settings of the devtool: `adt.palettes`, `adt.builtinPalettes` and `adt.palette`.
 * @param adt The raw `adt`.
 * @returns The palettes offered, and what is wrong in their settings, each wrong value left out.
 */
export function readAppearance (adt: Record<string, unknown>): { appearance: AppearanceSettings, problems: PaletteProblem[] } {
  const problems: PaletteProblem[] = []
  const appearance = defaultAppearance()
  appearance.palettes = readPalettes(adt.palettes, problems)
  appearance.builtinPalettes = readBuiltinPalettes(adt.builtinPalettes, problems)
  if (typeof adt.palette === 'string' && (appearance.builtinPalettes.includes(adt.palette) || Object.hasOwn(appearance.palettes, adt.palette))) {
    appearance.palette = adt.palette
  } else if (typeof adt.palette === 'string') {
    problems.push({ setting: 'adt.palette', message: `${adt.palette} names no palette offered, ${DEFAULT_PALETTE} is used` })
  } else if (adt.palette !== undefined) {
    problems.push({ setting: 'adt.palette', message: `is not a string, ${DEFAULT_PALETTE} is used` })
  }
  return { appearance, problems }
}

/**
 * Reads where the colors of the terminals or of the editor come from.
 * @param setting The setting, such as `adt.terminals.colors`.
 * @param value Its raw value.
 * @param appearance The palettes of the configuration.
 * @returns The colors, `palette` when missing or wrong, and what is wrong with the value.
 */
export function readPaletteColors (setting: string, value: unknown, appearance: AppearanceSettings): { colors: PaletteColors, problem: PaletteProblem | null } {
  if (value === undefined) {
    return { colors: 'palette', problem: null }
  }
  if (typeof value === 'string' && FIXED_COLORS.includes(value)) {
    return { colors: value as PaletteColors, problem: null }
  }
  const slug = typeof value === 'string' && value.startsWith('palette:') ? value.slice('palette:'.length) : ''
  if (slug && (Object.hasOwn(BUILTIN_PALETTES, slug) || Object.hasOwn(appearance.palettes, slug))) {
    return { colors: `palette:${slug}`, problem: null }
  }
  const message = slug ? `${slug} names no palette, palette is used` : 'must be palette, black, white or palette:<slug>, palette is used'
  return { colors: 'palette', problem: { setting, message } }
}

/**
 * Reads the built-in palettes offered, `adt.builtinPalettes`.
 * @param value The raw value.
 * @param problems The problems found, completed in place.
 * @returns The slugs offered in the order of the menu, the default palette always among them.
 */
function readBuiltinPalettes (value: unknown, problems: PaletteProblem[]): string[] {
  const all = Object.keys(BUILTIN_PALETTES)
  if (value === undefined) {
    return all
  }
  if (!Array.isArray(value) || value.some(slug => typeof slug !== 'string')) {
    problems.push({ setting: 'adt.builtinPalettes', message: 'must be a list of built-in palettes, all are offered' })
    return all
  }
  for (const slug of value as string[]) {
    if (!Object.hasOwn(BUILTIN_PALETTES, slug)) {
      problems.push({ setting: 'adt.builtinPalettes', message: `${slug} names no built-in palette` })
    }
  }
  return all.filter(slug => slug === DEFAULT_PALETTE || (value as string[]).includes(slug))
}

/**
 * Reads the palettes of the configuration, `adt.palettes`.
 * @param value The raw value.
 * @param problems The problems found, completed in place.
 * @returns The palettes by slug, those without a valid mode left out.
 */
function readPalettes (value: unknown, problems: PaletteProblem[]): Record<string, PaletteDefinition> {
  if (value === undefined) {
    return {}
  }
  if (!isObject(value)) {
    problems.push({ setting: 'adt.palettes', message: 'must be a map of palettes' })
    return {}
  }
  const palettes: [string, PaletteDefinition][] = []
  for (const [slug, raw] of Object.entries(value)) {
    const setting = `adt.palettes.${slug}`
    if (slug === DEFAULT_PALETTE) {
      problems.push({ setting, message: 'is the palette of the devtool, it cannot be replaced' })
      continue
    }
    if (!isObject(raw)) {
      problems.push({ setting, message: 'must be a map' })
      continue
    }
    const replaced = Object.hasOwn(BUILTIN_PALETTES, slug) ? BUILTIN_PALETTES[slug] : undefined
    const palette: PaletteDefinition = { name: replaced?.name ?? slug, family: replaced?.family ?? CUSTOM_PALETTE_FAMILY }
    for (const [key, item] of Object.entries(raw)) {
      if (key === 'name' || key === 'family') {
        if (typeof item === 'string' && item.trim()) {
          palette[key] = item.trim()
        } else {
          problems.push({ setting: `${setting}.${key}`, message: 'must be a text' })
        }
      } else if (MODE_NAMES.includes(key as PaletteModeName)) {
        const mode = readMode(`${setting}.${key}`, item, problems)
        if (mode) {
          palette[key as PaletteModeName] = mode
        }
      } else {
        problems.push({ setting: `${setting}.${key}`, message: 'is unknown' })
      }
    }
    if (palette.light || palette.dark) {
      palettes.push([slug, palette])
    } else {
      problems.push({ setting, message: 'needs light or dark colors' })
    }
  }
  return Object.fromEntries(palettes)
}

/**
 * Reads the colors of a palette in one mode.
 * @param setting The setting of the mode.
 * @param value Its raw value.
 * @param problems The problems found, completed in place.
 * @returns The mode, null when it is not a map.
 */
function readMode (setting: string, value: unknown, problems: PaletteProblem[]): PaletteMode | null {
  if (!isObject(value)) {
    problems.push({ setting, message: 'must be a map of colors' })
    return null
  }
  const { terminal, editor, ...colors } = value
  const mode: PaletteMode = readColors(setting, colors, PALETTE_UI_KEYS, problems)
  if (terminal !== undefined) {
    const read = readTerminal(`${setting}.terminal`, terminal, problems)
    if (read) {
      mode.terminal = read
    }
  }
  if (editor !== undefined) {
    const read = readEditor(`${setting}.editor`, editor, problems)
    if (read) {
      mode.editor = read
    }
  }
  return mode
}

/**
 * Reads the colors of the terminals of a palette mode.
 * @param setting The setting of the terminals.
 * @param value Its raw value.
 * @param problems The problems found, completed in place.
 * @returns The colors, null when the value is not a map.
 */
function readTerminal (setting: string, value: unknown, problems: PaletteProblem[]): PaletteTerminal | null {
  if (!isObject(value)) {
    problems.push({ setting, message: 'must be a map of colors' })
    return null
  }
  const { info, ansi, ...colors } = value
  const terminal: PaletteTerminal = readColors(setting, colors, PALETTE_TERMINAL_KEYS, problems)
  if (isObject(info)) {
    terminal.info = readColors(`${setting}.info`, info, ['background', 'foreground'], problems)
  } else if (info !== undefined) {
    problems.push({ setting: `${setting}.info`, message: 'must be a map of colors' })
  }
  const colorList = readColorList(ansi)
  if (colorList?.length === ANSI_COLORS) {
    terminal.ansi = colorList
  } else if (ansi !== undefined) {
    problems.push({ setting: `${setting}.ansi`, message: `must be a list of ${ANSI_COLORS} colors` })
  }
  return terminal
}

/**
 * Reads the colors of the editor of a palette mode.
 * @param setting The setting of the editor.
 * @param value Its raw value.
 * @param problems The problems found, completed in place.
 * @returns The colors, null when the value is not a map.
 */
function readEditor (setting: string, value: unknown, problems: PaletteProblem[]): PaletteEditor | null {
  if (!isObject(value)) {
    problems.push({ setting, message: 'must be a map of colors' })
    return null
  }
  const { lineHighlightStyle, brackets, syntax, styles, ...colors } = value
  const editor: PaletteEditor = readColors(setting, colors, PALETTE_EDITOR_KEYS, problems)
  if (PALETTE_LINE_HIGHLIGHT_STYLES.includes(lineHighlightStyle as PaletteLineHighlightStyle)) {
    editor.lineHighlightStyle = lineHighlightStyle as PaletteLineHighlightStyle
  } else if (lineHighlightStyle !== undefined) {
    problems.push({ setting: `${setting}.lineHighlightStyle`, message: `must be ${PALETTE_LINE_HIGHLIGHT_STYLES.join(' or ')}` })
  }
  const bracketList = readColorList(brackets)
  if (bracketList && bracketList.length >= 1 && bracketList.length <= PALETTE_MAX_BRACKETS) {
    editor.brackets = bracketList
  } else if (brackets !== undefined) {
    problems.push({ setting: `${setting}.brackets`, message: `must be a list of 1 to ${PALETTE_MAX_BRACKETS} colors` })
  }
  if (isObject(syntax)) {
    editor.syntax = readColors(`${setting}.syntax`, syntax, PALETTE_SYNTAX_KEYS, problems)
  } else if (syntax !== undefined) {
    problems.push({ setting: `${setting}.syntax`, message: 'must be a map of colors' })
  }
  if (isObject(styles)) {
    editor.styles = readStyles(`${setting}.styles`, styles, problems)
  } else if (styles !== undefined) {
    problems.push({ setting: `${setting}.styles`, message: 'must be a map of font styles' })
  }
  return editor
}

/**
 * Reads colors of known names, the colors themselves checked by the interfaces.
 * @param setting The setting holding them.
 * @param value The raw colors by name.
 * @param keys The names known.
 * @param problems The problems found, completed in place.
 * @returns The colors that are texts, by name.
 */
function readColors<K extends string> (setting: string, value: Record<string, unknown>, keys: readonly K[], problems: PaletteProblem[]): Partial<Record<K, string>> {
  const colors: Partial<Record<K, string>> = {}
  for (const [key, color] of Object.entries(value)) {
    if (!keys.includes(key as K)) {
      problems.push({ setting: `${setting}.${key}`, message: 'is unknown' })
    } else if (typeof color === 'string') {
      colors[key as K] = color
    } else {
      problems.push({ setting: `${setting}.${key}`, message: 'is not a string' })
    }
  }
  return colors
}

/**
 * Reads a list of colors.
 * @param value The raw value.
 * @returns The colors, null when the value is not a list of texts.
 */
function readColorList (value: unknown): string[] | null {
  return Array.isArray(value) && value.every((color): color is string => typeof color === 'string') ? value : null
}

/**
 * Reads the font styles of the syntax.
 * @param setting The setting holding them.
 * @param value The raw styles by kind of text.
 * @param problems The problems found, completed in place.
 * @returns The valid styles by kind of text.
 */
function readStyles (setting: string, value: Record<string, unknown>, problems: PaletteProblem[]): PaletteEditor['styles'] {
  const styles: PaletteEditor['styles'] = {}
  for (const [key, style] of Object.entries(value)) {
    const words = typeof style === 'string' ? style.split(/\s+/).filter(Boolean) : null
    if (!PALETTE_SYNTAX_KEYS.includes(key as typeof PALETTE_SYNTAX_KEYS[number])) {
      problems.push({ setting: `${setting}.${key}`, message: 'is unknown' })
    } else if (words?.length && words.every(word => (PALETTE_FONT_STYLES as readonly string[]).includes(word))) {
      styles[key as typeof PALETTE_SYNTAX_KEYS[number]] = words.join(' ')
    } else {
      problems.push({ setting: `${setting}.${key}`, message: `must be ${PALETTE_FONT_STYLES.join(', ')} or several of them separated by spaces` })
    }
  }
  return styles
}

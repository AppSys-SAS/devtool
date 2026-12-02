import { BUILTIN_PALETTES } from './builtin-palettes.js'

/** The colors of the interface a palette may set, named after the CSS variables of the interface in camelCase. */
export const PALETTE_UI_KEYS = [
  'background',
  'foreground',
  'card',
  'cardForeground',
  'popover',
  'popoverForeground',
  'primary',
  'primaryForeground',
  'secondary',
  'secondaryForeground',
  'muted',
  'mutedForeground',
  'accent',
  'accentForeground',
  'destructive',
  'destructiveForeground',
  'valid',
  'validForeground',
  'border',
  'input',
  'ring',
  'sidebar',
  'sidebarForeground',
  'sidebarPrimary',
  'sidebarPrimaryForeground',
  'sidebarAccent',
  'sidebarAccentForeground',
  'sidebarBorder',
  'sidebarRing'
] as const

export type PaletteUiKey = (typeof PALETTE_UI_KEYS)[number]

/** The colors of the terminal a palette may set, besides its info lines and its 16 ANSI colors. */
export const PALETTE_TERMINAL_KEYS = ['background', 'foreground', 'cursor', 'selection'] as const

/** The colors of the editor a palette may set, besides its brackets and its syntax. */
export const PALETTE_EDITOR_KEYS = ['background', 'foreground', 'selection', 'lineHighlight', 'lineNumber', 'lineNumberActive', 'cursor'] as const

/** The kinds of text of the editor a palette may color. */
export const PALETTE_SYNTAX_KEYS = [
  'keyword',
  'control',
  'string',
  'escape',
  'regexp',
  'number',
  'comment',
  'docComment',
  'type',
  'function',
  'variable',
  'constant',
  'literal',
  'delimiter',
  'operator',
  'tag',
  'tagPunctuation',
  'attribute',
  'key',
  'yamlKey',
  'yamlValue',
  'anchor',
  'annotation',
  'heading',
  'link',
  'code',
  'invalid'
] as const

export type PaletteSyntaxKey = (typeof PALETTE_SYNTAX_KEYS)[number]

/** The words a font style of the syntax is made of, separated by spaces. */
export const PALETTE_FONT_STYLES = ['italic', 'bold', 'underline', 'strikethrough'] as const

/** How the line of the cursor is marked in the editor: with a background, or with a border only. */
export const PALETTE_LINE_HIGHLIGHT_STYLES = ['fill', 'border'] as const

export type PaletteLineHighlightStyle = (typeof PALETTE_LINE_HIGHLIGHT_STYLES)[number]

/** The most brackets of different depths a palette colors. */
export const PALETTE_MAX_BRACKETS = 6

/** The colors of the lines the devtool writes in a terminal. */
export interface PaletteInfoLine {
  background?: string
  foreground?: string
}

/** The colors of the terminals of a palette mode. */
export interface PaletteTerminal {
  background?: string
  foreground?: string
  cursor?: string
  selection?: string
  info?: PaletteInfoLine
  /** The 16 ANSI colors: black, red, green, yellow, blue, magenta, cyan, white, then their bright variants. */
  ansi?: string[]
}

/** The colors of the file editor of a palette mode. */
export interface PaletteEditor {
  background?: string
  foreground?: string
  selection?: string
  lineHighlight?: string
  lineHighlightStyle?: PaletteLineHighlightStyle
  lineNumber?: string
  lineNumberActive?: string
  cursor?: string
  /** The colors of the nested brackets, from the outermost. */
  brackets?: string[]
  syntax?: Partial<Record<PaletteSyntaxKey, string>>
  /** The font styles of the syntax, such as `italic` or `bold underline`. */
  styles?: Partial<Record<PaletteSyntaxKey, string>>
}

/** The colors of a palette in one mode, each optional, the missing ones derived from those given. */
export interface PaletteMode extends Partial<Record<PaletteUiKey, string>> {
  terminal?: PaletteTerminal
  editor?: PaletteEditor
}

export type PaletteModeName = 'light' | 'dark'

/** A palette of colors, in a light mode, a dark mode or both: a palette with one mode imposes it. */
export interface PaletteDefinition {
  name: string
  /** The group of the palette in the menu. */
  family: string
  light?: PaletteMode
  dark?: PaletteMode
}

/** The palette of the devtool, its own colors, always offered. */
export const DEFAULT_PALETTE = 'default'

/** The group of the palettes of the configuration declaring none. */
export const CUSTOM_PALETTE_FAMILY = 'Custom'

/**
 * Where the colors of the terminals or of the editor come from: the palette shown, the default dark or light
 * colors, or a given palette.
 */
export type PaletteColors = 'palette' | 'black' | 'white' | `palette:${string}`

/** The palettes offered to the interfaces. */
export interface AppearanceSettings {
  /** The palette of the interfaces choosing none. */
  palette: string
  /** The built-in palettes offered, by slug, in the order of the menu. */
  builtinPalettes: string[]
  /** The palettes of the configuration, by slug, one of them replacing the built-in palette of the same slug. */
  palettes: Record<string, PaletteDefinition>
}

/**
 * Gives the palettes offered when the configuration sets none: every built-in palette, the default one shown.
 * @returns The settings.
 */
export function defaultAppearance (): AppearanceSettings {
  return { palette: DEFAULT_PALETTE, builtinPalettes: Object.keys(BUILTIN_PALETTES), palettes: {} }
}

/** The settings of the file editor. */
export interface EditorSettings {
  /** Where the colors of the editor come from. */
  colors: PaletteColors
}

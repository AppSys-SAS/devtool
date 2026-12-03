import type { ITheme } from '@xterm/xterm'
import type { editor } from 'monaco-editor/editor'
import { type AppearanceSettings, BUILTIN_PALETTES, DEFAULT_PALETTE, PALETTE_EDITOR_KEYS, PALETTE_SYNTAX_KEYS, PALETTE_TERMINAL_KEYS, PALETTE_UI_KEYS, type PaletteColors, type PaletteDefinition, type PaletteEditor, type PaletteMode, type PaletteModeName, type PaletteSyntaxKey, type PaletteTerminal, type PaletteUiKey } from '@appsys-sas/devtool-shared'

/** A color as its red, green, blue and alpha channels, each from 0 to 255. */
export type Rgba = [number, number, number, number]

/** Reads a CSS color, giving null for a value that is not one. */
export type ColorReader = (color: string) => Rgba | null

/** The colors of the interface, as CSS colors. */
export type UiColors = Record<PaletteUiKey, string>

/** A background and the text on it. */
export interface SurfaceColors {
  background: string
  foreground: string
}

/** The colors of a terminal, as `#rrggbb`, the selection possibly `#rrggbbaa`. */
export interface TerminalColors {
  background: string
  foreground: string
  cursor: string
  selection: string
  /** The lines the devtool writes. */
  info: SurfaceColors
  /** The 16 ANSI colors. */
  ansi: string[]
}

/** The colors of the editor, as `#rrggbb`. */
export interface EditorColors {
  background: string
  foreground: string
  selection: string
  lineHighlight: string
  lineHighlightStyle?: PaletteEditor['lineHighlightStyle']
  lineNumber: string
  lineNumberActive: string
  cursor: string
  brackets?: (string | undefined)[]
  syntax?: Partial<Record<PaletteSyntaxKey, string>>
  styles?: Partial<Record<PaletteSyntaxKey, string>>
}

/** Every color of a palette mode, those it leaves out derived from those it gives. */
export interface ResolvedPaletteMode {
  ui: UiColors
  terminal: TerminalColors
  editor: EditorColors
}

/** A palette offered in the menu. */
export interface OfferedPalette {
  slug: string
  name: string
  /** The mode the palette imposes, null when it has both. */
  mode: PaletteModeName | null
}

/** The palettes of a family, in the order of the menu. */
export interface PaletteFamily {
  name: string
  palettes: OfferedPalette[]
}

/** The theme of the editors: a built-in Monaco theme, or one built from a palette. */
export interface EditorTheme {
  name: string
  /** The definition of the theme, null for a built-in one. */
  data: editor.IStandaloneThemeData | null
  /** Its background and text, null when the theme follows the page, as the built-in themes do with the default palette. */
  surface: SurfaceColors | null
}

/** The background and text of the built-in Monaco themes. */
const BUILTIN_EDITOR_SURFACES: Record<'vs' | 'vs-dark', SurfaceColors> = {
  'vs': { background: '#fffffe', foreground: '#000000' },
  'vs-dark': { background: '#1e1e1e', foreground: '#d4d4d4' }
}

/** The name of the Monaco theme built from a palette. */
export const PALETTE_EDITOR_THEME = 'devtool-palette'

/** The colors of the interface of the default palette, as its style sheet sets them. */
export const DEFAULT_UI_COLORS: Record<PaletteModeName, UiColors> = {
  light: {
    background: 'oklch(0.955 0 0)',
    foreground: 'oklch(0.145 0 0)',
    card: 'oklch(1 0 0)',
    cardForeground: 'oklch(0.145 0 0)',
    popover: 'oklch(1 0 0)',
    popoverForeground: 'oklch(0.145 0 0)',
    primary: 'oklch(0.205 0 0)',
    primaryForeground: 'oklch(0.985 0 0)',
    secondary: 'oklch(0.97 0 0)',
    secondaryForeground: 'oklch(0.205 0 0)',
    muted: 'oklch(0.97 0 0)',
    mutedForeground: 'oklch(0.556 0 0)',
    accent: 'oklch(0.935 0 0)',
    accentForeground: 'oklch(0.205 0 0)',
    destructive: 'oklch(0.577 0.245 27.325)',
    destructiveForeground: 'oklch(0.577 0.245 27.325)',
    valid: 'oklch(0.627 0.194 149.214)',
    validForeground: 'oklch(0.985 0 0)',
    border: 'oklch(0.885 0 0)',
    input: 'oklch(0.885 0 0)',
    ring: 'oklch(0.708 0 0)',
    sidebar: 'oklch(0.985 0 0)',
    sidebarForeground: 'oklch(0.145 0 0)',
    sidebarPrimary: 'oklch(0.205 0 0)',
    sidebarPrimaryForeground: 'oklch(0.985 0 0)',
    sidebarAccent: 'oklch(0.97 0 0)',
    sidebarAccentForeground: 'oklch(0.205 0 0)',
    sidebarBorder: 'oklch(0.885 0 0)',
    sidebarRing: 'oklch(0.708 0 0)'
  },
  dark: {
    background: 'oklch(0.145 0 0)',
    foreground: 'oklch(0.985 0 0)',
    card: 'oklch(0.205 0 0)',
    cardForeground: 'oklch(0.985 0 0)',
    popover: 'oklch(0.205 0 0)',
    popoverForeground: 'oklch(0.985 0 0)',
    primary: 'oklch(0.922 0 0)',
    primaryForeground: 'oklch(0.205 0 0)',
    secondary: 'oklch(0.269 0 0)',
    secondaryForeground: 'oklch(0.985 0 0)',
    muted: 'oklch(0.269 0 0)',
    mutedForeground: 'oklch(0.708 0 0)',
    accent: 'oklch(0.32 0 0)',
    accentForeground: 'oklch(0.985 0 0)',
    destructive: 'oklch(0.704 0.191 22.216)',
    destructiveForeground: 'oklch(0.637 0.237 25.331)',
    valid: 'oklch(0.696 0.17 162.48)',
    validForeground: 'oklch(0.145 0 0)',
    border: 'oklch(1 0 0 / 10%)',
    input: 'oklch(1 0 0 / 15%)',
    ring: 'oklch(0.556 0 0)',
    sidebar: 'oklch(0.205 0 0)',
    sidebarForeground: 'oklch(0.985 0 0)',
    sidebarPrimary: 'oklch(0.488 0.243 264.376)',
    sidebarPrimaryForeground: 'oklch(0.985 0 0)',
    sidebarAccent: 'oklch(0.269 0 0)',
    sidebarAccentForeground: 'oklch(0.985 0 0)',
    sidebarBorder: 'oklch(1 0 0 / 10%)',
    sidebarRing: 'oklch(0.556 0 0)'
  }
}

/**
 * The shares of the text color mixed into the cards for the surfaces and lines a palette leaves out, in percent:
 * close to the default palette in each mode.
 */
const SURFACE_SHARES: Record<PaletteModeName, Record<'muted' | 'accent' | 'border' | 'input' | 'mutedForeground', number>> = {
  light: { muted: 4, accent: 8, border: 13, input: 13, mutedForeground: 52 },
  dark: { muted: 8, accent: 14, border: 12, input: 18, mutedForeground: 65 }
}

/** The 16 ANSI colors of xterm, for a dark terminal. */
export const DARK_ANSI = ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf', '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec']

/** The 16 ANSI colors of the IntelliJ Light console, for a light terminal. */
export const LIGHT_ANSI = ['#000000', '#ce0505', '#067d17', '#b28c00', '#063fdb', '#b309b3', '#028e8e', '#929292', '#656565', '#ff1616', '#16b42c', '#ecc32c', '#2d61f0', '#e617e6', '#15c1c1', '#c9c9c9']

/** The colors of xterm, the terminal of the default palette. */
export const BLACK_TERMINAL: TerminalColors = {
  background: '#000000',
  foreground: '#ffffff',
  cursor: '#ffffff',
  selection: '#ffffff4d',
  info: { background: '#005fff', foreground: '#d7ffff' },
  ansi: DARK_ANSI
}

/** The colors of the IntelliJ Light console. */
export const WHITE_TERMINAL: TerminalColors = {
  background: '#ffffff',
  foreground: '#080808',
  cursor: '#000000',
  selection: '#a6d2ff',
  info: BLACK_TERMINAL.info,
  ansi: LIGHT_ANSI
}

/** The 256-color indexes the devtool writes its info lines with, as background and as text. */
const INFO_BACKGROUND_INDEX = 27
const INFO_FOREGROUND_INDEX = 195

/** The text color on light colored backgrounds. */
const NEAR_BLACK = '#0a0a0a'

/** The share of the primary color mixed into the background of a terminal for its selection, when none is given. */
const SELECTION_SHARE = 0.3

/** The xterm names of the 16 ANSI colors, in order. */
const ANSI_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const

/** The Monaco tokens and the syntax key coloring each, `null` for the text color. */
const MONACO_TOKENS: [string, PaletteSyntaxKey | null][] = [
  ['comment', 'comment'], ['comment.doc', 'docComment'], ['metatag.shell', 'comment'],
  ['keyword', 'keyword'], ['keyword.flow', 'control'], ['keyword.flow.scss', 'control'], ['keyword.json', 'literal'], ['keyword.yaml', 'literal'], ['keyword.md', 'heading'],
  ['string', 'string'], ['string.escape', 'escape'], ['string.html', 'string'], ['string.sql', 'string'], ['string.yaml', 'yamlValue'],
  ['string.key.json', 'key'], ['string.value.json', 'string'], ['string.link.md', 'link'], ['string.md', 'code'], ['variable.md', 'code'],
  ['number', 'number'], ['number.hex', 'number'], ['regexp', 'regexp'],
  ['type', 'type'], ['type.identifier', 'type'], ['type.yaml', 'yamlKey'], ['type.identifier.shell', 'function'],
  ['variable', 'variable'], ['variable.predefined', 'variable'], ['variable.parameter', 'variable'],
  ['constant', 'constant'], ['predefined.sql', 'constant'], ['namespace', 'anchor'],
  ['delimiter', 'delimiter'], ['delimiter.html', 'tagPunctuation'], ['delimiter.xml', 'tagPunctuation'],
  ['operator', 'operator'], ['operators', 'operator'], ['operator.scss', 'operator'], ['operator.sql', 'operator'], ['operator.swift', 'operator'],
  ['tag', 'tag'], ['tag.id.pug', 'tag'], ['tag.class.pug', 'tag'], ['meta.tag', 'tag'], ['meta.scss', 'annotation'],
  ['metatag', 'tag'], ['metatag.html', 'tag'], ['metatag.xml', 'tag'], ['metatag.content.html', 'tag'],
  ['attribute.name', 'attribute'], ['attribute.name.shell', null],
  ['attribute.value', 'string'], ['attribute.value.html', 'string'], ['attribute.value.xml', 'string'],
  ['attribute.value.number', 'number'], ['attribute.value.unit', 'number'], ['attribute.value.number.css', 'number'], ['attribute.value.unit.css', 'number'], ['attribute.value.hex.css', 'number'],
  ['key', 'key'], ['annotation', 'annotation'], ['invalid', 'invalid'], ['invalid.ts', 'annotation']
]

/**
 * Splits a `#rrggbb` or `#rrggbbaa` color into its channels.
 * @param color The color.
 * @returns The red, green and blue channels, from 0 to 255, and the alpha, from 0 to 1.
 */
function channels (color: string): [number, number, number, number] {
  const [red, green, blue] = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16))
  return [red, green, blue, color.length === 9 ? parseInt(color.slice(7, 9), 16) / 255 : 1]
}

/**
 * Writes channels as a color.
 * @param rgb The red, green and blue channels, from 0 to 255.
 * @returns The `#rrggbb` color.
 */
function fromChannels (rgb: number[]): string {
  return `#${rgb.map(channel => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`
}

/**
 * Flattens a translucent color over a background.
 * @param color The `#rrggbb` or `#rrggbbaa` color.
 * @param background The opaque background it is drawn on.
 * @returns The `#rrggbb` color as seen.
 */
export function opaque (color: string, background = '#000000'): string {
  const [red, green, blue, alpha] = channels(color)
  if (alpha >= 1) {
    return color.slice(0, 7)
  }
  const under = channels(background)
  return fromChannels([red, green, blue].map((channel, index) => channel * alpha + under[index] * (1 - alpha)))
}

/**
 * Mixes two colors in sRGB.
 * @param first The first color.
 * @param second The second color.
 * @param share The share of the second color, from 0 to 1.
 * @returns The `#rrggbb` mix.
 */
export function mix (first: string, second: string, share: number): string {
  const [from, to] = [channels(opaque(first)), channels(opaque(second))]
  return fromChannels([0, 1, 2].map(index => from[index] * (1 - share) + to[index] * share))
}

/**
 * Gives the relative luminance of a color.
 * @param color The `#rrggbb` color.
 * @returns The luminance, from 0 to 1.
 */
export function luminance (color: string): number {
  const [red, green, blue] = channels(color).slice(0, 3).map(channel => channel / 255).map(channel => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/**
 * Tells whether a background is dark enough to take light text.
 * @param color The `#rrggbb` background.
 * @returns Whether it is dark.
 */
export function isDark (color: string): boolean {
  return luminance(color) < 0.3
}

/**
 * Writes a color read by a reader as `#rrggbb`, or `#rrggbbaa` when translucent.
 * @param read The reader.
 * @param color The CSS color.
 * @returns The color, undefined when the reader cannot read it.
 */
function toHex (read: ColorReader, color: string | undefined): string | undefined {
  const rgba = color === undefined ? null : read(color)
  if (!rgba) {
    return undefined
  }
  const hex = fromChannels(rgba.slice(0, 3))
  return rgba[3] >= 255 ? hex : `${hex}${Math.round(rgba[3]).toString(16).padStart(2, '0')}`
}

/**
 * Gives the color a browser or an application shows around the interface: that of its sidebar, the card color of
 * the palette drawn over its background.
 * @param colors The interface colors of the palette shown, null for the default palette.
 * @param mode The mode shown.
 * @param read The reader of the colors.
 * @returns The `#rrggbb` color, null when it cannot be read.
 */
export function themeColorOf (colors: UiColors | null, mode: PaletteModeName, read: ColorReader): string | null {
  const ui = colors ?? DEFAULT_UI_COLORS[mode]
  const card = toHex(read, ui.card)
  if (!card) {
    return null
  }
  const background = toHex(read, ui.background)
  return opaque(card, background === undefined ? undefined : opaque(background))
}

/**
 * Gives the background color of the interface, opaque.
 * @param colors The interface colors of the palette shown, null for the default palette.
 * @param mode The mode shown.
 * @param read The reader of the colors.
 * @returns The `#rrggbb` color, null when it cannot be read.
 */
export function backgroundColorOf (colors: UiColors | null, mode: PaletteModeName, read: ColorReader): string | null {
  const background = toHex(read, (colors ?? DEFAULT_UI_COLORS[mode]).background)
  return background ? opaque(background) : null
}

/**
 * Writes a CSS mix of the text color into a surface color.
 * @param surface The surface color.
 * @param text The text color.
 * @param share The share of the text color, in percent.
 * @returns The CSS color.
 */
function surfaceMix (surface: string, text: string, share: number): string {
  return `color-mix(in oklab, ${surface} ${100 - share}%, ${text})`
}

/**
 * Picks the text color readable on a colored background: white, or near black on a light color.
 * @param read The reader of colors.
 * @param color The CSS background color.
 * @param fallback The color given when the background cannot be read.
 * @returns The CSS text color.
 */
function readableOn (read: ColorReader, color: string, fallback: string): string {
  const hex = toHex(read, color)
  if (!hex) {
    return fallback
  }
  const shade = luminance(opaque(hex)) + 0.05
  return 1.05 / shade >= shade / (luminance(NEAR_BLACK) + 0.05) ? '#ffffff' : NEAR_BLACK
}

/**
 * Keeps the colors of a palette mode a reader reads, dropping the others along with the keys it does not know.
 * @param mode The palette mode, as the configuration gives it.
 * @param read The reader of colors.
 * @returns The palette mode with valid colors only.
 */
export function validPaletteMode (mode: PaletteMode, read: ColorReader): PaletteMode {
  /**
   * Tells whether a value is a color the reader reads.
   * @param value The value.
   * @returns Whether it is one.
   */
  const valid = (value: unknown): value is string => typeof value === 'string' && read(value) !== null
  /**
   * Keeps the valid colors of known names.
   * @param source The colors by name.
   * @param keys The names known.
   * @returns The valid colors by name.
   */
  const pick = <K extends string>(source: Partial<Record<K, unknown>> | undefined, keys: readonly K[]): Partial<Record<K, string>> =>
    Object.fromEntries(keys.flatMap(key => (valid(source?.[key]) ? [[key, source[key]]] : []))) as Partial<Record<K, string>>
  const result: PaletteMode = pick(mode, PALETTE_UI_KEYS)
  if (mode.terminal) {
    const { info, ansi } = mode.terminal
    result.terminal = {
      ...pick(mode.terminal, PALETTE_TERMINAL_KEYS),
      ...(info ? { info: pick(info, ['background', 'foreground']) } : {}),
      ...(Array.isArray(ansi) && ansi.length === ANSI_NAMES.length ? { ansi: ansi.map(color => (valid(color) ? color : '')) } : {})
    }
  }
  if (mode.editor) {
    const { lineHighlightStyle, brackets, syntax, styles } = mode.editor
    result.editor = {
      ...pick(mode.editor, PALETTE_EDITOR_KEYS),
      ...(lineHighlightStyle === 'fill' || lineHighlightStyle === 'border' ? { lineHighlightStyle } : {}),
      ...(Array.isArray(brackets) ? { brackets: brackets.map(color => (valid(color) ? color : '')) } : {}),
      ...(syntax ? { syntax: pick(syntax, PALETTE_SYNTAX_KEYS) } : {}),
      ...(styles ? { styles: Object.fromEntries(PALETTE_SYNTAX_KEYS.flatMap(key => (typeof styles[key] === 'string' ? [[key, styles[key]]] : []))) } : {})
    }
  }
  return result
}

/**
 * Gives every color of the interface of a palette mode: the surfaces it leaves out mix its text into its cards, the
 * text on colored backgrounds is the readable one, and only the status colors and a missing background or text take
 * those of the default palette.
 * @param mode The palette mode, valid colors only.
 * @param name Whether the mode is light or dark.
 * @param read The reader of colors.
 * @returns The colors.
 */
export function resolveUiColors (mode: PaletteMode, name: PaletteModeName, read: ColorReader): UiColors {
  const base = DEFAULT_UI_COLORS[name]
  const shares = SURFACE_SHARES[name]
  const background = mode.background ?? base.background
  const foreground = mode.foreground ?? base.foreground
  const card = mode.card ?? background
  const primary = mode.primary ?? base.primary
  const primaryForeground = mode.primaryForeground ?? readableOn(read, primary, base.primaryForeground)
  const muted = mode.muted ?? surfaceMix(card, foreground, shares.muted)
  const accent = mode.accent ?? surfaceMix(card, foreground, shares.accent)
  const destructive = mode.destructive ?? base.destructive
  const valid = mode.valid ?? base.valid
  const border = mode.border ?? surfaceMix(card, foreground, shares.border)
  const ring = mode.ring ?? primary
  return {
    background,
    foreground,
    card,
    cardForeground: mode.cardForeground ?? foreground,
    popover: mode.popover ?? card,
    popoverForeground: mode.popoverForeground ?? foreground,
    primary,
    primaryForeground,
    secondary: mode.secondary ?? muted,
    secondaryForeground: mode.secondaryForeground ?? foreground,
    muted,
    mutedForeground: mode.mutedForeground ?? surfaceMix(card, foreground, shares.mutedForeground),
    accent,
    accentForeground: mode.accentForeground ?? foreground,
    destructive,
    destructiveForeground: mode.destructiveForeground ?? destructive,
    valid,
    validForeground: mode.validForeground ?? readableOn(read, valid, base.validForeground),
    border,
    input: mode.input ?? surfaceMix(card, foreground, shares.input),
    ring,
    sidebar: mode.sidebar ?? card,
    sidebarForeground: mode.sidebarForeground ?? foreground,
    sidebarPrimary: mode.sidebarPrimary ?? primary,
    sidebarPrimaryForeground: mode.sidebarPrimaryForeground ?? primaryForeground,
    sidebarAccent: mode.sidebarAccent ?? accent,
    sidebarAccentForeground: mode.sidebarAccentForeground ?? foreground,
    sidebarBorder: mode.sidebarBorder ?? border,
    sidebarRing: mode.sidebarRing ?? ring
  }
}

/**
 * Gives every color of the terminals of a palette mode: those it leaves out come from its editor, else from its
 * interface; the cursor from its primary color, the selection from its primary color over the background, the info
 * lines from its hover and primary colors, the ANSI colors from the default ones of a dark or light terminal.
 * @param mode The palette mode, valid colors only.
 * @param ui The colors of its interface.
 * @param read The reader of colors.
 * @returns The colors.
 */
export function resolveTerminalColors (mode: PaletteMode, ui: UiColors, read: ColorReader): TerminalColors {
  const terminal: PaletteTerminal = mode.terminal ?? {}
  const editor: PaletteEditor = mode.editor ?? {}
  /**
   * Writes a color as hex.
   * @param value The CSS color.
   * @param fallback The hex color given when the value is missing or unread.
   * @returns The hex color.
   */
  const color = (value: string | undefined, fallback: string): string => toHex(read, value) ?? fallback
  const background = opaque(color(terminal.background ?? editor.background ?? ui.background, BLACK_TERMINAL.background))
  /**
   * Writes a color as hex, as seen over the background.
   * @param value The CSS color.
   * @param fallback The hex color given when the value is missing or unread.
   * @returns The opaque hex color.
   */
  const seen = (value: string | undefined, fallback: string): string => opaque(color(value, fallback), background)
  const primary = seen(ui.primary, BLACK_TERMINAL.cursor)
  const ansi = isDark(background) ? DARK_ANSI : LIGHT_ANSI
  return {
    background,
    foreground: seen(terminal.foreground ?? editor.foreground ?? ui.foreground, BLACK_TERMINAL.foreground),
    cursor: seen(terminal.cursor ?? editor.cursor, primary),
    selection: color(terminal.selection ?? editor.selection, mix(background, primary, SELECTION_SHARE)),
    info: {
      background: seen(terminal.info?.background ?? ui.accent, BLACK_TERMINAL.info.background),
      foreground: seen(terminal.info?.foreground, primary)
    },
    ansi: ansi.map((fallback, index) => seen(terminal.ansi?.[index] || undefined, fallback))
  }
}

/**
 * Gives every color of the editor of a palette mode: those it leaves out come from its terminals, the line of the
 * cursor and the line numbers mix its text into its background.
 * @param mode The palette mode, valid colors only.
 * @param terminal The colors of its terminals.
 * @param read The reader of colors.
 * @returns The colors, with the syntax of the mode when it gives one.
 */
export function resolveEditorColors (mode: PaletteMode, terminal: TerminalColors, read: ColorReader): EditorColors {
  const editor: PaletteEditor = mode.editor ?? {}
  const background = opaque(toHex(read, editor.background) ?? terminal.background)
  /**
   * Writes a color as hex, as seen over the background.
   * @param value The CSS color.
   * @returns The opaque hex color, undefined when the value is missing or unread.
   */
  const seen = (value: string | undefined): string | undefined => {
    const hex = toHex(read, value)
    return hex && opaque(hex, background)
  }
  const foreground = seen(editor.foreground) ?? terminal.foreground
  const syntax = editor.syntax && Object.fromEntries(Object.entries(editor.syntax).flatMap(([key, value]) => {
    const hex = seen(value)
    return hex ? [[key, hex]] : []
  }))
  return {
    background,
    foreground,
    selection: seen(editor.selection) ?? opaque(terminal.selection, background),
    lineHighlight: seen(editor.lineHighlight) ?? mix(background, foreground, isDark(background) ? 0.06 : 0.04),
    ...(editor.lineHighlightStyle ? { lineHighlightStyle: editor.lineHighlightStyle } : {}),
    lineNumber: seen(editor.lineNumber) ?? mix(background, foreground, 0.45),
    lineNumberActive: seen(editor.lineNumberActive) ?? foreground,
    cursor: seen(editor.cursor) ?? terminal.cursor,
    ...(editor.brackets ? { brackets: editor.brackets.map(seen) } : {}),
    ...(syntax ? { syntax } : {}),
    ...(editor.styles ? { styles: editor.styles } : {})
  }
}

/**
 * Gives every color of a palette mode, those it leaves out derived from those it gives.
 * @param mode The palette mode, as the configuration gives it.
 * @param name Whether the mode is light or dark.
 * @param read The reader of colors.
 * @returns The colors of the interface, of the terminals and of the editor.
 */
export function resolvePaletteMode (mode: PaletteMode, name: PaletteModeName, read: ColorReader): ResolvedPaletteMode {
  const valid = validPaletteMode(mode, read)
  const ui = resolveUiColors(valid, name, read)
  const terminal = resolveTerminalColors(valid, ui, read)
  return { ui, terminal, editor: resolveEditorColors(valid, terminal, read) }
}

/**
 * Builds the xterm theme of terminal colors, the info lines on their 256-color indexes and the border of the overview
 * ruler of the background.
 * @param colors The colors.
 * @returns The theme.
 */
export function xtermTheme (colors: TerminalColors): ITheme {
  const extendedAnsi: string[] = []
  extendedAnsi[INFO_BACKGROUND_INDEX - ANSI_NAMES.length] = colors.info.background
  extendedAnsi[INFO_FOREGROUND_INDEX - ANSI_NAMES.length] = colors.info.foreground
  return {
    background: colors.background,
    foreground: colors.foreground,
    cursor: colors.cursor,
    cursorAccent: colors.background,
    selectionBackground: colors.selection,
    overviewRulerBorder: colors.background,
    ...Object.fromEntries(ANSI_NAMES.map((name, index) => [name, colors.ansi[index]])),
    extendedAnsi
  }
}

/**
 * Builds the Monaco theme of editor colors, on the syntax of the light or dark built-in theme: each kind of text the
 * colors give a color or a font style replaces that of the built-in theme, a style alone keeping its color.
 * @param colors The colors.
 * @returns The theme.
 */
export function monacoTheme (colors: EditorColors): editor.IStandaloneThemeData {
  /**
   * Writes a hex color as Monaco rules take it.
   * @param color The `#rrggbb` color.
   * @returns The `rrggbb` digits.
   */
  const strip = (color: string): string => color.slice(1, 7)
  const rules: editor.ITokenThemeRule[] = [{ token: '', foreground: strip(colors.foreground), background: strip(colors.background) }]
  for (const [token, key] of MONACO_TOKENS) {
    const color = key ? colors.syntax?.[key] : colors.syntax && colors.foreground
    const style = key ? colors.styles?.[key] : undefined
    if (color || style) {
      rules.push({ token, ...(color ? { foreground: strip(color) } : {}), fontStyle: style || '' })
    }
  }
  const guide = mix(colors.background, colors.foreground, 0.12)
  return {
    base: isDark(colors.background) ? 'vs-dark' : 'vs',
    inherit: true,
    rules,
    colors: {
      'editor.background': colors.background,
      'editor.foreground': colors.foreground,
      'editorCursor.foreground': colors.cursor,
      'editor.selectionBackground': colors.selection,
      'editor.inactiveSelectionBackground': mix(colors.selection, colors.background, 0.4),
      'editor.lineHighlightBackground': colors.lineHighlightStyle === 'border' ? colors.background : colors.lineHighlight,
      'editor.lineHighlightBorder': colors.lineHighlight,
      'editorLineNumber.foreground': colors.lineNumber,
      'editorLineNumber.activeForeground': colors.lineNumberActive,
      'editorGutter.background': colors.background,
      'editorIndentGuide.background1': guide,
      'editorIndentGuide.activeBackground1': mix(colors.background, colors.foreground, 0.3),
      'editorWhitespace.foreground': guide,
      ...Object.fromEntries((colors.brackets ?? []).flatMap((color, index) => (color ? [[`editorBracketHighlight.foreground${index + 1}`, color]] : [])))
    }
  }
}

/**
 * Lists the palettes offered, grouped by family in the order of the menu: the built-in palettes offered, each replaced
 * by the palette of the configuration of the same slug, then the other palettes of the configuration.
 * @param appearance The palettes of the configuration.
 * @returns The families of palettes.
 */
export function offeredPalettes (appearance: AppearanceSettings): PaletteFamily[] {
  const slugs = [...appearance.builtinPalettes, ...Object.keys(appearance.palettes).filter(slug => !appearance.builtinPalettes.includes(slug))]
  const families: PaletteFamily[] = []
  for (const slug of slugs) {
    const definition = paletteNamed(appearance, slug)
    if (!definition) {
      continue
    }
    let family = families.find(item => item.name === definition.family)
    if (!family) {
      family = { name: definition.family, palettes: [] }
      families.push(family)
    }
    family.palettes.push({ slug, name: definition.name, mode: imposedMode(definition) })
  }
  return families
}

/**
 * Finds a palette, a palette of the configuration taking the place of the built-in one of the same slug.
 * @param appearance The palettes of the configuration.
 * @param slug The slug.
 * @returns The palette, undefined when none has the slug.
 */
export function paletteNamed (appearance: AppearanceSettings, slug: string): PaletteDefinition | undefined {
  if (Object.hasOwn(appearance.palettes, slug)) {
    return appearance.palettes[slug]
  }
  return Object.hasOwn(BUILTIN_PALETTES, slug) ? BUILTIN_PALETTES[slug] : undefined
}

/**
 * Picks the palette shown: the one chosen in the browser while offered, else the one of the configuration, else the
 * default one.
 * @param choice The palette chosen in the browser, null when none is.
 * @param appearance The palettes of the configuration.
 * @returns The slug of the palette.
 */
export function shownPalette (choice: string | null, appearance: AppearanceSettings): string {
  const offered = new Set(offeredPalettes(appearance).flatMap(family => family.palettes.map(palette => palette.slug)))
  return [choice, appearance.palette].find((slug): slug is string => slug !== null && offered.has(slug)) ?? DEFAULT_PALETTE
}

/**
 * Tells the mode a palette imposes: its only mode.
 * @param definition The palette.
 * @returns The mode, null when the palette has both.
 */
export function imposedMode (definition: PaletteDefinition): PaletteModeName | null {
  if (definition.light && definition.dark) {
    return null
  }
  return definition.light ? 'light' : 'dark'
}

/**
 * Gives every color of a palette in a mode, or in its only mode.
 * @param definition The palette, none of its colors for the default palette.
 * @param slug Its slug.
 * @param mode The mode shown.
 * @param read The reader of colors.
 * @returns The colors, null for the default palette.
 */
function resolvePalette (definition: PaletteDefinition, slug: string, mode: PaletteModeName, read: ColorReader): ResolvedPaletteMode | null {
  if (slug === DEFAULT_PALETTE) {
    return null
  }
  const name = imposedMode(definition) ?? mode
  return resolvePaletteMode(definition[name] ?? {}, name, read)
}

/**
 * Gives every color of the palette shown in a mode.
 * @param appearance The palettes of the configuration.
 * @param slug The palette shown.
 * @param mode The mode shown.
 * @param read The reader of colors.
 * @returns The colors, null for the default palette, which sets none.
 */
export function shownColors (appearance: AppearanceSettings, slug: string, mode: PaletteModeName, read: ColorReader): ResolvedPaletteMode | null {
  const definition = paletteNamed(appearance, slug)
  return definition ? resolvePalette(definition, slug, mode, read) : null
}

/**
 * Finds the palette the colors of the terminals or of the editor come from.
 * @param colors Where the colors come from.
 * @param appearance The palettes of the configuration.
 * @param shown The palette shown.
 * @returns The palette and its slug, null for the default dark or light colors and for an unknown palette.
 */
function colorsPalette (colors: PaletteColors, appearance: AppearanceSettings, shown: string): { slug: string, definition: PaletteDefinition } | null {
  if (colors === 'black' || colors === 'white') {
    return null
  }
  const named = colors.startsWith('palette:') ? colors.slice('palette:'.length) : shown
  const slug = paletteNamed(appearance, named) ? named : shown
  const definition = paletteNamed(appearance, slug)
  return definition ? { slug, definition } : null
}

/**
 * Gives the colors of the terminals: those of xterm or of the IntelliJ Light console, else those of a palette in the
 * mode shown, the default palette keeping those of xterm.
 * @param colors Where the colors come from.
 * @param appearance The palettes of the configuration.
 * @param shown The palette shown.
 * @param mode The mode shown.
 * @param read The reader of colors.
 * @returns The colors.
 */
export function terminalColorsOf (colors: PaletteColors, appearance: AppearanceSettings, shown: string, mode: PaletteModeName, read: ColorReader): TerminalColors {
  const palette = colorsPalette(colors, appearance, shown)
  if (!palette) {
    return colors === 'white' ? WHITE_TERMINAL : BLACK_TERMINAL
  }
  return resolvePalette(palette.definition, palette.slug, mode, read)?.terminal ?? BLACK_TERMINAL
}

/**
 * Gives the theme of the editors: the built-in dark or light theme of Monaco, else one built from a palette in the
 * mode shown, the default palette keeping the built-in theme of the mode.
 * @param colors Where the colors come from.
 * @param appearance The palettes of the configuration.
 * @param shown The palette shown.
 * @param mode The mode shown.
 * @param read The reader of colors.
 * @returns The theme.
 */
export function editorThemeOf (colors: PaletteColors, appearance: AppearanceSettings, shown: string, mode: PaletteModeName, read: ColorReader): EditorTheme {
  const palette = colorsPalette(colors, appearance, shown)
  const resolved = palette && resolvePalette(palette.definition, palette.slug, mode, read)
  if (resolved) {
    return { name: PALETTE_EDITOR_THEME, data: monacoTheme(resolved.editor), surface: { background: resolved.editor.background, foreground: resolved.editor.foreground } }
  }
  const name = colors === 'black' || (colors !== 'white' && mode === 'dark') ? 'vs-dark' : 'vs'
  return { name, data: null, surface: palette && shown === DEFAULT_PALETTE ? null : BUILTIN_EDITOR_SURFACES[name] }
}

/**
 * Builds a reader of CSS colors drawing them on a canvas, keeping what it read.
 * @returns The reader, giving null for what the browser does not take as a color.
 */
export function canvasColorReader (): ColorReader {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const litmus = context?.createLinearGradient(0, 0, 1, 1)
  const known = new Map<string, Rgba | null>()
  if (context) {
    context.globalCompositeOperation = 'copy'
  }
  /**
   * Reads a CSS color.
   * @param color The color.
   * @returns Its channels, null when the browser does not take it as a color.
   */
  return (color: string): Rgba | null => {
    const cached = known.get(color)
    if (cached !== undefined) {
      return cached
    }
    let rgba: Rgba | null = null
    if (context && litmus && CSS.supports('color', color)) {
      context.fillStyle = litmus
      context.fillStyle = color
      if (typeof context.fillStyle === 'string') {
        context.fillRect(0, 0, 1, 1)
        const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
        rgba = [red, green, blue, alpha]
      }
    }
    known.set(color, rgba)
    return rgba
  }
}

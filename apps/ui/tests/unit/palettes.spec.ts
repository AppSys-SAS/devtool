import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { type AppearanceSettings, BUILTIN_PALETTES, PALETTE_UI_KEYS, type PaletteDefinition } from '@appsys-sas/devtool-shared'
import {
  BLACK_TERMINAL, type ColorReader, DARK_ANSI, DEFAULT_UI_COLORS, editorThemeOf, LIGHT_ANSI, mix, monacoTheme, offeredPalettes, PALETTE_EDITOR_THEME, resolvePaletteMode, shownColors, shownPalette,
  terminalColorsOf, themeColorOf, WHITE_TERMINAL, xtermTheme
} from '@/lib/palettes'

/**
 * Reads `#rrggbb` and `#rrggbbaa` colors only, as a browser reading every color would.
 * @param color - The color.
 * @returns The channels, null for anything else.
 */
const read: ColorReader = color => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(color)
  return match ? [1, 2, 3, 4].map(index => parseInt(match[index] ?? 'ff', 16)) as [number, number, number, number] : null
}

/**
 * Builds the palettes of a configuration.
 * @param settings - What differs from the defaults.
 * @returns The palettes.
 */
function appearanceOf (settings: Partial<AppearanceSettings> = {}): AppearanceSettings {
  return { palette: 'default', builtinPalettes: Object.keys(BUILTIN_PALETTES), palettes: {}, ...settings }
}

const SIMPLE: PaletteDefinition = { name: 'Simple', family: 'Team', dark: { background: '#101418', foreground: '#e6edf3', primary: '#7aa2f7' } }

describe('resolvePaletteMode', () => {
  it('derives every color of a palette giving only its background, text and primary color from them', () => {
    const { ui, terminal, editor } = resolvePaletteMode(SIMPLE.dark ?? {}, 'dark', read)
    expect(Object.keys(ui).sort()).toEqual([...PALETTE_UI_KEYS].sort())
    for (const key of ['card', 'popover', 'sidebar', 'muted', 'secondary', 'accent', 'sidebarAccent', 'border', 'input', 'sidebarBorder', 'mutedForeground'] as const) {
      expect(ui[key]).not.toBe(DEFAULT_UI_COLORS.dark[key])
      expect(ui[key]).toContain('#101418')
    }
    expect(ui.muted).toBe('color-mix(in oklab, #101418 92%, #e6edf3)')
    expect(ui.accent).toBe('color-mix(in oklab, #101418 86%, #e6edf3)')
    expect(ui).toMatchObject({ cardForeground: '#e6edf3', ring: '#7aa2f7', sidebarPrimary: '#7aa2f7', primaryForeground: '#0a0a0a', destructive: DEFAULT_UI_COLORS.dark.destructive, valid: DEFAULT_UI_COLORS.dark.valid })
    expect(terminal).toMatchObject({ background: '#101418', foreground: '#e6edf3', cursor: '#7aa2f7', selection: mix('#101418', '#7aa2f7', 0.3), ansi: DARK_ANSI })
    expect(terminal.info.foreground).toBe('#7aa2f7')
    expect(editor).toEqual({
      background: '#101418',
      foreground: '#e6edf3',
      selection: terminal.selection,
      lineHighlight: mix('#101418', '#e6edf3', 0.06),
      lineNumber: mix('#101418', '#e6edf3', 0.45),
      lineNumberActive: '#e6edf3',
      cursor: '#7aa2f7'
    })
    const theme = monacoTheme(editor)
    expect(theme.base).toBe('vs-dark')
    expect(theme.rules).toEqual([{ token: '', foreground: 'e6edf3', background: '101418' }])
  })

  it('takes the light ANSI colors, white text on a dark primary color and the light editor for a light palette', () => {
    const { ui, terminal, editor } = resolvePaletteMode({ background: '#fafafa', foreground: '#202020', primary: '#1d4ed8' }, 'light', read)
    expect(ui.primaryForeground).toBe('#ffffff')
    expect(ui.muted).toBe('color-mix(in oklab, #fafafa 96%, #202020)')
    expect(terminal.ansi).toEqual(LIGHT_ANSI)
    expect(monacoTheme(editor).base).toBe('vs')
  })

  it('takes the default background and text of the mode when a palette gives none', () => {
    const { ui } = resolvePaletteMode({ primary: '#7aa2f7' }, 'light', read)
    expect(ui.background).toBe(DEFAULT_UI_COLORS.light.background)
    expect(ui.foreground).toBe(DEFAULT_UI_COLORS.light.foreground)
  })

  it('takes the terminal colors from the editor colors, and the editor colors from the terminal colors', () => {
    const fromEditor = resolvePaletteMode({ background: '#ffffff', editor: { background: '#202124', foreground: '#e8eaed', cursor: '#8ab4f8' } }, 'dark', read)
    expect(fromEditor.terminal).toMatchObject({ background: '#202124', foreground: '#e8eaed', cursor: '#8ab4f8' })
    const fromTerminal = resolvePaletteMode({ terminal: { background: '#0d1117', foreground: '#c9d1d9', selection: '#264f78' } }, 'dark', read)
    expect(fromTerminal.editor).toMatchObject({ background: '#0d1117', foreground: '#c9d1d9', selection: '#264f78' })
  })

  it('leaves out the values that are not colors and derives them instead', () => {
    const valid = resolvePaletteMode({ background: '#101418', foreground: '#e6edf3', primary: '#7aa2f7' }, 'dark', read)
    const ansi = [...DARK_ANSI]
    ansi[1] = 'red-ish'
    const { ui, terminal, editor } = resolvePaletteMode({
      background: '#101418',
      foreground: '#e6edf3',
      primary: '#7aa2f7',
      card: 'nope',
      terminal: { cursor: 'url(x)', ansi },
      editor: { brackets: ['#ff0000', 'bad'], syntax: { keyword: 'bad', string: '#a5d6ff' } }
    }, 'dark', read)
    expect(ui).toEqual(valid.ui)
    expect(terminal.cursor).toBe('#7aa2f7')
    expect(terminal.ansi).toEqual(DARK_ANSI)
    expect(editor.brackets).toEqual(['#ff0000', undefined])
    expect(editor.syntax).toEqual({ string: '#a5d6ff' })
    expect(monacoTheme(editor).rules.map(rule => rule.token)).not.toContain('keyword')
  })

  it('flattens translucent colors over the background, keeping the selection translucent', () => {
    const { terminal } = resolvePaletteMode({ terminal: { background: '#000000', foreground: '#ffffff80', selection: '#ffffff40' } }, 'dark', read)
    expect(terminal.foreground).toBe('#808080')
    expect(terminal.selection).toBe('#ffffff40')
  })
})

describe('monacoTheme', () => {
  it('applies the font styles of a palette giving no syntax colors, on the colors of the built-in theme', () => {
    const { editor } = resolvePaletteMode({ ...SIMPLE.dark, editor: { styles: { comment: 'italic', heading: 'bold' } } }, 'dark', read)
    expect(monacoTheme(editor).rules).toEqual([
      { token: '', foreground: 'e6edf3', background: '101418' },
      { token: 'comment', fontStyle: 'italic' },
      { token: 'metatag.shell', fontStyle: 'italic' },
      { token: 'keyword.md', fontStyle: 'bold' }
    ])
  })

  it('applies the font style of a kind of text the syntax colors leave out, without a color', () => {
    const { editor } = resolvePaletteMode({ ...SIMPLE.dark, editor: { syntax: { keyword: '#c792ea' }, styles: { keyword: 'bold', comment: 'italic' } } }, 'dark', read)
    const rules = monacoTheme(editor).rules
    expect(rules).toContainEqual({ token: 'keyword', foreground: 'c792ea', fontStyle: 'bold' })
    expect(rules).toContainEqual({ token: 'comment', fontStyle: 'italic' })
    expect(rules).toContainEqual({ token: 'attribute.name.shell', foreground: 'e6edf3', fontStyle: '' })
    expect(rules.map(rule => rule.token)).not.toContain('string')
  })
})

describe('xtermTheme', () => {
  it('keeps the colors of xterm for the black terminal, the info lines on their 256-color indexes', () => {
    const theme = xtermTheme(BLACK_TERMINAL)
    expect(theme).toMatchObject({ background: '#000000', foreground: '#ffffff', cursor: '#ffffff', selectionBackground: '#ffffff4d', overviewRulerBorder: '#000000', black: '#2e3436', brightWhite: '#eeeeec' })
    expect(theme.extendedAnsi).toHaveLength(180)
    expect(theme.extendedAnsi?.[27 - 16]).toBe('#005fff')
    expect(theme.extendedAnsi?.[195 - 16]).toBe('#d7ffff')
    expect(Object.keys(theme.extendedAnsi ?? [])).toEqual(['11', '179'])
  })
})

describe('palette choice', () => {
  it('shows the palette chosen in the browser while offered, else the one of the configuration, else the default one', () => {
    expect(shownPalette('nord', appearanceOf())).toBe('nord')
    expect(shownPalette('gone', appearanceOf({ palette: 'dracula' }))).toBe('dracula')
    expect(shownPalette('nord', appearanceOf({ palette: 'dracula', builtinPalettes: ['default', 'dracula'] }))).toBe('dracula')
    expect(shownPalette(null, appearanceOf({ palette: 'gone' }))).toBe('default')
    expect(shownPalette('simple', appearanceOf({ builtinPalettes: ['default'], palettes: { simple: SIMPLE } }))).toBe('simple')
    expect(shownPalette('simple', appearanceOf())).toBe('default')
  })

  it('groups the palettes offered by family, a palette of the configuration replacing the built-in one of its slug', () => {
    const families = offeredPalettes(appearanceOf({ builtinPalettes: ['default', 'nord', 'dracula'], palettes: { nord: { ...SIMPLE, name: 'Team Nord' }, simple: SIMPLE } }))
    expect(families).toEqual([
      { name: 'Devtool', palettes: [{ slug: 'default', name: 'Default', mode: null }] },
      { name: 'Team', palettes: [{ slug: 'nord', name: 'Team Nord', mode: 'dark' }, { slug: 'simple', name: 'Simple', mode: 'dark' }] },
      { name: 'JetBrains', palettes: [{ slug: 'dracula', name: 'Dracula', mode: 'dark' }] }
    ])
  })

  it('resolves a built-in palette copied into the configuration as the built-in palette', () => {
    const appearance = appearanceOf({ palettes: { copy: BUILTIN_PALETTES['material-oceanic'] } })
    expect(shownColors(appearance, 'copy', 'light', read)).toEqual(shownColors(appearance, 'material-oceanic', 'light', read))
  })

  it('sets no color with the default palette, its terminal black and its editor the built-in theme of the mode', () => {
    const appearance = appearanceOf()
    expect(shownColors(appearance, 'default', 'dark', read)).toBeNull()
    expect(terminalColorsOf('palette', appearance, 'default', 'light', read)).toBe(BLACK_TERMINAL)
    expect(editorThemeOf('palette', appearance, 'default', 'dark', read)).toEqual({ name: 'vs-dark', data: null, surface: null })
    expect(editorThemeOf('palette', appearance, 'default', 'light', read)).toEqual({ name: 'vs', data: null, surface: null })
  })

  it('gives the terminals and the editor the colors asked for whatever the palette shown', () => {
    const appearance = appearanceOf({ palettes: { simple: SIMPLE } })
    expect(terminalColorsOf('black', appearance, 'simple', 'dark', read)).toBe(BLACK_TERMINAL)
    expect(terminalColorsOf('white', appearance, 'simple', 'dark', read)).toBe(WHITE_TERMINAL)
    expect(editorThemeOf('black', appearance, 'simple', 'light', read)).toEqual({ name: 'vs-dark', data: null, surface: { background: '#1e1e1e', foreground: '#d4d4d4' } })
    expect(editorThemeOf('white', appearance, 'default', 'dark', read)).toEqual({ name: 'vs', data: null, surface: { background: '#fffffe', foreground: '#000000' } })
    expect(editorThemeOf('palette:default', appearance, 'simple', 'dark', read).surface).toEqual({ background: '#1e1e1e', foreground: '#d4d4d4' })
    expect(terminalColorsOf('palette:simple', appearance, 'default', 'light', read).background).toBe('#101418')
    expect(terminalColorsOf('palette:default', appearance, 'simple', 'dark', read)).toBe(BLACK_TERMINAL)
    expect(terminalColorsOf('palette', appearance, 'simple', 'dark', read).background).toBe('#101418')
    const editor = editorThemeOf('palette:simple', appearance, 'default', 'light', read)
    expect(editor.name).toBe(PALETTE_EDITOR_THEME)
    expect(editor.data?.colors['editor.background']).toBe('#101418')
    expect(editor.surface).toEqual({ background: '#101418', foreground: '#e6edf3' })
  })

  it('falls back to the palette shown when the palette of the terminals is gone', () => {
    const appearance = appearanceOf({ palettes: { simple: SIMPLE } })
    expect(terminalColorsOf('palette:gone', appearance, 'simple', 'dark', read).background).toBe('#101418')
  })
})

describe('themeColorOf', () => {
  it('gives the card color of the palette shown, drawn over its background', () => {
    const ui = { ...DEFAULT_UI_COLORS.dark, card: '#20242a', background: '#101418' }
    expect(themeColorOf(ui, 'dark', read)).toBe('#20242a')
    expect(themeColorOf({ ...ui, card: '#ffffff80' }, 'dark', read)).toBe('#888a8c')
  })

  it('reads the default palette of the mode shown, and gives nothing for a color it cannot read', () => {
    const light: ColorReader = color => (color === DEFAULT_UI_COLORS.light.card ? [255, 255, 255, 255] : null)
    expect(themeColorOf(null, 'light', light)).toBe('#ffffff')
    expect(themeColorOf(null, 'dark', light)).toBeNull()
  })
})

describe('DEFAULT_UI_COLORS', () => {
  it('holds the colors of the style sheet of the interface', () => {
    const css = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/style.css'), 'utf8')
    for (const [selector, mode] of [[':root', 'light'], ['.dark', 'dark']] as const) {
      const block = new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? ''
      const variables = Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]))
      for (const key of PALETTE_UI_KEYS) {
        expect(DEFAULT_UI_COLORS[mode][key], `${mode} ${key}`).toBe(variables[key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)])
      }
    }
  })
})

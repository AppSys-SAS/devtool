import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILTIN_PALETTES } from '../../src/builtin-palettes.js'
import { DEFAULT_PALETTE, PALETTE_EDITOR_KEYS, PALETTE_FONT_STYLES, PALETTE_MAX_BRACKETS, PALETTE_SYNTAX_KEYS, PALETTE_TERMINAL_KEYS, PALETTE_UI_KEYS, type PaletteMode } from '../../src/palettes.js'

const FAMILIES = ['Devtool', 'VS Code', 'JetBrains']
const COLOR = /^(#[0-9a-f]{6}|oklch\([^)]*\)|color-mix\(.*\)|white)$/
const modes = Object.entries(BUILTIN_PALETTES).flatMap(([slug, palette]) => (['light', 'dark'] as const).flatMap(name => (palette[name] ? [{ slug, name, mode: palette[name] }] : [])))

/**
 * Lists every color of a palette mode.
 * @param mode - The mode.
 * @returns The colors.
 */
function colorsOf (mode: PaletteMode): string[] {
  const { terminal = {}, editor = {}, ...ui } = mode
  const { info = {}, ansi = [], ...terminalColors } = terminal
  const { lineHighlightStyle: _style, brackets = [], syntax = {}, styles: _styles, ...editorColors } = editor
  const maps = [ui, terminalColors, info, editorColors, syntax].map(map => Object.values(map) as (string | undefined)[])
  return [...maps.flat(), ...ansi, ...brackets].filter((color): color is string => color !== undefined)
}

describe('BUILTIN_PALETTES', () => {
  it('starts with the default palette, which sets no color in either mode', () => {
    expect(Object.keys(BUILTIN_PALETTES)[0]).toBe(DEFAULT_PALETTE)
    expect(BUILTIN_PALETTES[DEFAULT_PALETTE]).toEqual({ name: 'Default', family: 'Devtool', light: {}, dark: {} })
  })

  it('names each palette once, by a kebab-case slug', () => {
    const names = Object.values(BUILTIN_PALETTES).map(palette => palette.name)
    expect(new Set(names).size).toBe(names.length)
    for (const slug of Object.keys(BUILTIN_PALETTES)) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  it('gives each palette a mode at least', () => {
    for (const palette of Object.values(BUILTIN_PALETTES)) {
      expect(palette.light ?? palette.dark).toBeDefined()
    }
  })

  it('groups the palettes by family, in the order of the menu', () => {
    const families = Object.values(BUILTIN_PALETTES).map(palette => palette.family)
    expect([...new Set(families)]).toEqual(FAMILIES)
    expect(families).toEqual([...families].sort((first, second) => FAMILIES.indexOf(first) - FAMILIES.indexOf(second)))
  })

  it.each(modes)('uses only known keys and valid values in $slug $name', ({ mode }) => {
    const { terminal, editor, ...ui } = mode
    expect(PALETTE_UI_KEYS).toEqual(expect.arrayContaining(Object.keys(ui)))
    expect([...PALETTE_TERMINAL_KEYS, 'info', 'ansi']).toEqual(expect.arrayContaining(Object.keys(terminal ?? {})))
    expect([...PALETTE_EDITOR_KEYS, 'lineHighlightStyle', 'brackets', 'syntax', 'styles']).toEqual(expect.arrayContaining(Object.keys(editor ?? {})))
    expect(PALETTE_SYNTAX_KEYS).toEqual(expect.arrayContaining([...Object.keys(editor?.syntax ?? {}), ...Object.keys(editor?.styles ?? {})]))
    expect(PALETTE_FONT_STYLES).toEqual(expect.arrayContaining(Object.values(editor?.styles ?? {}).flatMap(style => style.split(' '))))
    if (terminal?.ansi) {
      expect(terminal.ansi).toHaveLength(16)
    }
    expect((editor?.brackets ?? []).length).toBeLessThanOrEqual(PALETTE_MAX_BRACKETS)
    for (const color of colorsOf(mode)) {
      expect(color).toMatch(COLOR)
    }
  })

  it('matches the palettes and the keys of the configuration schema', () => {
    const schema = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../config/schema/config.schema.json'), 'utf8')) as { $defs: Record<string, { enum?: string[], properties?: Record<string, unknown> }> }
    const { builtinPalette, paletteMode, paletteTerminal, paletteEditor, paletteSyntax, paletteSyntaxKey } = schema.$defs
    expect(builtinPalette.enum).toEqual(Object.keys(BUILTIN_PALETTES))
    expect(Object.keys(paletteMode.properties ?? {})).toEqual([...PALETTE_UI_KEYS, 'terminal', 'editor'])
    expect(Object.keys(paletteTerminal.properties ?? {})).toEqual([...PALETTE_TERMINAL_KEYS, 'info', 'ansi'])
    expect(Object.keys(paletteEditor.properties ?? {}).sort()).toEqual([...PALETTE_EDITOR_KEYS, 'lineHighlightStyle', 'brackets', 'syntax', 'styles'].sort())
    expect(Object.keys(paletteSyntax.properties ?? {})).toEqual([...PALETTE_SYNTAX_KEYS])
    expect(paletteSyntaxKey.enum).toEqual([...PALETTE_SYNTAX_KEYS])
  })
})

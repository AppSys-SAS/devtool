import shortcodes from 'markdown-it-emoji/lib/data/full.mjs'

const EMOJIS = new Map(Object.entries(shortcodes))

const SHORTCODE = new RegExp(
  `(?<![\\p{L}\\p{N}]):(${[...EMOJIS.keys()].map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}):(?![\\p{L}\\p{N}])`,
  'gu'
)

/**
 * Replaces the emoji shortcodes of a text, such as `:book:`, with their emoji, leaving the unknown names and the shortcodes glued to a letter or a digit as they are.
 * @param text The text.
 * @returns The text with its shortcodes replaced.
 */
export function replaceEmojiShortcodes (text: string): string {
  return text.replace(SHORTCODE, (shortcode, name: string) => EMOJIS.get(name) ?? shortcode)
}

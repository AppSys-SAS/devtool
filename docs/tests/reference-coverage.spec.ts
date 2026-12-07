import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { schemaKeys } from './schema-keys.js'

const reference = (await fs.readFile(path.resolve(import.meta.dirname, '../configuration/reference.md'), 'utf8')).replace(/```[\s\S]*?```/g, '')

/** Definitions whose keys another page lists in full, each with the page. */
const LISTED_ELSEWHERE: Record<string, string> = {
  '#/$defs/paletteColors': 'the colors of a palette, listed on the page of the devtool',
  '#/$defs/paletteTerminal': 'the terminal colors of a palette, listed on the page of the devtool',
  '#/$defs/paletteEditor': 'the editor colors of a palette, listed on the page of the devtool',
  '#/$defs/paletteSyntax': 'the syntax colors of a palette, listed on the page of the devtool',
  '#/$defs/paletteMode': 'the colors of a palette in a mode, listed on the page of the devtool',
  '#/$defs/input': 'the inputs of the arguments of a command, listed on the page of the commands',
  '#/$defs/choice': 'the choices of an input, listed on the page of the commands',
  '#/$defs/answer': 'the answers of an automation, listed on the page of the automation',
  '#/$defs/scriptSettings': 'the settings of one script, listed on the page of the commands',
  '#/$defs/mcpRules': 'the levels of a rule by action, listed on the page of agent permissions',
  '#/$defs/mcpFileRules': 'the levels of a rule on files by action, listed on the page of agent permissions'
}

/**
 * Splits a key written on the page into the segments of its path, any <name> and every [] standing for any key.
 * @param written - The key, such as `commands.<slug>.env` or `scripts[].path`.
 * @returns Its segments.
 */
function segments (written: string): string[] {
  return written.replaceAll('[]', '.*').split('.').filter(Boolean).map(segment => /^<[^>]+>$/.test(segment) ? '*' : segment)
}

/**
 * Lists the keys of the rows of the page, as paths from the root of the configuration. The keys of a row are the code
 * spans of its first cell: a span starting with a dot replaces as many last segments of the key before it. The keys
 * of a part titled with a key, such as `## projects.<slug>`, start with that key and with each key its "Also under"
 * line names.
 * @returns The segments of each key.
 */
function documentedKeys (): string[][] {
  const documented: string[][] = []
  let prefixes: string[][] = [[]]
  for (const line of reference.split('\n')) {
    const heading = /^## (.+)$/.exec(line)?.[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    if (heading !== undefined) {
      prefixes = heading.includes('<') ? [segments(heading)] : [[]]
      continue
    }
    if (line.startsWith('Also under ')) {
      prefixes.push(...[...line.matchAll(/`([^`]+)`/g)].map(([, written]) => segments(written)))
      continue
    }
    const cell = /^\| (.+?) \|/.exec(line)?.[1]
    if (cell === undefined) {
      continue
    }
    let previous: string[] = []
    for (const [, written] of cell.matchAll(/`([^`]+)`/g)) {
      const key = segments(written)
      previous = written.startsWith('.') ? [...previous.slice(0, -key.length), ...key] : key
      documented.push(...prefixes.map(prefix => [...prefix, ...previous]))
    }
  }
  return documented
}

/**
 * Tells whether a key of the page names a key of the schema or a key below it: a * of the page stands for any
 * segment, a * of the schema only for a * of the page.
 * @param written - The segments of the key of the page.
 * @param key - The segments of the key of the schema.
 * @returns True when it does.
 */
function names (written: readonly string[], key: readonly string[]): boolean {
  return written.length >= key.length && key.every((segment, index) => written[index] === '*' || written[index] === segment)
}

describe('the page of every key', () => {
  it('lists every key of the configuration schema under its own path', () => {
    const documented = documentedKeys()
    const missing = schemaKeys(new Set(Object.keys(LISTED_ELSEWHERE))).filter(key => !documented.some(written => names(written, key.split('.'))))
    expect(missing).toEqual([])
  })
})

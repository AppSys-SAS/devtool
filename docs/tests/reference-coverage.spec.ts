import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

type SchemaNode = Record<string, unknown>

const docs = path.resolve(import.meta.dirname, '..')
const schema = JSON.parse(await fs.readFile(path.resolve(docs, '../packages/config/schema/config.schema.json'), 'utf8')) as SchemaNode
const definitions = schema.$defs as Record<string, SchemaNode>
const reference = (await fs.readFile(path.join(docs, 'configuration/reference.md'), 'utf8')).replace(/```[\s\S]*?```/g, '')
const BRANCHES = ['allOf', 'anyOf', 'oneOf'] as const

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
  '#/$defs/scriptSettings': 'the settings of one script, listed on the page of the commands'
}

/**
 * Follows the references of a node of the schema.
 * @param node - The node.
 * @param id - Where it is in the schema.
 * @returns The node referenced last, with where it is.
 */
function resolve (node: SchemaNode, id: string): { node: SchemaNode, id: string } {
  let current = { node, id }
  while (typeof current.node.$ref === 'string') {
    const ref = current.node.$ref
    current = { node: definitions[ref.replace('#/$defs/', '')], id: ref }
  }
  return current
}

/**
 * Lists the keys of the schema below a node, by the node declaring them.
 * @param node - The node.
 * @param id - Where it is in the schema.
 * @param keys - Receives the keys.
 * @returns The keys, by node.
 */
function schemaKeys (node: SchemaNode, id: string, keys = new Map<string, Set<string>>()): Map<string, Set<string>> {
  const resolved = resolve(node, id)
  if (keys.has(resolved.id)) {
    return keys
  }
  keys.set(resolved.id, new Set())
  for (const branch of BRANCHES) {
    (resolved.node[branch] as SchemaNode[] | undefined)?.forEach((child, index) => schemaKeys(child, `${resolved.id}/${branch}/${index}`, keys))
  }
  for (const nested of ['then', 'additionalProperties', 'items'] as const) {
    if (typeof resolved.node[nested] === 'object') {
      schemaKeys(resolved.node[nested] as SchemaNode, `${resolved.id}/${nested}`, keys)
    }
  }
  for (const [key, child] of Object.entries((resolved.node.properties ?? {}) as Record<string, SchemaNode>)) {
    keys.get(resolved.id)?.add(key)
    schemaKeys(child, `${resolved.id}/properties/${key}`, keys)
  }
  return keys
}

/**
 * Tells whether the page of every key names a key in one of its code spans, alone or ending a path.
 * @param key - The key.
 * @returns True when it does.
 */
function listed (key: string): boolean {
  const pattern = new RegExp(`(^|[.\\s,(])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`)
  return [...reference.matchAll(/`([^`]+)`/g)].some(([, span]) => pattern.test(span))
}

describe('the page of every key', () => {
  it('lists every key of the configuration schema', () => {
    const missing = [...schemaKeys(schema, '#')]
      .filter(([id]) => !Object.keys(LISTED_ELSEWHERE).some(prefix => id === prefix || id.startsWith(`${prefix}/`)))
      .flatMap(([id, keys]) => [...keys].filter(key => !listed(key)).map(key => `${id}/properties/${key}`))
    expect(missing).toEqual([])
  })
})

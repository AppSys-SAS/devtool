import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { coveredPaths } from '../.vitepress/theme/components/configurator/configFields.js'

type SchemaNode = Record<string, unknown>

const docs = path.resolve(import.meta.dirname, '..')
const schema = JSON.parse(await fs.readFile(path.resolve(docs, '../packages/config/schema/config.schema.json'), 'utf8')) as SchemaNode
const definitions = schema.$defs as Record<string, SchemaNode>
const BRANCHES = ['allOf', 'anyOf', 'oneOf'] as const

const YAML_ONLY: readonly { path: string, reason: string }[] = [
  { path: 'projects.*.commands.*.args.*', reason: 'Inputs of a command line are edited in YAML only, the command line field showing them read-only.' },
  { path: 'projects.*.scripts.*.scripts.*.args.*', reason: 'Inputs of a script command line are edited in YAML only, as those of a command.' }
]

/**
 * Follows the references of a schema node to the node they name.
 * @param node - The node.
 * @param id - Where the node is, a JSON pointer of the schema.
 * @returns The node and the place of the node it resolves to.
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
 * Lists every key a configuration may hold, as dotted paths from the root where * stands for any key of a map or any
 * index of a list.
 * @param node - The schema node.
 * @param id - Its place in the schema.
 * @param at - Keys of the value it describes.
 * @param keys - The paths found so far, completed in place.
 * @param seen - The nodes already walked at a path.
 * @returns The paths.
 */
function schemaKeys (node: SchemaNode, id: string, at: readonly string[], keys = new Set<string>(), seen = new Set<string>()): Set<string> {
  const resolved = resolve(node, id)
  const visit = `${resolved.id}@${at.join('.')}`
  if (seen.has(visit)) {
    return keys
  }
  seen.add(visit)
  for (const branch of BRANCHES) {
    (resolved.node[branch] as SchemaNode[] | undefined)?.forEach((child, index) => schemaKeys(child, `${resolved.id}/${branch}/${index}`, at, keys, seen))
  }
  if (typeof resolved.node.then === 'object') {
    schemaKeys(resolved.node.then as SchemaNode, `${resolved.id}/then`, at, keys, seen)
  }
  for (const [key, child] of Object.entries((resolved.node.properties ?? {}) as Record<string, SchemaNode>)) {
    keys.add([...at, key].join('.'))
    schemaKeys(child, `${resolved.id}/properties/${key}`, [...at, key], keys, seen)
  }
  if (typeof resolved.node.additionalProperties === 'object') {
    schemaKeys(resolved.node.additionalProperties as SchemaNode, `${resolved.id}/additionalProperties`, [...at, '*'], keys, seen)
  }
  if (typeof resolved.node.items === 'object') {
    schemaKeys(resolved.node.items as SchemaNode, `${resolved.id}/items`, [...at, '*'], keys, seen)
  }
  return keys
}

/**
 * Tells whether a path of the configurator matches a key path of the schema, a * of the configurator matching any
 * key.
 * @param pattern - The path of the configurator.
 * @param key - The key path of the schema.
 * @param prefix - Whether the pattern may match the start of the key only.
 * @returns True when they match.
 */
function matches (pattern: string, key: string, prefix = false): boolean {
  const wanted = pattern.split('.')
  const actual = key.split('.')
  return (prefix ? actual.length >= wanted.length : actual.length === wanted.length)
    && wanted.every((segment, index) => segment === '*' || segment === actual[index])
}

const keys = [...schemaKeys(schema, '#', [])]
const covered = coveredPaths()

describe('the configurator', () => {
  it('has a field for every key of the configuration schema', () => {
    const missing = keys.filter(key => !covered.some(pattern => matches(pattern, key)) && !YAML_ONLY.some(entry => matches(entry.path, key, true)))
    expect(missing).toEqual([])
  })

  it('writes only keys the configuration schema knows', () => {
    const unknown = covered.filter(pattern => !pattern.endsWith('*') && !keys.some(key => matches(pattern, key)))
    expect(unknown).toEqual([])
  })

  it('lists only YAML-only keys the schema still has and no field covers', () => {
    const stale = YAML_ONLY.filter(entry => !keys.some(key => matches(entry.path, key, true)) || covered.some(pattern => matches(pattern, entry.path)))
    expect(stale).toEqual([])
  })
})

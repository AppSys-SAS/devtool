import fs from 'node:fs/promises'
import path from 'node:path'

type SchemaNode = Record<string, unknown>

const schema = JSON.parse(await fs.readFile(path.resolve(import.meta.dirname, '../../packages/config/schema/config.schema.json'), 'utf8')) as SchemaNode
const definitions = schema.$defs as Record<string, SchemaNode>
const BRANCHES = ['allOf', 'anyOf', 'oneOf'] as const

/** The keys found while walking the schema. */
interface FoundKeys {
  keys: Set<string>
  forbidden: Set<string>
}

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
 * Lists the keys a `not` keyword forbids: those of its `required`, and of the `required` of each of its `anyOf`.
 * @param node - The schema node holding the `not`.
 * @returns The forbidden keys.
 */
function forbiddenKeys (node: SchemaNode): string[] {
  const not = node.not as SchemaNode | undefined
  return [not, ...(not?.anyOf as SchemaNode[] | undefined) ?? []].flatMap(clause => (clause?.required as string[] | undefined) ?? [])
}

/**
 * Walks a schema node, collecting the keys it declares and those it forbids wherever its object appears.
 * @param node - The schema node.
 * @param id - Its place in the schema.
 * @param at - Keys of the value it describes.
 * @param skipped - Definitions whose keys are left out.
 * @param found - The keys and forbidden keys found so far, completed in place.
 * @param seen - The nodes already walked at a path.
 * @param conditional - Whether the node only applies under an `if`, its forbidden keys then left out.
 */
function walk (node: SchemaNode, id: string, at: readonly string[], skipped: ReadonlySet<string>, found: FoundKeys, seen: Set<string>, conditional: boolean): void {
  const resolved = resolve(node, id)
  const visit = `${resolved.id}@${at.join('.')}@${conditional}`
  if (seen.has(visit) || skipped.has(resolved.id)) {
    return
  }
  seen.add(visit)
  if (!conditional) {
    forbiddenKeys(resolved.node).forEach(key => found.forbidden.add([...at, key].join('.')))
  }
  for (const branch of BRANCHES) {
    (resolved.node[branch] as SchemaNode[] | undefined)?.forEach((child, index) => {
      walk(child, `${resolved.id}/${branch}/${index}`, at, skipped, found, seen, conditional)
    })
  }
  if (typeof resolved.node.then === 'object') {
    walk(resolved.node.then as SchemaNode, `${resolved.id}/then`, at, skipped, found, seen, true)
  }
  for (const [key, child] of Object.entries((resolved.node.properties ?? {}) as Record<string, SchemaNode>)) {
    found.keys.add([...at, key].join('.'))
    walk(child, `${resolved.id}/properties/${key}`, [...at, key], skipped, found, seen, conditional)
  }
  for (const nested of ['additionalProperties', 'items'] as const) {
    if (typeof resolved.node[nested] === 'object') {
      walk(resolved.node[nested] as SchemaNode, `${resolved.id}/${nested}`, [...at, '*'], skipped, found, seen, conditional)
    }
  }
}

/**
 * Lists every key the configuration schema allows, as dotted paths from the root where * stands for any key of a map
 * or any index of a list. A key a `not` forbids where its object appears is left out.
 * @param skipped - Definitions whose keys are left out, as JSON pointers such as `#/$defs/input`.
 * @returns The paths.
 */
export function schemaKeys (skipped: ReadonlySet<string> = new Set()): string[] {
  const found: FoundKeys = { keys: new Set(), forbidden: new Set() }
  walk(schema, '#', [], skipped, found, new Set(), false)
  return [...found.keys].filter(key => !found.forbidden.has(key))
}

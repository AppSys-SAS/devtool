import { describe, expect, it } from 'vitest'
import { coveredPaths } from '../.vitepress/theme/components/configurator/configFields.js'
import { schemaKeys } from './schema-keys.js'

const YAML_ONLY: readonly { path: string, reason: string }[] = [
  { path: 'projects.*.commands.*.args.*', reason: 'Inputs of a command line are edited in YAML only, the command line field showing them read-only.' },
  { path: 'projects.*.scripts.*.scripts.*.args.*', reason: 'Inputs of a script command line are edited in YAML only, as those of a command.' }
]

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

const keys = schemaKeys()
const covered = coveredPaths()

describe('the configurator', () => {
  it('has a field for every key of the configuration schema', () => {
    const missing = keys.filter(key => !covered.some(pattern => matches(pattern, key)) && !YAML_ONLY.some(entry => matches(entry.path, key, true)))
    expect(missing).toEqual([])
  })

  it('writes only keys the configuration schema knows and allows', () => {
    const unknown = covered.filter(pattern => !pattern.endsWith('*') && !keys.some(key => matches(pattern, key)))
    expect(unknown).toEqual([])
  })

  it('lists only YAML-only keys the schema still has and no field covers', () => {
    const stale = YAML_ONLY.filter(entry => !keys.some(key => matches(entry.path, key, true)) || covered.some(pattern => matches(pattern, entry.path)))
    expect(stale).toEqual([])
  })
})

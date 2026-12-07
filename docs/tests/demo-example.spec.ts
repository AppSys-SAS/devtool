import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { unzipSync } from 'fflate'
import { glob } from 'glob'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { isRuntimeFile } from '../.vitepress/example-runtime-files.js'
import { zipFolder } from '../.vitepress/examples.js'

type SchemaNode = Record<string, unknown>

const docs = path.resolve(import.meta.dirname, '..')
const example = path.join(docs, 'examples/demo')
const schema = JSON.parse(await fs.readFile(path.resolve(docs, '../packages/config/schema/config.schema.json'), 'utf8')) as SchemaNode
const definitions = schema.$defs as Record<string, SchemaNode>
const configFiles = (await glob('devtool/**/*.yml', { cwd: example })).sort()
const BRANCHES = ['allOf', 'anyOf', 'oneOf'] as const
const ajv = new Ajv2020({ allErrors: true, strictTypes: false })
ajv.addSchema(schema, 'config')
const validators = new Map<string, (value: unknown) => boolean>()

/**
 * Tells whether a value is valid for a node of the schema.
 * @param id - Place of the node, a JSON pointer of the schema.
 * @param value - The value.
 * @returns True when the node accepts the value.
 */
function accepts (id: string, value: unknown): boolean {
  let validate = validators.get(id)
  if (!validate) {
    const compiled = ajv.compile({ $ref: `config${id}` })
    validate = (candidate: unknown) => compiled(candidate)
    validators.set(id, validate)
  }
  return validate(value)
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
 * Lists every key of every map of a schema, by the place of the map in the schema.
 * @param node - The schema node.
 * @param id - Its place in the schema.
 * @param keys - The keys found so far, completed in place.
 * @returns The keys, by place.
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
  if (typeof resolved.node.then === 'object') {
    schemaKeys(resolved.node.then as SchemaNode, `${resolved.id}/then`, keys)
  }
  for (const [key, child] of Object.entries((resolved.node.properties ?? {}) as Record<string, SchemaNode>)) {
    keys.get(resolved.id)?.add(key)
    schemaKeys(child, `${resolved.id}/properties/${key}`, keys)
  }
  if (typeof resolved.node.additionalProperties === 'object') {
    schemaKeys(resolved.node.additionalProperties as SchemaNode, `${resolved.id}/additionalProperties`, keys)
  }
  if (typeof resolved.node.items === 'object') {
    schemaKeys(resolved.node.items as SchemaNode, `${resolved.id}/items`, keys)
  }
  return keys
}

/**
 * Records the keys of the schema a configuration value uses, by the place of their map in the schema:
 * those of every `allOf` branch, and of the `anyOf` and `oneOf` branches the value is valid for.
 * @param node - The schema node describing the value.
 * @param id - Its place in the schema.
 * @param value - The value.
 * @param used - The keys used so far, completed in place.
 */
function usedKeys (node: SchemaNode, id: string, value: unknown, used: Map<string, Set<string>>): void {
  const resolved = resolve(node, id)
  for (const branch of BRANCHES) {
    (resolved.node[branch] as SchemaNode[] | undefined)?.forEach((child, index) => {
      const branchId = `${resolved.id}/${branch}/${index}`
      if (branch === 'allOf' || accepts(branchId, value)) {
        usedKeys(child, branchId, value, used)
      }
    })
  }
  if (typeof resolved.node.then === 'object' && typeof resolved.node.if === 'object' && accepts(`${resolved.id}/if`, value)) {
    usedKeys(resolved.node.then as SchemaNode, `${resolved.id}/then`, value, used)
  }
  if (Array.isArray(value)) {
    if (typeof resolved.node.items === 'object') {
      value.forEach(item => usedKeys(resolved.node.items as SchemaNode, `${resolved.id}/items`, item, used))
    }
    return
  }
  if (typeof value !== 'object' || value === null) {
    return
  }
  const properties = (resolved.node.properties ?? {}) as Record<string, SchemaNode>
  for (const [key, child] of Object.entries(value)) {
    if (Object.hasOwn(properties, key)) {
      used.set(resolved.id, (used.get(resolved.id) ?? new Set()).add(key))
      usedKeys(properties[key], `${resolved.id}/properties/${key}`, child, used)
    } else if (typeof resolved.node.additionalProperties === 'object') {
      usedKeys(resolved.node.additionalProperties as SchemaNode, `${resolved.id}/additionalProperties`, child, used)
    }
  }
}

describe('the demo example', () => {
  it('holds configuration files the schema accepts', async () => {
    const validate = ajv.compile({ $ref: 'config#' })
    expect(configFiles).toEqual(['devtool/config.local.yml', 'devtool/config.yml', 'devtool/projects/apps.yml', 'devtool/projects/tools.yml'])
    for (const file of configFiles) {
      const content = parse(await fs.readFile(path.join(example, file), 'utf8')) as unknown
      expect(validate(content), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true)
    }
  })

  it('uses every key of the configuration schema at least once', async () => {
    const used = new Map<string, Set<string>>()
    for (const file of configFiles) {
      usedKeys(schema, '#', parse(await fs.readFile(path.join(example, file), 'utf8')) as unknown, used)
    }

    const missing = [...schemaKeys(schema, '#')].flatMap(([id, keys]) => [...keys].filter(key => !used.get(id)?.has(key)).map(key => `${id}/properties/${key}`))
    expect(missing).toEqual([])
  })

  it('zips every file needed to run it, and nothing it generates', async () => {
    const copy = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'demo-zip-')), 'demo')
    await fs.cp(example, copy, { recursive: true, filter: source => !isRuntimeFile(path.relative(example, source)) })
    const generatedFiles = [
      'devtool/session.json', 'devtool/session.json.lock', 'devtool/session.json.4242.tmp',
      'devtool/sync.json', 'devtool/sync.json.lock', 'devtool/sync.json.0c7e6a2b-5d1f-4c3a-9b8e-2f6d1a7c9e40.part',
      'data/certs/ca.key', 'node_modules/pkg/index.js', 'package-lock.json', 'apps/api/.devtool-locks/item.lock'
    ]
    for (const generated of generatedFiles) {
      await fs.mkdir(path.dirname(path.join(copy, generated)), { recursive: true })
      await fs.writeFile(path.join(copy, generated), 'generated')
    }
    const files = Object.keys(unzipSync(await zipFolder(copy))).filter(file => !file.endsWith('/'))
    await fs.rm(path.dirname(copy), { recursive: true, force: true })

    expect(files).toEqual(expect.arrayContaining([
      'demo/package.json',
      'demo/devtool/config.yml',
      'demo/devtool/config.local.yml',
      'demo/devtool/projects/apps.yml',
      'demo/tools/stack/docker-compose.yml',
      'demo/tools/stack/setup.sh',
      'demo/tools/stack/issuer.json',
      'demo/apps/api/server.js',
      'demo/apps/web/public/.well-known/security.txt',
      'demo/tools/stack/seed/environment/api/.env',
      'demo/tools/skills/greet-api/SKILL.md'
    ]))
    expect(files.filter(file => /^demo\/(data|node_modules)\/|\/package-lock\.json$|\/(session|sync)\.json(\.|$)|\/\.devtool-locks\//.test(file))).toEqual([])
  })

  it('keeps the worktree of the shop and its local changes when the setup runs again, restoring its missing files', async () => {
    const copy = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'demo-setup-')), 'demo')
    await fs.cp(example, copy, { recursive: true, filter: source => !isRuntimeFile(path.relative(example, source)) })
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
    const setup = (): void => {
      execFileSync('sh', [path.join(copy, 'tools/stack/setup.sh'), 'certs'], { env, stdio: 'pipe' })
    }
    const feature = path.join(copy, 'data/shop/.worktrees/feature-login')
    try {
      setup()
      await fs.writeFile(path.join(feature, 'notes.txt'), 'mine\n')
      await fs.writeFile(path.join(feature, 'storefront/README.md'), '# Edited\n')
      await fs.rm(path.join(feature, '.gitignore'))
      await fs.rm(path.join(copy, 'data/shop-feature-login.made'))
      setup()

      expect(await fs.readFile(path.join(feature, 'notes.txt'), 'utf8')).toBe('mine\n')
      expect(await fs.readFile(path.join(feature, 'storefront/README.md'), 'utf8')).toBe('# Edited\n')
      expect(await fs.readFile(path.join(feature, '.gitignore'), 'utf8')).toBe('.env\n.worktrees/\n')
      await expect(fs.stat(path.join(copy, 'data/shop-feature-login.made'))).resolves.toBeDefined()

      const index = execFileSync('git', ['-C', feature, 'rev-parse', '--path-format=absolute', '--git-path', 'index'], { env, encoding: 'utf8' }).trim()
      await fs.rename(index, `${index}.lock`)
      await fs.rm(path.join(copy, 'data/shop-feature-login.made'))
      expect(setup).toThrow()
      await expect(fs.stat(`${index}.lock`)).resolves.toBeDefined()
      await fs.rename(`${index}.lock`, index)

      execFileSync('git', ['-C', feature, 'symbolic-ref', 'HEAD', 'refs/heads/missing'], { env })
      expect(setup).toThrow()
      expect(await fs.readFile(path.join(feature, 'notes.txt'), 'utf8')).toBe('mine\n')
      execFileSync('git', ['-C', feature, 'symbolic-ref', 'HEAD', 'refs/heads/feat/login'], { env })

      execFileSync('git', ['-C', path.join(copy, 'data/shop'), 'worktree', 'remove', '--force', feature], { env })
      await fs.mkdir(feature, { recursive: true })
      await fs.writeFile(path.join(feature, 'notes.txt'), 'mine\n')
      expect(setup).toThrow()
      expect(await fs.readFile(path.join(feature, 'notes.txt'), 'utf8')).toBe('mine\n')
      await expect(fs.stat(path.join(copy, 'data/shop-feature-login.made'))).rejects.toThrow()
    } finally {
      await fs.rm(path.dirname(copy), { recursive: true, force: true })
    }
  }, 60_000)

  it('has every screenshot the docs and the README show, in both schemes, and no other', async () => {
    const shown = new Set<string>()
    const unresolved: string[] = []
    for (const page of await glob('**/*.md', { cwd: docs, ignore: '**/node_modules/**' })) {
      const content = await fs.readFile(path.join(docs, page), 'utf8')
      if (content.includes('<DemoScreenshot')) {
        unresolved.push(page)
      }
      for (const [, name] of content.matchAll(/<demo-screenshot\b[^>]*\bname="([^"]+)"/g)) {
        shown.add(`${name}-light.png`).add(`${name}-dark.png`)
      }
      for (const [, file] of content.matchAll(/\/screenshots\/([^)"\s]+)/g)) {
        shown.add(file)
      }
    }
    const readme = await fs.readFile(path.resolve(docs, '../README.md'), 'utf8')
    for (const [, file] of readme.matchAll(/docs\/public\/screenshots\/([^)"\s]+)/g)) {
      shown.add(file)
    }

    const files = (await fs.readdir(path.join(docs, 'public/screenshots'))).filter(file => file.endsWith('.png')).sort()
    expect(unresolved, 'pages using <DemoScreenshot>, which the theme registers as demo-screenshot').toEqual([])
    expect([...shown].sort()).toEqual(files)
  })
})

import fs from 'node:fs/promises'
import path from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { load } from 'js-yaml'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ValidateFunction } from 'ajv/dist/2020.js'

const root = path.resolve(import.meta.dirname, '../../../..')
let validate: ValidateFunction

/**
 * Reads a YAML file of the repository.
 * @param file Path from the repository root.
 * @returns The parsed document.
 */
async function readYaml (file: string): Promise<unknown> {
  return load(await fs.readFile(path.join(root, file), 'utf8'))
}

beforeAll(async () => {
  const schema = JSON.parse(await fs.readFile(path.join(root, 'packages/config/schema/config.schema.json'), 'utf8')) as object
  validate = new Ajv2020({ allErrors: true, allowUnionTypes: true }).compile(schema)
})

describe('config schema', () => {
  it('accepts the configuration of the end-to-end tests', async () => {
    expect(validate(await readYaml('e2e/fixtures/devtool/config.yml')), JSON.stringify(validate.errors)).toBe(true)
  })

  it('accepts the short and long forms of a configuration', () => {
    const config = {
      workspace: '~/Workspace',
      include: ['projects/*.yml'],
      adt: { displayName: 'Acme Devtool', mcp: { enabled: true, default: { read: 'allow', run: 'ask' }, shell: { level: 'ask', allow: ['git status*'] } } },
      sections: { api: { path: 'api', icons: ['integration:pulls'], integrations: { pulls: { name: 'Pull requests', type: 'pullRequests', agentActions: true } } } },
      projects: {
        web: {
          section: 'api',
          default: { action: 'command:dev', trigger: 'row' },
          commands: { dev: { args: ['pnpm', 'dev', { name: 'mode', choices: ['dev', { label: 'Production', value: 'prd' }] }], startWithSection: true } },
          services: { web: { host: 'web.example.dev', target: 5173, tls: true } },
          scripts: ['scripts', { path: 'tools', only: ['*.sh'] }],
          files: { skills: { path: '.claude/skills', type: 'agentSkills' } }
        }
      },
      environment: {
        backends: {
          team: { type: 'cdn', url: 'https://files.example.dev', default: true },
          archive: { type: 's3', bucket: 'acme-dev', pathStyle: true, encryption: { key: '{{ op://dev/env/key }}' } },
          nas: { type: 'sftp', host: 'nas.example.dev', username: 'dev' },
          history: { type: 'git', url: 'git@example.dev:acme/env.git' },
          custom: { type: 'scripts', list: ['./backend.sh', 'list'], download: ['./backend.sh', 'download', '%{ADT:PATH}', '%{ADT:FILE}'], upload: ['./backend.sh', 'upload', '%{ADT:PATH}', '%{ADT:FILE}'], remove: ['./backend.sh', 'remove', '%{ADT:PATH}'] }
        },
        encryption: [{ paths: ['secrets/**'], prompt: true }],
        files: ['devtool/config.yml', { path: 'api/config.yml', local: false, backend: 'nas', encryption: { password: 'x' } }],
        databases: [{ path: 'api/db.gz', engine: 'postgres', container: 'postgres', backend: 'archive' }]
      }
    }
    expect(validate(config), JSON.stringify(validate.errors)).toBe(true)
  })

  it('accepts databases of one container, native archives and the groups of backends and items', () => {
    const config = {
      environment: {
        backends: {
          dumps: { type: 'scripts', list: ['./dumps.sh', 'list'], download: ['./dumps.sh', 'download', '%{ADT:PATH}', '%{ADT:FILE}'], groups: { pull: ['developers'], push: false } }
        },
        databases: [
          { path: 'api/catalog.archive.gz', engine: 'mongodb', container: 'mongo', database: 'catalog', format: 'native' },
          { path: 'api/orders.archive.gz', engine: 'mongodb', container: 'mongo', database: 'orders', format: 'native', groups: { pull: ['admins'] } }
        ],
        buckets: [{ path: 'api/uploads.tar.gz', bucket: 'uploads', format: 'native' }],
        files: [{ path: 'api/config.yml', groups: { push: ['admins'] } }]
      }
    }
    expect(validate(config), JSON.stringify(validate.errors)).toBe(true)
  })

  it('accepts the filters and the actions of agents of an integration and of the devtool', () => {
    const pulls = {
      name: 'Pull requests',
      type: 'pullRequests',
      filters: {
        'open': { name: 'Open' },
        'to-review': { name: 'To review', labels: ['to-review'], reviewer: true, badge: true },
        'done': { name: 'Done', state: ['merged', 'closed'], author: false, assignee: true, draft: false }
      },
      agentActions: { review: true, fix: { labels: ['to-fix'], author: true }, explain: { name: 'Explain', icon: 'lucide:book-open', prompt: 'Explain %{ADT:PR_URL}', state: 'merged' } }
    }
    const adt = { agentActions: { pullRequests: { review: { prompt: 'Review' } }, issues: { fix: true } } }
    expect(validate({ adt, sections: { api: { integrations: { pulls, issues: { name: 'Issues', type: 'issues', agentActions: false } } } } }), JSON.stringify(validate.errors)).toBe(true)
  })

  it('rejects the former settings of the actions of agents and invalid filters and actions', () => {
    const pulls = { name: 'Pull requests', type: 'pullRequests' }
    for (const settings of [{ agentReview: true }, { agentPrompts: { review: 'Review' } }, { filters: {} }, { filters: { open: { badge: true } } }, { filters: { open: { name: 'Open', state: 'draft' } } }, { filters: { open: { name: 'Open', lables: [] } } }, { agentActions: { review: false } }, { agentActions: { review: { prompt: 5 } } }]) {
      expect(validate({ sections: { api: { integrations: { pulls: { ...pulls, ...settings } } } } }), JSON.stringify(settings)).toBe(false)
    }
    expect(validate({ adt: { agentPrompts: { pullRequests: { review: 'Review' } } } })).toBe(false)
    expect(validate({ adt: { agentActions: { merges: {} } } })).toBe(false)
  })

  it('needs the upload and remove commands of a scripts backend unless its groups refuse every push', () => {
    const scripts = { type: 'scripts', list: ['./dumps.sh'], download: ['./dumps.sh'] }
    expect(validate({ environment: { backends: { dumps: scripts } } })).toBe(false)
    expect(validate({ environment: { backends: { dumps: { ...scripts, groups: { push: ['admins'] } } } } })).toBe(false)
    expect(validate({ environment: { backends: { dumps: { ...scripts, groups: { push: false } } } } })).toBe(true)
  })

  it('rejects empty groups, an unknown format and a blank database', () => {
    expect(validate({ environment: { files: [{ path: 'a.yml', groups: { push: [] } }] } })).toBe(false)
    expect(validate({ environment: { files: [{ path: 'a.yml', groups: { push: true } }] } })).toBe(false)
    expect(validate({ environment: { buckets: [{ path: 'a.gz', bucket: 'b', format: 'zip' }] } })).toBe(false)
    expect(validate({ environment: { databases: [{ path: 'a.gz', engine: 'mongodb', container: 'mongo', database: ' ' }] } })).toBe(false)
  })

  it('rejects unknown keys and invalid values', () => {
    expect(validate({ projects: { web: { comands: {} } } })).toBe(false)
    expect(validate({ adt: { sidebar: { sort: 'random' } } })).toBe(false)
    expect(validate({ projects: { web: { commands: { dev: { name: 'Dev' } } } } })).toBe(false)
    expect(validate({ integrations: { mail: { name: 'Mail' } } })).toBe(false)
    expect(validate({ cdn: { url: 'https://files.example.dev' } })).toBe(false)
    expect(validate({ environment: { backends: { team: { type: 'cdn', url: 'https://files.example.dev', bucket: 'x' } } } })).toBe(false)
    expect(validate({ environment: { backends: { team: { type: 'ftp' } } } })).toBe(false)
    expect(validate({ environment: { encryption: [{ paths: ['*'], key: 'a', prompt: true }] } })).toBe(false)
  })
})

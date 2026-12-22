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

  it('rejects the blank folders and prompt of the Git page', () => {
    expect(validate({ adt: { git: { repositories: ['shop', { path: 'tools' }], ignore: ['old'], conflictPrompt: 'Resolve' } } })).toBe(true)
    expect(validate({ adt: { git: { repositories: [' '] } } })).toBe(false)
    expect(validate({ adt: { git: { repositories: [{ path: '' }] } } })).toBe(false)
    expect(validate({ adt: { git: { ignore: [''] } } })).toBe(false)
    expect(validate({ adt: { git: { conflictPrompt: '  ' } } })).toBe(false)
  })

  it('accepts whether the list of the Git page shows a repository, for all, a section or a project', () => {
    expect(validate({ adt: { git: { list: true } }, sections: { acme: { gitList: false } }, projects: { api: { section: 'acme', gitList: true } } })).toBe(true)
    expect(validate({ adt: { git: { list: 'yes' } } })).toBe(false)
    expect(validate({ sections: { acme: { gitList: 'yes' } } })).toBe(false)
    expect(validate({ projects: { api: { section: 'acme', gitList: 1 } } })).toBe(false)
  })

  it('accepts the order and the groups of the Git page, and rejects a group without a name', () => {
    expect(validate({ adt: { git: { sort: 'manual', order: ['shop'], groups: [{ name: 'Tools', repositories: ['infra'] }] } } })).toBe(true)
    expect(validate({ adt: { git: { sort: 'date' } } })).toBe(false)
    expect(validate({ adt: { git: { groups: [{ name: ' ', repositories: [] }] } } })).toBe(false)
    expect(validate({ adt: { git: { groups: [{ repositories: ['shop'] }] } } })).toBe(false)
  })

  it('accepts the worktrees, ports, folding and variables of sections and projects', () => {
    expect(validate({
      adt: { worktrees: { ports: '20000-29999' }, sidebar: { worktrees: false } },
      sections: { api: { path: 'api', collapsible: false, worktrees: { copy: ['services/*/.env'] } }, web: { worktrees: true } },
      projects: {
        api: { section: 'api', ports: { 'http': 3000, 'debug.port': 9229 }, services: { web: { host: 'api%{ADT:WORKTREE:-}.example.dev', target: '%{ADT:PORT:http}' } } },
        stack: { section: 'api', worktrees: false }
      }
    }), JSON.stringify(validate.errors)).toBe(true)
  })

  it('rejects invalid worktrees, ports and ranges', () => {
    expect(validate({ adt: { worktrees: { ports: '20000' } } })).toBe(false)
    expect(validate({ sections: { api: { worktrees: { copy: ['../secret'] } } } })).toBe(false)
    expect(validate({ sections: { api: { worktrees: 'yes' } } })).toBe(false)
    expect(validate({ projects: { api: { ports: { http: 70000 } } } })).toBe(false)
    expect(validate({ projects: { api: { ports: { 'a:b': 3000 } } } })).toBe(false)
    expect(validate({ adt: { ports: { server: 70000 } } })).toBe(false)
    expect(validate({ dns: { port: 0 } })).toBe(false)
    expect(validate({ dns: { port: '5353' } })).toBe(true)
  })

  it('rejects what the devtool refuses in integrations: merged issues, pull request criteria on issues, pull requests at the root, blank names', () => {
    const issues = (settings: object): object => ({ sections: { api: { integrations: { issues: { name: 'Issues', type: 'issues', ...settings } } } } })
    expect(validate(issues({ filters: { mine: { name: 'Mine', state: ['open', 'closed'], assignee: true } } }))).toBe(true)
    expect(validate(issues({ filters: { done: { name: 'Done', state: 'merged' } } }))).toBe(false)
    expect(validate(issues({ filters: { mine: { name: 'Mine', reviewer: true } } }))).toBe(false)
    expect(validate(issues({ agentActions: { analyze: { prompt: 'Look', draft: false } } }))).toBe(false)
    expect(validate(issues({ agentActions: { analyze: true, triage: { name: 'Triage', prompt: 'Triage it' } } }))).toBe(true)
    expect(validate(issues({ agentActions: { triage: true, label: { prompt: 'Label it' } } }))).toBe(true)
    expect(validate({ adt: { agentActions: { issues: { triage: true } } } })).toBe(false)
    expect(validate({ adt: { agentActions: { issues: { triage: { prompt: 'Triage it' } } } } })).toBe(false)
    expect(validate({ integrations: { pulls: { name: 'Pulls', type: 'pullRequests' } } })).toBe(false)
    expect(validate({ adt: { agentActions: { pullRequests: { review: true, merge: true } } } })).toBe(false)
    expect(validate(issues({ filters: { blank: { name: '  ' } } }))).toBe(false)
  })

  it('accepts keys only in the settings of files', () => {
    expect(validate({ adt: { mcp: { files: 'keys', default: { read: 'allow' } } }, environment: { mcp: { read: 'keys' } } })).toBe(true)
    expect(validate({ projects: { api: { files: { data: { path: 'data', mcp: { read: 'keys', write: 'keys', control: 'deny' } } } } } })).toBe(true)
    expect(validate({ adt: { mcp: { commands: 'keys' } } })).toBe(false)
    expect(validate({ projects: { api: { mcp: { read: 'keys' } } } })).toBe(false)
    expect(validate({ projects: { api: { files: { data: { path: 'data', mcp: { run: 'keys' } } } } } })).toBe(false)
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

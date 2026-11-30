import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SkillsExtension } from '@modelcontextprotocol/server/ext/skills'
import { FileFilter } from '@appsys-sas/devtool-shared/file-filter'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServerHost } from '../../src/host.js'
import { DevtoolMcp } from '../../src/server.js'
import { joinedSkillFiles, type SkillFolder } from '../../src/skills.js'

let root: string

/**
 * Writes an agent skill.
 * @param folder The folder holding the skills.
 * @param name The name of the skill.
 * @param extra Other files of the skill, by path.
 */
async function writeSkill (folder: string, name: string, extra: Record<string, string> = {}): Promise<void> {
  await fs.mkdir(path.join(folder, name), { recursive: true })
  await fs.writeFile(path.join(folder, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Does ${name}.\n---\n\n# ${name}\n`)
  for (const [file, content] of Object.entries(extra)) {
    await fs.mkdir(path.dirname(path.join(folder, name, file)), { recursive: true })
    await fs.writeFile(path.join(folder, name, file), content)
  }
}

/**
 * Lists the skills a catalog serves from folders.
 * @param folders The folders.
 * @returns The URIs of their `SKILL.md`.
 */
async function servedUris (folders: SkillFolder[]): Promise<string[]> {
  const catalog = await SkillsExtension.load(joinedSkillFiles(() => folders))
  return catalog.entries.map(skill => skill.uri)
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-skills-'))
  await writeSkill(path.join(root, 'devtool'), 'devtool-terminals')
  await writeSkill(path.join(root, 'team'), 'review', { 'references/checklist.md': '- tests\n' })
  await writeSkill(path.join(root, 'team'), 'deploy-web')
  await writeSkill(path.join(root, 'team'), 'private-notes')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

describe('DevtoolMcp.configure', () => {
  it('serves the files of the skills under the new filter before waiting for anything', async () => {
    const files = { slug: 'skills', path: path.join(root, 'team'), showHidden: false, include: ['review/**'], exclude: [], mcpSkills: ['*'] }
    const host = {
      config: { adt: { mcp: { enabled: true, skills: false }, cacheDir: root, ports: { server: 1 } }, projects: { main: { slug: 'main', directories: { app: { slug: 'app', files: { skills: files } } } } } },
      skillsFolder: path.join(root, 'devtool'),
      publish: async () => undefined,
      interfaces: () => 0
    } as unknown as McpServerHost
    const mcp = new DevtoolMcp(host)
    let ready!: () => void
    vi.spyOn(mcp.approvals, 'configure').mockImplementation(async () => new Promise<void>(resolve => {
      ready = resolve
    }))
    const skills = (mcp as unknown as { _skills: { _folders: SkillFolder[], configure: (folders: SkillFolder[]) => Promise<void> } })._skills

    const served = joinedSkillFiles(() => skills._folders)

    const configured = mcp.configure()
    try {
      expect(Buffer.from(await served.read('files/main/app/skills/review/references/checklist.md')).toString()).toBe('- tests\n')
      await expect(served.read('files/main/app/skills/private-notes/SKILL.md')).rejects.toThrow('is not a file of a served skill')
      expect((await served.list('files/main/app/skills')).map(entry => entry.name)).toEqual(['review'])
    } finally {
      ready()
      await configured
      await skills.configure([])
    }
  })
})

describe('joinedSkillFiles', () => {
  it('serves the skills of every folder under its prefix, only those its globs match', async () => {
    expect(await servedUris([
      { prefix: 'devtool', folder: path.join(root, 'devtool'), include: ['*'] },
      { prefix: 'files/team/team/skills', folder: path.join(root, 'team'), include: ['review', 'deploy-*'] }
    ])).toEqual([
      'skill://devtool/devtool-terminals/SKILL.md',
      'skill://files/team/team/skills/deploy-web/SKILL.md',
      'skill://files/team/team/skills/review/SKILL.md'
    ])
  })

  it('reads the files of a served skill and refuses the others', async () => {
    const files = joinedSkillFiles(() => [{ prefix: 'team', folder: path.join(root, 'team'), include: ['review'] }])

    expect(Buffer.from(await files.read('team/review/references/checklist.md')).toString()).toBe('- tests\n')
    await expect(files.read('team/private-notes/SKILL.md')).rejects.toThrow('team/private-notes/SKILL.md is not a file of a served skill')
    await expect(files.read('team/review/../private-notes/SKILL.md')).rejects.toThrow('is not a file of a served skill')
    await expect(files.read('other/review/SKILL.md')).rejects.toThrow('is not a file of a served skill')
  })

  it('serves nothing from a missing folder', async () => {
    expect(await servedUris([{ prefix: 'gone', folder: path.join(root, 'gone'), include: ['*'] }])).toEqual([])
  })

  it('serves from a filtered folder only the skills whose SKILL.md it shows, and only the files it shows', async () => {
    const team = path.join(root, 'team')
    await writeSkill(team, 'review', { 'references/secret.md': 'token\n', '.notes.md': 'notes\n' })
    await writeSkill(team, 'deploy-web', { 'notes.md': 'notes\n' })
    const filter = new FileFilter({ include: ['*/SKILL.md', 'review/references/**'], exclude: ['private-*', '**/secret*'], showHidden: true })
    const folders = [{ prefix: 'team', folder: team, include: ['*'], filter }]
    const files = joinedSkillFiles(() => folders)

    expect(await servedUris(folders)).toEqual(['skill://team/deploy-web/SKILL.md', 'skill://team/review/SKILL.md'])
    expect((await files.list('team')).map(entry => entry.name).sort()).toEqual(['deploy-web', 'review'])
    expect((await files.list('team/review')).map(entry => entry.name).sort()).toEqual(['SKILL.md', 'references'])
    expect((await files.list('team/review/references')).map(entry => entry.name)).toEqual(['checklist.md'])
    expect(Buffer.from(await files.read('team/review/references/checklist.md')).toString()).toBe('- tests\n')
    for (const file of ['team/review/references/secret.md', 'team/review/.notes.md', 'team/deploy-web/notes.md', 'team/private-notes/SKILL.md']) {
      await expect(files.read(file)).rejects.toThrow(`${file} is not a file of a served skill`)
    }
    expect(await servedUris([{ prefix: 'team', folder: team, include: ['*'], filter: new FileFilter({ include: ['*/references/**'], exclude: [], showHidden: false }) }])).toEqual([])
  })

  it('never serves through a symbolic link or another spelling what a filtered folder hides', async () => {
    const team = path.join(root, 'team')
    await writeSkill(team, 'review', { 'secret.md': 'token\n' })
    await fs.symlink(path.join(team, 'review', 'secret.md'), path.join(team, 'review', 'shown.md'))
    await fs.symlink(path.join(team, 'review'), path.join(team, 'linked'))
    const folders = [{ prefix: 'team', folder: team, include: ['*'], filter: new FileFilter({ include: null, exclude: ['review/secret.md'], showHidden: false }) }]
    const files = joinedSkillFiles(() => folders)
    const caseInsensitive = await fs.stat(path.join(team, 'REVIEW')).then(() => true, () => false)

    expect((await files.list('team')).map(entry => entry.name)).not.toContain('linked')
    expect((await files.list('team/review')).map(entry => entry.name).sort()).toEqual(['SKILL.md', 'references'])
    for (const file of ['team/review/shown.md', 'team/linked/secret.md', 'team/linked/SKILL.md', 'team/review//secret.md', 'team/review/secret.md/SKILL.md', ...(caseInsensitive ? ['team/review/SECRET.md'] : [])]) {
      await expect(files.read(file)).rejects.toThrow('is not a file of a served skill')
    }
  })

  it('never serves .git, nor names starting with a dot unless hidden files are shown, from an unfiltered folder', async () => {
    const team = path.join(root, 'team')
    await writeSkill(team, 'review', { '.env': 'TOKEN=1\n', '.git/config': '[core]\n', 'notes.md': 'notes\n' })
    await fs.symlink(path.join(team, 'review'), path.join(team, 'linked'))
    const hidden = joinedSkillFiles(() => [{ prefix: 'team', folder: team, include: ['review', 'linked'], filter: new FileFilter({ include: null, exclude: [], showHidden: false }) }])
    const shown = joinedSkillFiles(() => [{ prefix: 'team', folder: team, include: ['review', 'linked'], filter: new FileFilter({ include: null, exclude: [], showHidden: true }) }])

    expect((await hidden.list('team/review')).map(entry => entry.name).sort()).toEqual(['SKILL.md', 'notes.md', 'references'])
    expect((await hidden.list('team')).map(entry => entry.name).sort()).toEqual(['linked', 'review'])
    expect(Buffer.from(await hidden.read('team/linked/notes.md')).toString()).toBe('notes\n')
    for (const file of ['team/review/.env', 'team/review/.git/config', 'team/review/.GIT/config', 'team/linked/.env']) {
      await expect(hidden.read(file)).rejects.toThrow(`${file} is not a file of a served skill`)
    }
    expect((await shown.list('team/review')).map(entry => entry.name).sort()).toEqual(['.env', 'SKILL.md', 'notes.md', 'references'])
    expect(Buffer.from(await shown.read('team/review/.env')).toString()).toBe('TOKEN=1\n')
    await expect(shown.read('team/review/.git/config')).rejects.toThrow('is not a file of a served skill')
  })

  it('serves through a symbolic link of an unfiltered folder only what its names allow where the link leads', async () => {
    const team = path.join(root, 'team')
    await writeSkill(team, 'review', { '.env': 'TOKEN=1\n', 'notes.md': 'notes\n' })
    await fs.symlink('.env', path.join(team, 'review', 'public.md'))
    await fs.symlink('notes.md', path.join(team, 'review', 'linked.md'))
    const hidden = joinedSkillFiles(() => [{ prefix: 'team', folder: team, include: ['review'], filter: new FileFilter({ include: null, exclude: [], showHidden: false }) }])
    const shown = joinedSkillFiles(() => [{ prefix: 'team', folder: team, include: ['review'], filter: new FileFilter({ include: null, exclude: [], showHidden: true }) }])

    await expect(hidden.read('team/review/public.md')).rejects.toThrow('team/review/public.md is not a file of a served skill')
    expect(Buffer.from(await hidden.read('team/review/linked.md')).toString()).toBe('notes\n')
    expect((await hidden.list('team/review')).map(entry => entry.name).sort()).toEqual(['SKILL.md', 'linked.md', 'notes.md', 'references'])
    expect(Buffer.from(await shown.read('team/review/public.md')).toString()).toBe('TOKEN=1\n')
  })

  it('follows the folders it is given at each reload', async () => {
    let folders: SkillFolder[] = []
    const catalog = await SkillsExtension.load(joinedSkillFiles(() => folders))
    folders = [{ prefix: 'devtool', folder: path.join(root, 'devtool'), include: ['*'] }]

    expect(await catalog.reload()).toMatchObject({ added: ['skill://devtool/devtool-terminals/SKILL.md'], listChanged: true })
  })
})

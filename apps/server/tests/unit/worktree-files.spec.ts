import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyWorktreeFiles, listWorktreeFiles, type WorktreeFilesPlace } from '../../src/worktree-files.js'

let folder: string
let place: WorktreeFilesPlace

/**
 * Writes a file.
 * @param file - Its path.
 * @param content - Its content.
 */
async function write (file: string, content = 'value'): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content)
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-files-spec-')))
  const source = path.join(folder, 'repo')
  const worktree = path.join(folder, 'repo', '.worktrees', 'feature')
  place = { source, worktree, patterns: ['services/*/config/settings.local.js', '**/.env'], skipped: [worktree] }
  await write(path.join(source, 'services/api/config/settings.local.js'), 'api')
  await write(path.join(source, 'services/api/.env'), 'API=1')
  await write(path.join(source, 'services/web/.env'), 'WEB=1')
  await write(path.join(source, 'node_modules/pkg/.env'))
  await write(path.join(source, '.git/.env'))
  await write(path.join(worktree, 'services/web/.env'), 'WEB=mine')
  await write(path.join(worktree, 'services/api/package.json'), '{}')
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('worktree files', () => {
  it('lists the files matching the patterns that the worktree is missing, dependencies, git and the worktrees left out', async () => {
    expect(await listWorktreeFiles(place)).toEqual({
      missing: ['services/api/.env', 'services/api/config/settings.local.js'],
      present: ['services/web/.env'],
      copied: [],
      failed: []
    })
  })

  it('copies the files missing without writing over those the worktree holds', async () => {
    const report = await copyWorktreeFiles(place)
    expect(report).toEqual({ missing: [], present: ['services/web/.env'], copied: ['services/api/.env', 'services/api/config/settings.local.js'], failed: [] })
    expect(await fs.readFile(path.join(place.worktree, 'services/api/config/settings.local.js'), 'utf8')).toBe('api')
    expect(await fs.readFile(path.join(place.worktree, 'services/web/.env'), 'utf8')).toBe('WEB=mine')
    expect((await listWorktreeFiles(place)).missing).toEqual([])
  })

  it('copies only the files it is given, the other files missing left missing', async () => {
    const report = await copyWorktreeFiles(place, ['services/api/.env'])
    expect(report).toEqual({ missing: ['services/api/config/settings.local.js'], present: ['services/web/.env'], copied: ['services/api/.env'], failed: [] })
    await expect(fs.stat(path.join(place.worktree, 'services/api/config/settings.local.js'))).rejects.toThrow()
  })

  it('never copies a link, nor writes through a folder of the worktree leading outside it', async () => {
    await write(path.join(folder, 'secret.env'), 'SECRET=1')
    await write(path.join(folder, 'outside', 'keep'))
    await fs.mkdir(path.join(place.source, 'services', 'linked'), { recursive: true })
    await fs.symlink(path.join(folder, 'secret.env'), path.join(place.source, 'services', 'linked', '.env'))
    await write(path.join(place.source, 'services/escape/.env'), 'ESCAPE=1')
    await write(path.join(place.source, 'services/escape/deep/.env'), 'DEEP=1')
    await fs.symlink(path.join(folder, 'outside'), path.join(place.worktree, 'services', 'escape'))

    const report = await copyWorktreeFiles(place)
    expect(report.copied).not.toContain('services/linked/.env')
    expect(report.failed).toEqual([
      { path: 'services/escape/.env', error: 'its folder leads outside the worktree' },
      { path: 'services/escape/deep/.env', error: 'its folder leads outside the worktree' }
    ])
    await expect(fs.stat(path.join(folder, 'outside', '.env'))).rejects.toThrow()
    await expect(fs.stat(path.join(folder, 'outside', 'deep'))).rejects.toThrow()
  })

  it('never copies a file reached through a linked folder of the source', async () => {
    await write(path.join(folder, 'elsewhere', '.env'), 'ELSEWHERE=1')
    await fs.symlink(path.join(folder, 'elsewhere'), path.join(place.source, 'services', 'linked'))
    const report = await copyWorktreeFiles({ ...place, patterns: ['services/linked/.env', '**/.env'] })
    expect(report.copied).toEqual(['services/api/.env'])
    await expect(fs.stat(path.join(place.worktree, 'services', 'linked', '.env'))).rejects.toThrow()
  })

  it('never searches another worktree of the repository, even in a folder that is not hidden', async () => {
    const nested = path.join(place.source, 'wt', 'other')
    await write(path.join(nested, 'services/api/.env'), 'OTHER=1')
    await write(path.join(nested, 'services/other/.env'), 'OTHER=1')
    const report = await listWorktreeFiles({ ...place, skipped: [place.worktree, nested] })
    expect(report.missing).toEqual(['services/api/.env', 'services/api/config/settings.local.js'])
    expect((await listWorktreeFiles({ ...place, skipped: [place.worktree] })).missing).toContain('wt/other/services/other/.env')
  })

  it('lists nothing without patterns', async () => {
    expect(await listWorktreeFiles({ ...place, patterns: [] })).toEqual({ missing: [], present: [], copied: [], failed: [] })
  })
})

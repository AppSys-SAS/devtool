import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  vi.restoreAllMocks()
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

  it('copies only the files it is given, the other files missing and those gone from the source left missing', async () => {
    await fs.rm(path.join(place.source, 'services/api/config/settings.local.js'))
    const report = await copyWorktreeFiles(place, { only: ['services/api/.env', 'services/api/config/settings.local.js'] })
    expect(report).toEqual({ missing: ['services/api/config/settings.local.js'], present: ['services/web/.env'], copied: ['services/api/.env'], failed: [] })
    await expect(fs.stat(path.join(place.worktree, 'services/api/config/settings.local.js'))).rejects.toThrow()

    const other = await copyWorktreeFiles(place, { only: [] })
    expect(other.copied).toEqual([])
  })

  it('writes each file from the bytes it read, with the mode of the source whatever the umask, giving their hash', async () => {
    await fs.chmod(path.join(place.source, 'services/api/.env'), 0o664)
    const written = new Map<string, string>()
    const umask = process.umask(0o077)
    try {
      await copyWorktreeFiles(place, { only: ['services/api/.env'], written })
    } finally {
      process.umask(umask)
    }
    expect(written).toEqual(new Map([['services/api/.env', createHash('sha256').update('API=1').digest('hex')]]))
    expect((await fs.stat(path.join(place.worktree, 'services/api/.env'))).mode & 0o777).toBe(0o664)
  })

  it('never leaves a file partly written, nor what it was written to', async () => {
    const writeFile = fs.writeFile.bind(fs)
    vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file: Parameters<typeof fs.writeFile>[0]) => {
      await writeFile(file, 'API=')
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })
    const report = await copyWorktreeFiles(place, { only: ['services/api/.env'] })
    expect(report.failed).toEqual([{ path: 'services/api/.env', error: 'ENOSPC: no space left on device' }])
    expect(await fs.readdir(path.join(place.worktree, 'services/api'))).toEqual(['package.json'])
    expect((await listWorktreeFiles(place)).missing).toContain('services/api/.env')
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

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
  place = { source, worktree, patterns: ['apps/*/config/config.local.js', '**/.env'], skipped: [worktree] }
  await write(path.join(source, 'apps/api/config/config.local.js'), 'api')
  await write(path.join(source, 'apps/api/.env'), 'API=1')
  await write(path.join(source, 'apps/web/.env'), 'WEB=1')
  await write(path.join(source, 'node_modules/pkg/.env'))
  await write(path.join(source, '.git/.env'))
  await write(path.join(worktree, 'apps/web/.env'), 'WEB=mine')
  await write(path.join(worktree, 'apps/api/package.json'), '{}')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('worktree files', () => {
  it('lists the files matching the patterns that the worktree is missing, dependencies, git and the worktrees left out', async () => {
    expect(await listWorktreeFiles(place)).toEqual({
      missing: ['apps/api/.env', 'apps/api/config/config.local.js'],
      present: ['apps/web/.env'],
      copied: [],
      failed: []
    })
  })

  it('copies the files missing without writing over those the worktree holds', async () => {
    const report = await copyWorktreeFiles(place)
    expect(report).toEqual({ missing: [], present: ['apps/web/.env'], copied: ['apps/api/.env', 'apps/api/config/config.local.js'], failed: [] })
    expect(await fs.readFile(path.join(place.worktree, 'apps/api/config/config.local.js'), 'utf8')).toBe('api')
    expect(await fs.readFile(path.join(place.worktree, 'apps/web/.env'), 'utf8')).toBe('WEB=mine')
    expect((await listWorktreeFiles(place)).missing).toEqual([])
  })

  it('copies only the files it is given, the other files missing and those gone from the source left missing', async () => {
    await fs.rm(path.join(place.source, 'apps/api/config/config.local.js'))
    const report = await copyWorktreeFiles(place, { only: ['apps/api/.env', 'apps/api/config/config.local.js'] })
    expect(report).toEqual({ missing: ['apps/api/config/config.local.js'], present: ['apps/web/.env'], copied: ['apps/api/.env'], failed: [] })
    await expect(fs.stat(path.join(place.worktree, 'apps/api/config/config.local.js'))).rejects.toThrow()

    const other = await copyWorktreeFiles(place, { only: [] })
    expect(other.copied).toEqual([])
  })

  it('writes each file from the bytes it read, with the mode of the source whatever the umask, giving their hash', async () => {
    await fs.chmod(path.join(place.source, 'apps/api/.env'), 0o664)
    const written = new Map<string, string>()
    const umask = process.umask(0o077)
    try {
      await copyWorktreeFiles(place, { only: ['apps/api/.env'], written })
    } finally {
      process.umask(umask)
    }
    expect(written).toEqual(new Map([['apps/api/.env', createHash('sha256').update('API=1').digest('hex')]]))
    expect((await fs.stat(path.join(place.worktree, 'apps/api/.env'))).mode & 0o777).toBe(0o664)
  })

  it('never leaves a file partly written, nor what it was written to', async () => {
    const writeFile = fs.writeFile.bind(fs)
    vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file: Parameters<typeof fs.writeFile>[0]) => {
      await writeFile(file, 'API=')
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })
    const report = await copyWorktreeFiles(place, { only: ['apps/api/.env'] })
    expect(report.failed).toEqual([{ path: 'apps/api/.env', error: 'ENOSPC: no space left on device' }])
    expect(await fs.readdir(path.join(place.worktree, 'apps/api'))).toEqual(['package.json'])
    expect((await listWorktreeFiles(place)).missing).toContain('apps/api/.env')
  })

  it('never copies a link, nor writes through a folder of the worktree leading outside it', async () => {
    await write(path.join(folder, 'secret.env'), 'SECRET=1')
    await write(path.join(folder, 'outside', 'keep'))
    await fs.mkdir(path.join(place.source, 'apps', 'linked'), { recursive: true })
    await fs.symlink(path.join(folder, 'secret.env'), path.join(place.source, 'apps', 'linked', '.env'))
    await write(path.join(place.source, 'apps/escape/.env'), 'ESCAPE=1')
    await write(path.join(place.source, 'apps/escape/deep/.env'), 'DEEP=1')
    await fs.symlink(path.join(folder, 'outside'), path.join(place.worktree, 'apps', 'escape'))

    const report = await copyWorktreeFiles(place)
    expect(report.copied).not.toContain('apps/linked/.env')
    expect(report.failed).toEqual([
      { path: 'apps/escape/.env', error: 'its folder leads outside the worktree' },
      { path: 'apps/escape/deep/.env', error: 'its folder leads outside the worktree' }
    ])
    await expect(fs.stat(path.join(folder, 'outside', '.env'))).rejects.toThrow()
    await expect(fs.stat(path.join(folder, 'outside', 'deep'))).rejects.toThrow()
  })

  it('never copies a file reached through a linked folder of the source', async () => {
    await write(path.join(folder, 'elsewhere', '.env'), 'ELSEWHERE=1')
    await fs.symlink(path.join(folder, 'elsewhere'), path.join(place.source, 'apps', 'linked'))
    const report = await copyWorktreeFiles({ ...place, patterns: ['apps/linked/.env', '**/.env'] })
    expect(report.copied).toEqual(['apps/api/.env'])
    await expect(fs.stat(path.join(place.worktree, 'apps', 'linked', '.env'))).rejects.toThrow()
  })

  it('never searches another worktree of the repository, even in a folder that is not hidden', async () => {
    const nested = path.join(place.source, 'wt', 'other')
    await write(path.join(nested, 'apps/api/.env'), 'OTHER=1')
    await write(path.join(nested, 'apps/other/.env'), 'OTHER=1')
    const report = await listWorktreeFiles({ ...place, skipped: [place.worktree, nested] })
    expect(report.missing).toEqual(['apps/api/.env', 'apps/api/config/config.local.js'])
    expect((await listWorktreeFiles({ ...place, skipped: [place.worktree] })).missing).toContain('wt/other/apps/other/.env')
  })

  it('lists nothing without patterns', async () => {
    expect(await listWorktreeFiles({ ...place, patterns: [] })).toEqual({ missing: [], present: [], copied: [], failed: [] })
  })
})

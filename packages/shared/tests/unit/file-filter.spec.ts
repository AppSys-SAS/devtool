import { existsSync, readdirSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileFilter, filePatternProblem, resolveShownPath } from '../../src/file-filter.js'

let root: string

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-file-filter-'))
  await fs.mkdir(path.join(root, 'services', 'web'), { recursive: true })
  await fs.writeFile(path.join(root, 'services', 'web', '.env'), 'WEB=1\n')
  await fs.writeFile(path.join(root, 'services', 'web', '.secret'), 'token\n')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

/**
 * Makes the file system answer like a case-insensitive folder whose real path keeps the case asked, as a casefold
 * folder on Linux does, for the paths under the root: a name folding like a stored one under the full case mappings
 * of Unicode (`STRASSE` for `straße`) reaches it, its real path keeps the case asked, and only the listing of a
 * folder gives the stored names.
 */
function foldCase (): void {
  const folded = (name: string): string => name.toUpperCase().toLowerCase()
  const fold = (target: string): string => {
    if (!target.startsWith(`${root}${path.sep}`)) {
      return target
    }
    let current = root
    for (const name of target.slice(root.length + 1).split(path.sep)) {
      const stored = existsSync(current) ? readdirSync(current).find(entry => folded(entry) === folded(name)) : undefined
      current = path.join(current, stored ?? name)
    }
    return current
  }
  const lstat = fs.lstat.bind(fs)
  vi.spyOn(fs, 'lstat').mockImplementation((async (target: string) => lstat(fold(target))) as typeof fs.lstat)
  vi.spyOn(fs, 'realpath').mockImplementation((async (target: string) => {
    await lstat(fold(target))
    return target
  }) as typeof fs.realpath)
}

describe('resolveShownPath', () => {
  const filter = new FileFilter({ include: ['services/**'], exclude: ['services/web/.secret'], showHidden: true })

  it('decides on the case the disk gives, whatever the case of the path asked', async () => {
    foldCase()

    expect(await resolveShownPath(root, 'SERVICES/WEB/.ENV', filter)).toEqual({ path: 'services/web/.env', refused: null })
    for (const spelling of ['services/web/.SECRET', 'SERVICES/web/.secret', 'services/Web/.Secret']) {
      expect(await resolveShownPath(root, spelling, filter)).toEqual({ path: null, refused: 'hidden' })
    }
    expect(await resolveShownPath(root, 'services/WEB/new.txt', filter)).toEqual({ path: 'services/web/new.txt', refused: null })
  })

  it('keeps the entry asked for among names of one file, another case reaching only its own name', async () => {
    await fs.writeFile(path.join(root, 'services', 'web', 'z.md'), 'shared\n')
    await fs.link(path.join(root, 'services', 'web', 'z.md'), path.join(root, 'services', 'web', 'a.md'))
    foldCase()
    const readdir = fs.readdir.bind(fs) as (target: string) => Promise<string[]>
    vi.spyOn(fs, 'readdir').mockImplementation((async (target: string) => (await readdir(target)).sort()) as unknown as typeof fs.readdir)

    expect(await resolveShownPath(root, 'services/web/Z.md', filter)).toEqual({ path: 'services/web/z.md', refused: null })
    expect(await resolveShownPath(root, 'services/web/A.md', filter)).toEqual({ path: 'services/web/a.md', refused: null })
  })

  it('keeps a name reached through the full case mappings of Unicode', async () => {
    await fs.writeFile(path.join(root, 'services', 'web', 'straße.md'), 'street\n')
    foldCase()

    expect(await resolveShownPath(root, 'services/web/STRASSE.md', filter)).toEqual({ path: 'services/web/straße.md', refused: null })
  })

  it('refuses a path through a hidden file as hidden, and one through a shown file only for what it is', async () => {
    expect(await resolveShownPath(root, 'services/web/.secret/x', filter)).toEqual({ path: null, refused: 'hidden' })
    expect(await resolveShownPath(root, 'services/web/.env/x', filter)).toEqual({ path: 'services/web/.env/x', refused: null })
  })

  it('refuses a path that is not a plain relative path of the folder', async () => {
    for (const filePath of ['', '/services', 'services/../services/web/.env', 'services/./web', 'services//web', 'services/web/', 'services\\web', 'services/\0']) {
      expect(await resolveShownPath(root, filePath, filter)).toEqual({ path: null, refused: 'invalid' })
    }
  })
})

describe('FileFilter', () => {
  it('lets a folder lead to an included file only when the pattern goes on after it', () => {
    const filter = new FileFilter({ include: ['services/*/.env', 'docs/**/x.md'], exclude: [], showHidden: false })

    expect(filter.showsFolder('services/web')).toBe(true)
    expect(filter.showsFile('services/web/.env')).toBe(true)
    expect(filter.showsFolder('services/web/.env')).toBe(false)
    expect(filter.showsFolder('docs/a/x.md')).toBe(true)
  })

  it('always hides .git and the items moved aside, whatever the case of their names', () => {
    const filter = new FileFilter({ include: null, exclude: [], showHidden: true })

    for (const filePath of ['.git', '.GIT/HEAD', 'a/.Git/config', '.devtool-undo-1', '.DEVTOOL-UNDO-1/x']) {
      expect([filter.showsFile(filePath), filter.showsFolder(filePath)]).toEqual([false, false])
    }
    expect(filter.showsFile('.github/ci.yml')).toBe(true)
  })

  it('never leads a wildcard into a folder starting with a dot unless a pattern names it', () => {
    const filter = new FileFilter({ include: ['services/**/config/settings.local.*', '.acme/templates/**'], exclude: [], showHidden: false })

    expect(['services/web', 'services/web/src', '.acme', '.acme/templates'].map(folder => filter.showsFolder(folder))).toEqual([true, true, true, true])
    expect(['services/.cache', '.idea', '.acme/other'].map(folder => filter.showsFolder(folder))).toEqual([false, false, false])
  })
})

describe('filePatternProblem', () => {
  it('refuses a pattern the matcher cannot take, or whose braces expand without bound', () => {
    expect(filePatternProblem('a'.repeat(70_000))).toBe('is not a valid glob: pattern is too long')
    expect(filePatternProblem('{a,b}'.repeat(11))).toBe('expands to more than 1000 alternatives or 1000000 characters: split it')
    expect(filePatternProblem('{a,b}/{c,d}/**')).toBeNull()
    expect(filePatternProblem(`${'a'.repeat(65_530)}${'̈́'.repeat(6)}`)).toBe('is not a valid glob: pattern is too long')
  })

  it('refuses braces the expansion would drop or leave, so that an exclude never loses alternatives', () => {
    const alternatives = Array.from({ length: 100 }, (_, index) => `s${index}`).join(',')
    const truncated = `{${alternatives}}/${'**/'.repeat(16_000)}secret`

    expect(filePatternProblem(truncated)).toBe('expands to more than 1000 alternatives or 1000000 characters: split it')
    for (const pattern of ['logs/{a', 'a}b', '{a}']) {
      expect(filePatternProblem(pattern)).toBe('holds braces that do not expand to alternatives: write complete sets such as {a,b}, or a shorter glob')
    }
  })
})

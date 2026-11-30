import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ConfigFileState } from '@appsys-sas/devtool-config'
import type { McpFileChange } from '@appsys-sas/devtool-mcp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAgentChange, changeUnlessConfigChanges, UndoError } from '../../src/config-guard.js'
import { AgentSkillsFileSpace, TreeFileSpace } from '../../src/file-spaces.js'

let folder: string
let space: TreeFileSpace

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-config-guard-'))
  space = new TreeFileSpace('repo', folder, true)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

/**
 * Lists every file and folder of the folder, with their contents.
 * @returns Each path, a folder ending with `/`, a file with its content, anything else marked special.
 */
async function everything (): Promise<string[]> {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
  return Promise.all(entries.map(async entry => {
    const entryPath = path.relative(folder, path.join(entry.parentPath, entry.name))
    if (entry.isDirectory()) {
      return `${entryPath}/`
    }
    return entry.isFile() ? `${entryPath}=${await fs.readFile(path.join(folder, entryPath), 'utf-8')}` : `${entryPath}|special`
  })).then(list => list.sort())
}

/**
 * Builds a listing of the configuration that changes after the change, running something before giving it.
 * @param meanwhile Runs once the change is made, like someone changing files meanwhile.
 * @returns The listing.
 */
function changingSnapshot (meanwhile: () => Promise<void> = async () => undefined): () => Promise<ConfigFileState[]> {
  let calls = 0
  return async () => {
    calls += 1
    if (calls > 1) {
      await meanwhile()
    }
    return [{ path: 'config.yml', realPath: 'config.yml', hash: String(calls), error: null }]
  }
}

/**
 * Makes a change of an agent with a listing of the configuration.
 * @param snapshot Lists the configuration.
 * @param change The change.
 * @returns What the guard gives.
 */
async function guarded (snapshot: () => Promise<ConfigFileState[]>, change: McpFileChange): Promise<unknown> {
  return changeUnlessConfigChanges(snapshot, async () => applyAgentChange(space, change))
}

describe('changeUnlessConfigChanges', () => {
  it('keeps a change leaving the configuration as it was', async () => {
    await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')

    expect(await guarded(async () => [], { action: 'write', path: 'notes.md', content: 'more\n', baseUpdatedAt: (await space.read('notes.md')).updatedAt })).toMatchObject({ refused: false, result: { saved: true } })
    expect(await everything()).toEqual(['notes.md=more\n'])
  })

  it('undoes a write, a rename and a creation, leaving only what was there before', async () => {
    await fs.writeFile(path.join(folder, 'config.yml'), 'adt: {}\n')
    await fs.mkdir(path.join(folder, 'staging'))
    await fs.writeFile(path.join(folder, 'staging', 'part.yml'), 'part: true\n')
    const before = await everything()

    expect(await guarded(changingSnapshot(), { action: 'write', path: 'config.yml', content: 'adt: { mcp: { default: allow } }\n', baseUpdatedAt: (await space.read('config.yml')).updatedAt })).toEqual({ refused: true, reason: 'config' })
    expect(await guarded(changingSnapshot(), { action: 'write', path: 'new/deep/x.yml', content: 'x: 1\n', baseUpdatedAt: null })).toEqual({ refused: true, reason: 'config' })
    expect(await guarded(changingSnapshot(), { action: 'rename', path: 'staging', to: 'parts/evil' })).toEqual({ refused: true, reason: 'config' })
    expect(await guarded(changingSnapshot(), { action: 'create', path: 'cfg/dir.yml', kind: 'directory' })).toEqual({ refused: true, reason: 'config' })
    expect(await everything()).toEqual(before)
  })

  it('undoes a removal by moving back the item it moved aside, hidden from listings meanwhile, and removes it once kept', async () => {
    await fs.mkdir(path.join(folder, 'parts'))
    await fs.writeFile(path.join(folder, 'parts', 'a.yml'), 'a: 1\n')
    await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')
    execFileSync('mkfifo', [path.join(folder, 'pipe')])
    const before = await everything()
    let listed: string[] = []
    let onDisk: string[] = []

    expect(await guarded(changingSnapshot(async () => {
      listed = (await space.tree()).entries.map(entry => entry.path)
      onDisk = await everything()
    }), { action: 'remove', path: 'parts' })).toEqual({ refused: true, reason: 'config' })
    expect(listed).toEqual(['notes.md'])
    expect(onDisk.filter(entry => entry.startsWith('.devtool-undo-'))).toHaveLength(2)
    expect(await everything()).toEqual(before)

    expect(await guarded(async () => [], { action: 'remove', path: 'pipe' })).toEqual({ refused: false, result: null })
    expect(await everything()).toEqual(['notes.md=notes\n', 'parts/', 'parts/a.yml=a: 1\n'])
  })

  it('leaves what someone else wrote meanwhile and reports it, never overwriting it', async () => {
    await fs.writeFile(path.join(folder, 'config.yml'), 'adt: {}\n')
    const base = (await space.read('config.yml')).updatedAt

    const outcome = guarded(changingSnapshot(async () => {
      await fs.writeFile(path.join(folder, 'config.yml'), 'adt: { name: mine }\n')
    }), { action: 'write', path: 'config.yml', content: 'adt: { mcp: { default: allow } }\n', baseUpdatedAt: base })

    await expect(outcome).rejects.toThrow(UndoError)
    await expect(outcome).rejects.toThrow(`${path.join(folder, 'config.yml')}: changed since, left as it is`)
    expect(await everything()).toEqual(['config.yml=adt: { name: mine }\n'])
  })

  it('removes only what an undone creation made, keeping a folder someone filled meanwhile', async () => {
    expect(await guarded(changingSnapshot(async () => {
      await fs.writeFile(path.join(folder, 'new', 'mine.txt'), 'mine\n')
    }), { action: 'write', path: 'new/deep/x.yml', content: 'x: 1\n', baseUpdatedAt: null })).toEqual({ refused: true, reason: 'config' })

    expect(await everything()).toEqual(['new/', 'new/mine.txt=mine\n'])
  })

  it('never undoes a write over what someone wrote right after it', async () => {
    await fs.writeFile(path.join(folder, 'config.yml'), 'adt: {}\n')
    const write = space.write.bind(space)
    vi.spyOn(space, 'write').mockImplementation(async (...args) => {
      const file = await write(...args)
      await fs.writeFile(path.join(folder, 'config.yml'), 'adt: { name: mine }\n')
      return file
    })

    await expect(guarded(changingSnapshot(), { action: 'write', path: 'config.yml', content: 'adt: { mcp: { default: allow } }\n', baseUpdatedAt: (await space.read('config.yml')).updatedAt })).rejects.toThrow(`${path.join(folder, 'config.yml')}: changed since, left as it is`)
    expect(await everything()).toEqual(['config.yml=adt: { name: mine }\n'])
  })

  describe('never removes, when undoing a creation, what someone wrote right after it', () => {
    beforeEach(() => {
      const create = space.create.bind(space)
      vi.spyOn(space, 'create').mockImplementation(async (filePath, kind) => {
        const created = await create(filePath, kind)
        await fs.writeFile(path.join(folder, kind === 'file' ? filePath : `${filePath}/mine.yml`), 'mine: true\n')
        return created
      })
    })

    it('in the file created', async () => {
      await expect(guarded(changingSnapshot(), { action: 'create', path: 'cfg/new.yml', kind: 'file' })).rejects.toThrow(`${path.join(folder, 'cfg', 'new.yml')}: changed since, left as it is`)
      expect(await everything()).toEqual(['cfg/', 'cfg/new.yml=mine: true\n'])
    })

    it('in the folder created', async () => {
      expect(await guarded(changingSnapshot(), { action: 'create', path: 'parts', kind: 'directory' })).toEqual({ refused: true, reason: 'config' })
      expect(await everything()).toEqual(['parts/', 'parts/mine.yml=mine: true\n'])
    })
  })

  it('refuses in a filtered space every change of what it hides before changing anything, and still undoes what it lets through', async () => {
    const filtered = new TreeFileSpace('repo', folder, false, { include: ['services/*/.env', 'services/**/config/*.yml'], exclude: ['**/secret*'] })
    await fs.mkdir(path.join(folder, 'services', 'web', 'config'), { recursive: true })
    await fs.writeFile(path.join(folder, 'services', 'web', '.env'), 'A=1\n')
    await fs.writeFile(path.join(folder, 'services', 'web', 'notes.md'), 'notes\n')
    await fs.writeFile(path.join(folder, 'services', 'web', 'config', 'app.yml'), 'a: 1\n')
    await fs.writeFile(path.join(folder, 'services', 'web', 'config', 'secret.yml'), 's: 1\n')
    const before = await everything()
    const snapshot = vi.fn(async () => [])

    for (const change of [
      { action: 'write', path: 'services/web/notes.md', content: 'leak\n', baseUpdatedAt: null },
      { action: 'write', path: 'services/web/config/secret.yml', content: 'leak: true\n', baseUpdatedAt: null },
      { action: 'create', path: 'services/web/new.txt', kind: 'file' },
      { action: 'create', path: 'services/web/config/secret-dir', kind: 'directory' },
      { action: 'rename', path: 'services/web/.env', to: 'services/web/env.txt' },
      { action: 'rename', path: 'services/web/config/app.yml', to: 'services/web/config/secret-app.yml' },
      { action: 'rename', path: 'services/web/notes.md', to: 'services/web/config/notes.yml' },
      { action: 'remove', path: 'services/web/notes.md' },
      { action: 'remove', path: 'services/web/config' }
    ] satisfies McpFileChange[]) {
      await expect(changeUnlessConfigChanges(snapshot, async () => applyAgentChange(filtered, change))).rejects.toThrow(/is outside the include\/exclude of repo|holds files the include\/exclude of repo hides/)
    }
    expect(await everything()).toEqual(before)

    expect(await changeUnlessConfigChanges(changingSnapshot(), async () => applyAgentChange(filtered, { action: 'write', path: 'services/api/config/new.yml', content: 'n: 1\n', baseUpdatedAt: null }))).toEqual({ refused: true, reason: 'config' })
    expect(await changeUnlessConfigChanges(changingSnapshot(), async () => applyAgentChange(filtered, { action: 'rename', path: 'services/web/config/app.yml', to: 'services/web/config/main.yml' }))).toEqual({ refused: true, reason: 'config' })
    expect(await everything()).toEqual(before)
  })

  it('undoes the creation of a skill, its SKILL.md included, keeping a folder that was there', async () => {
    const skills = new AgentSkillsFileSpace('skills', folder)
    await fs.mkdir(path.join(folder, 'kept'))

    for (const skill of ['review', 'kept']) {
      expect(await changeUnlessConfigChanges(changingSnapshot(), async () => applyAgentChange(skills, { action: 'create', path: skill, kind: 'directory' }))).toEqual({ refused: true, reason: 'config' })
    }
    expect(await everything()).toEqual(['kept/'])
  })

  it('never moves back, when undoing a rename, what someone wrote in its place right after it', async () => {
    await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')
    const rename = space.rename.bind(space)
    vi.spyOn(space, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to)
      await fs.writeFile(path.join(folder, to), 'mine\n')
    })

    await expect(guarded(changingSnapshot(), { action: 'rename', path: 'notes.md', to: 'moved.md' })).rejects.toThrow(`${path.join(folder, 'moved.md')}: changed since, left as it is`)
    expect(await everything()).toEqual(['moved.md=mine\n'])
  })

  it('leaves a renamed item when something new took its place meanwhile, and reports it', async () => {
    await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')

    await expect(guarded(changingSnapshot(async () => {
      await fs.writeFile(path.join(folder, 'notes.md'), 'new notes\n')
    }), { action: 'rename', path: 'notes.md', to: 'moved.md' })).rejects.toThrow(`${path.join(folder, 'notes.md')}: something new lies there`)
    expect(await everything()).toEqual(['moved.md=notes\n', 'notes.md=new notes\n'])
  })

  describe('never overwrites what someone saves while a change is checked then undone', () => {
    /**
     * Saves a file right after the next call of a file system function, like someone saving it at that moment.
     * @param method The function.
     * @param file The relative path of the file saved.
     * @returns Once the undo is ready to run.
     */
    function saveAfterNext (method: 'readFile' | 'lstat', file: string): () => Promise<void> {
      return async () => {
        const original = fs[method].bind(fs) as (...args: unknown[]) => Promise<unknown>
        let saved = false
        vi.spyOn(fs, method).mockImplementation((async (...args: unknown[]) => {
          const result = original(...args)
          await result.catch(() => undefined)
          if (!saved) {
            saved = true
            await fs.writeFile(path.join(folder, file), 'mine\n')
          }
          return result
        }) as never)
      }
    }

    it('when a write is undone', async () => {
      await fs.writeFile(path.join(folder, 'config.yml'), 'adt: {}\n')

      await expect(guarded(changingSnapshot(saveAfterNext('readFile', 'config.yml')), { action: 'write', path: 'config.yml', content: 'adt: { mcp: { default: allow } }\n', baseUpdatedAt: (await space.read('config.yml')).updatedAt })).rejects.toThrow(`${path.join(folder, 'config.yml')}: changed since, left as it is, its previous content kept at`)
      expect(await everything()).toEqual([expect.stringMatching(/^\.devtool-undo-[^/]+=adt: \{\}\n$/), 'config.yml=mine\n'])
    })

    it('when the file a write created is removed', async () => {
      expect(await guarded(changingSnapshot(saveAfterNext('readFile', 'cfg/new.yml')), { action: 'write', path: 'cfg/new.yml', content: 'new: true\n', baseUpdatedAt: null })).toEqual({ refused: true, reason: 'config' })
      expect(await everything()).toEqual(['cfg/', 'cfg/new.yml=mine\n'])
    })

    it('when a rename is undone', async () => {
      await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')

      await expect(guarded(changingSnapshot(saveAfterNext('lstat', 'notes.md')), { action: 'rename', path: 'notes.md', to: 'moved.md' })).rejects.toThrow(`${path.join(folder, 'notes.md')}: something new lies there, ${path.join(folder, 'moved.md')} left as it is`)
      expect(await everything()).toEqual(['moved.md=notes\n', 'notes.md=mine\n'])
    })

    describe('through a descriptor opened before the undo, keeping what it wrote and reporting it', () => {
      let handle: fs.FileHandle | null = null

      afterEach(async () => {
        await handle?.close()
        handle = null
      })

      /**
       * Opens a file once the change is made, then writes through that descriptor right after the next read of a
       * file, like a program that kept the file open writing at that moment.
       * @param file The relative path of the file opened.
       * @returns Once the undo is ready to run.
       */
      function writeThroughOpenDescriptor (file: string): () => Promise<void> {
        return async () => {
          const opened = await fs.open(path.join(folder, file), 'r+')
          handle = opened
          const readFile = fs.readFile.bind(fs) as (...args: unknown[]) => Promise<unknown>
          let written = false
          vi.spyOn(fs, 'readFile').mockImplementation((async (...args: unknown[]) => {
            const result = await readFile(...args)
            if (!written) {
              written = true
              await opened.truncate(0)
              await opened.write('mine\n', 0)
            }
            return result
          }) as never)
        }
      }

      it('when a write is undone, putting the previous content back with its mode', async () => {
        await fs.writeFile(path.join(folder, 'config.yml'), 'adt: {}\n')
        await fs.chmod(path.join(folder, 'config.yml'), 0o640)

        await expect(guarded(changingSnapshot(writeThroughOpenDescriptor('config.yml')), { action: 'write', path: 'config.yml', content: 'adt: { mcp: { default: allow } }\n', baseUpdatedAt: (await space.read('config.yml')).updatedAt })).rejects.toThrow(`${path.join(folder, 'config.yml')}: written to meanwhile, what it holds is kept at`)
        expect(await everything()).toEqual([expect.stringMatching(/^\.devtool-undo-[^/]+=mine\n$/), 'config.yml=adt: {}\n'])
        expect((await fs.stat(path.join(folder, 'config.yml'))).mode & 0o777).toBe(0o640)
      })

      it('when the file a write created is removed', async () => {
        await expect(guarded(changingSnapshot(writeThroughOpenDescriptor('cfg/new.yml')), { action: 'write', path: 'cfg/new.yml', content: 'new: true\n', baseUpdatedAt: null })).rejects.toThrow(`${path.join(folder, 'cfg', 'new.yml')}: written to meanwhile, what it holds is kept at`)
        expect(await everything()).toEqual(['cfg/', expect.stringMatching(/^cfg\/\.devtool-undo-[^/]+=mine\n$/)])
      })
    })

    it('when a removal is undone', async () => {
      await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')

      await expect(guarded(changingSnapshot(saveAfterNext('lstat', 'notes.md')), { action: 'remove', path: 'notes.md' })).rejects.toThrow(`${path.join(folder, 'notes.md')}: something new lies there or it could not be put back, the removed item is kept at`)
      expect(await everything()).toEqual([expect.stringMatching(/^\.devtool-undo-[^/]+=notes\n$/), 'notes.md=mine\n'])
    })
  })

  it('makes no change while a file of the configuration cannot be read or does not parse, a missing one aside', async () => {
    for (const error of ['EPARSE', 'EISDIR', 'EACCES', 'ELOOP']) {
      expect(await guarded(async () => [{ path: 'config.yml', realPath: 'config.yml', hash: null, error }], { action: 'write', path: 'notes.md', content: 'notes\n', baseUpdatedAt: null })).toEqual({ refused: true, reason: 'unreadable' })
    }
    expect(await everything()).toEqual([])

    expect(await guarded(async () => [{ path: 'config.local.yml', realPath: null, hash: null, error: 'ENOENT' }], { action: 'write', path: 'notes.md', content: 'notes\n', baseUpdatedAt: null })).toMatchObject({ refused: false })
    expect(await everything()).toEqual(['notes.md=notes\n'])
  })

  it('undoes a change whose listing of the configuration fails afterwards', async () => {
    let calls = 0
    const snapshot = async (): Promise<ConfigFileState[]> => {
      calls += 1
      if (calls > 1) {
        throw new Error('EISDIR')
      }
      return []
    }

    expect(await guarded(snapshot, { action: 'create', path: 'cfg/dir.yml', kind: 'directory' })).toEqual({ refused: true, reason: 'config' })
    expect(await everything()).toEqual([])
  })
})

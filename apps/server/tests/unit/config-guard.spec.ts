import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ConfigFileState } from '@appsys-sas/devtool-config'
import type { McpFileChange } from '@appsys-sas/devtool-mcp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyAgentChange, changeUnlessConfigChanges, UndoError } from '../../src/config-guard.js'
import { TreeFileSpace } from '../../src/file-spaces.js'

let folder: string
let space: TreeFileSpace

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-config-guard-'))
  space = new TreeFileSpace('repo', folder, true)
})

afterEach(async () => {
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

  it('leaves a renamed item when something new took its place meanwhile, and reports it', async () => {
    await fs.writeFile(path.join(folder, 'notes.md'), 'notes\n')

    await expect(guarded(changingSnapshot(async () => {
      await fs.writeFile(path.join(folder, 'notes.md'), 'new notes\n')
    }), { action: 'rename', path: 'notes.md', to: 'moved.md' })).rejects.toThrow(`${path.join(folder, 'notes.md')}: something new lies there`)
    expect(await everything()).toEqual(['moved.md=notes\n', 'notes.md=new notes\n'])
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

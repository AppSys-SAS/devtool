import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@appsys-sas/devtool-shared'
import { FORGE_LOCAL_FILE, ForgeLocalStore } from '../../src/forge-local.js'

const KEY = 'git/repo/pulls'
const DAY = 24 * 60 * 60 * 1000

let folder: string
let store: ForgeLocalStore

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-local-'))
  store = new ForgeLocalStore()
  store.configure(folder)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('what the devtool keeps about the items of the forges', () => {
  it('keeps the texts being written and the files viewed of an item, in a file another store reads again', async () => {
    await store.writeDraft(KEY, 7, 'comment', 'Looks good')
    await store.writeDraft(KEY, 7, 'reply:d1', 'Why?')
    const changed = await store.writeViewed(KEY, 7, 'src/a.ts', 'f1')

    expect(changed).toEqual({ key: KEY, number: 7, drafts: { 'comment': 'Looks good', 'reply:d1': 'Why?' }, viewed: { 'src/a.ts': 'f1' }, error: null })
    const again = new ForgeLocalStore()
    again.configure(folder)
    expect(await again.read(KEY, 7)).toEqual(changed)
    expect(await again.read(KEY, 8)).toEqual({ key: KEY, number: 8, drafts: {}, viewed: {}, error: null })
  })

  it('forgets a text sent or left blank and a mark taken back, and drops an item left with nothing', async () => {
    await store.writeDraft(KEY, 7, 'comment', 'Draft')
    await store.writeViewed(KEY, 7, 'src/a.ts', 'f1')

    expect((await store.writeDraft(KEY, 7, 'comment', '  \n')).drafts).toEqual({})
    expect((await store.writeViewed(KEY, 7, 'src/a.ts', null)).viewed).toEqual({})
    expect(JSON.parse(await fs.readFile(path.join(folder, FORGE_LOCAL_FILE), 'utf8'))).toEqual({ items: {} })
  })

  it('keeps every change asked together, one after another', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, index) => store.writeDraft(KEY, 7, `reply:${index}`, `text ${index}`)))

    expect(Object.keys((await store.read(KEY, 7)).drafts)).toHaveLength(10)
  })

  it('drops the items untouched for sixty days and keeps the others', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
    await store.writeDraft(KEY, 1, 'comment', 'Old')
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z').getTime() + 40 * DAY)
    await store.writeDraft(KEY, 2, 'comment', 'Recent')
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z').getTime() + 61 * DAY)
    await store.writeDraft(KEY, 3, 'comment', 'New')

    expect((await store.read(KEY, 1)).drafts).toEqual({})
    expect((await store.read(KEY, 2)).drafts).toEqual({ comment: 'Recent' })
    expect((await store.read(KEY, 3)).drafts).toEqual({ comment: 'New' })
  })

  it('reads a file that is not JSON as nothing kept, logged once, and writes it again on the next change', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    await fs.writeFile(path.join(folder, FORGE_LOCAL_FILE), '{ not json')

    expect(await store.read(KEY, 7)).toMatchObject({ drafts: {}, viewed: {} })
    expect(await store.read(KEY, 7)).toMatchObject({ drafts: {} })
    expect(warn).toHaveBeenCalledTimes(1)
    await store.writeDraft(KEY, 7, 'comment', 'Again')
    const written = JSON.parse(await fs.readFile(path.join(folder, FORGE_LOCAL_FILE), 'utf8')) as { items: Record<string, { drafts: unknown }> }
    expect(written.items[`${KEY}#7`].drafts).toEqual({ comment: 'Again' })
  })

  it('refuses a text or a path too long to be kept, keeping what was kept', async () => {
    await store.writeDraft(KEY, 7, 'comment', 'Kept')

    await expect(store.writeDraft(KEY, 7, 'comment', 'x'.repeat(200_001))).rejects.toThrow('too long')
    await expect(store.writeViewed(KEY, 7, 'p'.repeat(1001), 'f1')).rejects.toThrow('too long')
    expect((await store.read(KEY, 7)).drafts).toEqual({ comment: 'Kept' })
  })
})

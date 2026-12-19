import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@parcel/watcher'

/** The callback of each folder watched, by folder, as the watcher of the system calls it. */
const watched = new Map<string, (error: Error | null, events: Event[]) => void>()
/** The paths left out of each folder watched, by folder. */
const ignored = new Map<string, readonly string[]>()
/** The folders whose watching stopped. */
const unsubscribed: string[] = []
/** The folders the watcher of the system cannot watch, as a folder gone. */
const failing = new Set<string>()

vi.mock('@parcel/watcher', () => ({
  subscribe: async (folder: string, callback: (error: Error | null, events: Event[]) => void, options: { ignore: string[] }) => {
    if (failing.has(folder)) {
      throw new Error(`${folder} does not exist`)
    }
    watched.set(folder, callback)
    ignored.set(folder, options.ignore)
    return {
      unsubscribe: async () => {
        unsubscribed.push(folder)
        watched.delete(folder)
      }
    }
  }
}))

const { GitWatchers } = await import('../../src/git-watch.js')

const root = path.resolve('/repos/shop')
const gitFolder = path.join(root, '.git')
const nested = path.join(root, 'apps', 'client')

/**
 * Tells the watcher of a folder about changed files, as the watcher of the system does.
 * @param folder The folder.
 * @param files The files changed.
 */
function change (folder: string, ...files: string[]): void {
  watched.get(folder)?.(null, files.map(file => ({ type: 'update', path: file })))
}

beforeEach(() => {
  vi.useFakeTimers()
  watched.clear()
  ignored.clear()
  unsubscribed.length = 0
  failing.clear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GitWatchers', () => {
  it('tells a repository changed a second after the first change of a burst, the burst told once', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [gitFolder, root] }])
    await vi.waitFor(() => expect([...watched.keys()]).toEqual([root]))

    change(root, path.join(root, 'a.txt'))
    await vi.advanceTimersByTimeAsync(500)
    change(root, path.join(root, 'b.txt'), path.join(gitFolder, 'index'))
    await vi.advanceTimersByTimeAsync(499)
    expect(changed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledWith('shop')
    await vi.advanceTimersByTimeAsync(5000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('tells a repository whose changes never stop once a second, never waiting for them to stop', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))

    for (let tick = 0; tick < 6; tick++) {
      change(root, path.join(gitFolder, 'index'), path.join(gitFolder, 'logs', 'HEAD'))
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('leaves out the files git writes aside in its folder, but not the lock files of the checkout', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [gitFolder, root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))

    change(root, path.join(gitFolder, 'index.lock'), path.join(gitFolder, 'refs', 'heads', 'main.lock'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(changed).not.toHaveBeenCalled()

    change(root, path.join(root, 'deps.lock'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('tells a repository changed when its watching fails, its changes then possibly lost', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))

    watched.get(root)?.(new Error('events overflowed'), [])
    await vi.advanceTimersByTimeAsync(1000)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('leaves the folders of another repository lying inside out of the watching of the outer one', async () => {
    const watchers = new GitWatchers(vi.fn())
    watchers.watch([
      { id: 'shop', gitFolder, folders: [root] },
      { id: 'client', gitFolder: path.join(nested, '.git'), folders: [nested] }
    ])
    await vi.waitFor(() => expect([...watched.keys()].sort()).toEqual([root, nested].sort()))
    expect(ignored.get(root)).toContain(nested)
    expect(ignored.get(nested)).not.toContain(root)
  })

  it('watches again a folder removed and put back, the repository read again, its watching following the folder gone', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))

    watched.get(root)?.(null, [{ type: 'delete', path: root }, { type: 'delete', path: path.join(root, 'a.txt') }])
    await vi.waitFor(() => expect(unsubscribed).toEqual([root]))
    await vi.advanceTimersByTimeAsync(1000)
    expect(changed).toHaveBeenCalledTimes(1)

    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))
  })

  it('tries again a folder that could not be watched once the repositories are watched again', async () => {
    failing.add(root)
    const watchers = new GitWatchers(vi.fn())
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.advanceTimersByTimeAsync(0)
    expect(watched.has(root)).toBe(false)

    failing.delete(root)
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(watched.has(root)).toBe(true))
  })

  it('stops watching the folders no longer listed, and everything for good once closed, nothing told after', async () => {
    const changed = vi.fn()
    const watchers = new GitWatchers(changed)
    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }, { id: 'client', gitFolder: path.join(nested, '.git'), folders: [nested] }])
    await vi.waitFor(() => expect(watched.size).toBe(2))

    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.waitFor(() => expect(unsubscribed).toEqual([nested]))

    change(root, path.join(root, 'a.txt'))
    await watchers.close()
    await vi.advanceTimersByTimeAsync(5000)
    expect(changed).not.toHaveBeenCalled()
    expect(unsubscribed).toEqual([nested, root])

    watchers.watch([{ id: 'shop', gitFolder, folders: [root] }])
    await vi.advanceTimersByTimeAsync(0)
    expect(watched.size).toBe(0)
  })
})

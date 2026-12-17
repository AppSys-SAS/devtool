import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { GitDiffContent } from '@appsys-sas/devtool-shared'
import { findLinks, type RevisionObject } from './objects.js'
import { gitEnvironment } from './run.js'

/** The most bytes of each version of a medium shown. */
export const MAX_MEDIA_BYTES = 100 * 1024 * 1024

/** The media types of the images, videos and documents whose changes are shown as they look, by file extension. */
const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.pdf': 'application/pdf'
}

/** A version of a medium, read only when the browser asks for it, the same `identity` standing for the same bytes. */
export type MediaSource
  = | { kind: 'blob', identity: string, folder: string, object: string, size: number }
    | { kind: 'file', identity: string, path: string, size: number, version: { inode: number, modified: number } }
    | { kind: 'stream', identity: string, size: number | null, open: () => Promise<Readable | null> }

/** The change of a medium: where both versions are read, null for a version absent. */
export interface MediaChange {
  kind: 'mediaSources'
  mime: string
  before: MediaSource | null
  after: MediaSource | null
}

/** The change of a file: the diff as the page shows it, or a medium whose versions are read later. */
export type ChangeDiff = GitDiffContent | MediaChange

/** The bytes of a version asked for, both ends included. */
export interface MediaRange {
  start: number
  end: number
}

/**
 * Gives the media type of a file shown as it looks.
 * @param file The path of the file.
 * @returns The media type, null for a file shown as text or binary.
 */
export function mediaTypeOf (file: string): string | null {
  return MEDIA_TYPES[path.extname(file).toLowerCase()] ?? null
}

/**
 * Gives the versions of a medium revisions name, as {@link findRevisions} found them.
 * @param folder The root of the checkout, where the paths of the index start.
 * @param revisions The revisions, such as `HEAD:<path>` or `:0:<path>`.
 * @param found What each revision names, in the same order.
 * @returns Each version, `absent` when the revision names nothing, `other` for a link, a submodule or a tree.
 * @throws When git cannot be run, refuses or does not answer in time.
 */
export async function revisionMedia (folder: string, revisions: readonly string[], found: readonly RevisionObject[]): Promise<(MediaSource | 'absent' | 'other')[]> {
  const files = revisions.filter((_, index) => found[index]?.kind === 'blob')
  const linked = await findLinks(folder, files)
  const links = new Set(files.filter((_, index) => linked[index]))
  return found.map((object, index) => {
    if (object.kind !== 'blob' || links.has(revisions[index])) {
      return object.kind === 'absent' ? 'absent' : 'other'
    }
    return { kind: 'blob', identity: `blob:${folder}:${object.object}`, folder, object: object.object, size: object.size }
  })
}

/**
 * Finds a file on disk without reading it, a link never followed.
 * @param file The path of the file.
 * @returns The version, `absent` when it is missing, `other` when it is a link or not a file.
 * @throws When it cannot be found otherwise.
 */
export async function findWorkingMedia (file: string): Promise<MediaSource | 'absent' | 'other'> {
  const stat = await fs.lstat(file).catch((error: unknown) => {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      return null
    }
    throw error
  })
  if (!stat) {
    return 'absent'
  }
  if (!stat.isFile()) {
    return 'other'
  }
  const version = { inode: stat.ino, modified: stat.mtimeMs }
  return { kind: 'file', identity: `file:${file}:${stat.size}:${version.inode}:${version.modified}`, path: file, size: stat.size, version }
}

/**
 * Puts the two versions of a medium together, unless either is not a file.
 * @param mime The media type.
 * @param before The version before.
 * @param after The version after.
 * @returns The change, too large when a version holds more than {@link MAX_MEDIA_BYTES}, null when a version is not a
 *   file and the change is read as bytes instead.
 */
export function mediaChange (mime: string, before: MediaSource | 'absent' | 'other', after: MediaSource | 'absent' | 'other'): ChangeDiff | null {
  if (before === 'other' || after === 'other') {
    return null
  }
  const [first, second] = [before, after].map(side => (side === 'absent' ? null : side))
  if ([first, second].some(side => (side?.size ?? 0) > MAX_MEDIA_BYTES)) {
    return { kind: 'tooLarge', beforeSize: first?.size ?? null, afterSize: second?.size ?? null }
  }
  return { kind: 'mediaSources', mime, before: first, after: second }
}

/**
 * Gives only the bytes of a range of a stream, counted from its first byte, the stream stopped once the range is read.
 * @param stream The stream.
 * @param range The bytes kept.
 * @yields The bytes of the range, in order.
 */
async function* keepRange (stream: Readable, range: MediaRange): AsyncGenerator<Buffer> {
  let position = 0
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    const from = Math.max(0, range.start - position)
    const to = Math.min(chunk.length, range.end + 1 - position)
    position += chunk.length
    if (from < to) {
      yield chunk.subarray(from, to)
    }
    if (position > range.end) {
      return
    }
  }
}

/**
 * Reads a version of a medium, or a range of its bytes; a file on disk is read only while it is the very file found,
 * of the same size and last change, never beyond its size.
 * @param source The version.
 * @param range The bytes asked for, null for all of them.
 * @returns The bytes, null when the version can no longer be read or a file is no longer the one found.
 * @throws When it cannot be read otherwise.
 */
export async function openMedia (source: MediaSource, range: MediaRange | null): Promise<Readable | null> {
  if (source.kind === 'file') {
    const handle = await fs.open(source.path, constants.O_RDONLY | constants.O_NOFOLLOW).catch((error: unknown) => {
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        return null
      }
      throw error
    })
    if (!handle) {
      return null
    }
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.size !== source.size || opened.ino !== source.version.inode || opened.mtimeMs !== source.version.modified) {
        await handle.close()
        return null
      }
      if (source.size === 0) {
        await handle.close()
        return Readable.from([])
      }
      return handle.createReadStream({ start: range?.start ?? 0, end: range?.end ?? source.size - 1 })
    } catch (error) {
      await handle.close().catch(() => undefined)
      throw error
    }
  }
  let stream: Readable | null
  if (source.kind === 'blob') {
    const child = spawn('git', ['-C', source.folder, 'cat-file', 'blob', source.object], { env: await gitEnvironment(), stdio: ['ignore', 'pipe', 'ignore'] })
    child.on('error', () => undefined)
    child.stdout.once('close', () => child.kill('SIGKILL'))
    stream = child.stdout
  } else {
    stream = await source.open()
  }
  if (!stream || !range) {
    return stream
  }
  const inner = stream
  return Readable.from(keepRange(inner, range)).once('close', () => inner.destroy())
}

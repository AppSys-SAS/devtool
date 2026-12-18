import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline, Transform } from 'node:stream'
import type { GitDiffContent } from '@appsys-sas/devtool-shared'
import { type ChangeDiff, MAX_MEDIA_BYTES, type MediaRange, type MediaSource, openMedia } from '@appsys-sas/devtool-git'

/** Where the server serves the versions of the media of the diffs, each under a token of its own. */
export const GIT_MEDIA_PATH = '/git-media/'

/** How many versions of media keep their address, the ones offered longest ago forgotten first. */
const KEPT_MEDIA = 500

/**
 * Tells which bytes a request asks for, a single range of the `Range` header as browsers send it.
 * @param header The header, undefined when the request has none.
 * @param size The size of the version.
 * @returns The range, null for every byte, `unsatisfiable` for a range outside the version.
 */
export function rangeOf (header: string | undefined, size: number): MediaRange | null | 'unsatisfiable' {
  const found = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!found || (!found[1] && !found[2]) || size === 0) {
    return null
  }
  if (!found[1]) {
    return Number(found[2]) === 0 ? 'unsatisfiable' : { start: Math.max(0, size - Number(found[2])), end: size - 1 }
  }
  const start = Number(found[1])
  const end = found[2] ? Math.min(Number(found[2]), size - 1) : size - 1
  if (start >= size) {
    return 'unsatisfiable'
  }
  return end < start ? null : { start, end }
}

/**
 * Stops a stream once more than a number of bytes went through it.
 * @param limit The most bytes let through.
 * @returns The filter.
 */
function limitTo (limit: number): Transform {
  let passed = 0
  return new Transform({
    transform (chunk: Buffer, _encoding, done) {
      passed += chunk.length
      done(passed > limit ? new Error(`more than ${limit} bytes`) : null, chunk)
    }
  })
}

/** The versions of the media of the diffs shown, each served at an address no other page can guess. */
export class GitMediaShelf {
  private readonly _tokens = new Map<string, string>()
  private readonly _media = new Map<string, { source: MediaSource, mime: string }>()

  /**
   * Gives the address a version is served at, the same for the same bytes while it is kept.
   * @param source The version.
   * @param mime Its media type.
   * @returns The address, from the root of the server.
   */
  address (source: MediaSource, mime: string): string {
    const token = this._tokens.get(source.identity) ?? randomUUID()
    this._tokens.delete(source.identity)
    this._tokens.set(source.identity, token)
    this._media.delete(token)
    this._media.set(token, { source, mime })
    for (const [identity, forgotten] of this._tokens) {
      if (this._tokens.size <= KEPT_MEDIA) {
        break
      }
      this._tokens.delete(identity)
      this._media.delete(forgotten)
    }
    return `${GIT_MEDIA_PATH}${token}`
  }

  /**
   * Turns a diff into the form the page reads, the versions of a medium given by their address.
   * @param content The diff.
   * @returns The diff the page reads.
   */
  publish (content: ChangeDiff): GitDiffContent {
    if (content.kind !== 'mediaSources') {
      return content
    }
    const { mime, before, after } = content
    return {
      kind: 'media',
      mime,
      before: before && this.address(before, mime),
      after: after && this.address(after, mime),
      beforeSize: before?.size ?? null,
      afterSize: after?.size ?? null
    }
  }

  /**
   * Answers a request for a version: all its bytes or the range asked for, read as they are sent, never more than its
   * size, or than {@link MAX_MEDIA_BYTES} for a version of unknown size; a version opened for a request whose
   * connection closed, or that cannot be sent, is closed.
   * @param req The request.
   * @param res The answer.
   * @throws When the version cannot be opened.
   */
  async serve (req: IncomingMessage, res: ServerResponse): Promise<void> {
    const token = (req.url ?? '').split('?')[0].slice(GIT_MEDIA_PATH.length)
    const found = this._media.get(token)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' })
      res.end()
      return
    }
    if (!found) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
      return
    }
    const { source, mime } = found
    const range = source.size === null ? null : rangeOf(req.headers.range, source.size)
    if (range === 'unsatisfiable') {
      res.writeHead(416, { 'content-range': `bytes */${source.size}` })
      res.end()
      return
    }
    const stream = await openMedia(source, range)
    if (!stream) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
      return
    }
    if (res.destroyed) {
      stream.destroy()
      return
    }
    const length = range ? range.end - range.start + 1 : source.size
    res.writeHead(range ? 206 : 200, {
      'content-type': mime,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
      'accept-ranges': source.size === null ? 'none' : 'bytes',
      ...(length === null ? {} : { 'content-length': String(length) }),
      ...(range ? { 'content-range': `bytes ${range.start}-${range.end}/${source.size}` } : {})
    })
    if (req.method === 'HEAD') {
      stream.destroy()
      res.end()
      return
    }
    try {
      pipeline(stream, limitTo(length ?? MAX_MEDIA_BYTES), res, () => undefined)
    } catch (error) {
      stream.destroy()
      throw error
    }
  }
}

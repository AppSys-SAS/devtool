import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { findWorkingMedia, MAX_MEDIA_BYTES } from '@appsys-sas/devtool-git'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_MEDIA_PATH, GitMediaShelf, rangeOf } from '../../src/git-media.js'

let folder: string
let server: http.Server
let origin: string
let shelf: GitMediaShelf

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-git-media-'))
  shelf = new GitMediaShelf()
  server = http.createServer((req, res) => {
    shelf.serve(req, res).catch(() => {
      res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise(resolve => {
    server.close(resolve)
  })
  await fs.rm(folder, { recursive: true, force: true })
})

describe('the media of the diffs', () => {
  it('serves a version at an address of its own, all of it or the range asked for, and nothing at an unknown address', async () => {
    const file = path.join(folder, 'clip.mp4')
    await fs.writeFile(file, '0123456789')
    const source = await findWorkingMedia(file)
    if (typeof source === 'string') {
      throw new Error(`${file} is ${source}`)
    }
    const address = shelf.address(source, 'video/mp4')
    expect(address).toMatch(new RegExp(`^${GIT_MEDIA_PATH}[0-9a-f-]{36}$`))
    expect(shelf.address({ ...source }, 'video/mp4')).toBe(address)

    const whole = await fetch(`${origin}${address}`)
    expect(whole.status).toBe(200)
    expect(Object.fromEntries(['content-type', 'content-length', 'accept-ranges', 'x-content-type-options'].map(name => [name, whole.headers.get(name)]))).toEqual({ 'content-type': 'video/mp4', 'content-length': '10', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' })
    expect(await whole.text()).toBe('0123456789')

    const part = await fetch(`${origin}${address}`, { headers: { Range: 'bytes=2-5' } })
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-5/10', '2345'])
    const tail = await fetch(`${origin}${address}`, { headers: { Range: 'bytes=-3' } })
    expect([tail.status, await tail.text()]).toEqual([206, '789'])
    const outside = await fetch(`${origin}${address}`, { headers: { Range: 'bytes=10-' } })
    expect([outside.status, outside.headers.get('content-range')]).toEqual([416, 'bytes */10'])

    const none = await fetch(`${origin}${address}`, { headers: { Range: 'bytes=-0' } })
    expect([none.status, none.headers.get('content-range')]).toEqual([416, 'bytes */10'])
    const head = await fetch(`${origin}${address}`, { method: 'HEAD' })
    expect([head.status, head.headers.get('content-length')]).toEqual([200, '10'])

    expect((await fetch(`${origin}${GIT_MEDIA_PATH}unknown`)).status).toBe(404)
    expect((await fetch(`${origin}${address}`, { method: 'POST' })).status).toBe(405)
    await fs.writeFile(file, '0123456789 and more')
    expect((await fetch(`${origin}${address}`)).status).toBe(404)
    await fs.rm(file)
    expect((await fetch(`${origin}${address}`)).status).toBe(404)
  })

  it('turns the versions of a medium into their addresses and sizes, and leaves another diff as it is', () => {
    const blob = { kind: 'blob' as const, identity: 'blob:a', folder, object: 'a', size: 4 }
    expect(shelf.publish({ kind: 'mediaSources', mime: 'image/png', before: blob, after: null })).toEqual({ kind: 'media', mime: 'image/png', before: expect.stringMatching(/^\/git-media\//) as unknown, after: null, beforeSize: 4, afterSize: null })
    expect(shelf.publish({ kind: 'text', before: 'a', after: 'b' })).toEqual({ kind: 'text', before: 'a', after: 'b' })
  })

  it('stops a version of unknown size once it goes past the limit', async () => {
    const chunk = Buffer.alloc(1024 * 1024)
    const chunks = Array.from({ length: Math.ceil(MAX_MEDIA_BYTES / chunk.length) + 1 }, () => chunk)
    const address = shelf.address({ kind: 'stream', identity: 'forge:big', size: null, open: async () => Readable.from(chunks) }, 'application/pdf')
    const answer = await fetch(`${origin}${address}`)
    expect(answer.headers.get('accept-ranges')).toBe('none')
    await expect(answer.arrayBuffer()).rejects.toThrow()
  })

  it('serves every byte of a version of known size past the limit of unknown sizes, and nothing past its size', async () => {
    const chunk = Buffer.alloc(1024 * 1024)
    const size = MAX_MEDIA_BYTES + chunk.length
    const whole = shelf.address({ kind: 'stream', identity: 'artifact:big', size, open: async () => Readable.from(Array.from({ length: size / chunk.length }, () => chunk)) }, 'application/zip')
    expect((await (await fetch(`${origin}${whole}`)).arrayBuffer()).byteLength).toBe(size)
    const longer = shelf.address({ kind: 'stream', identity: 'artifact:longer', size: 4, open: async () => Readable.from([Buffer.from('abcdefgh')]) }, 'application/zip')
    await expect(fetch(`${origin}${longer}`).then(async answer => answer.arrayBuffer())).rejects.toThrow()
  })

  it('reads the single range browsers send, every byte for anything else', () => {
    expect(rangeOf(undefined, 10)).toBeNull()
    expect(rangeOf('bytes=0-', 10)).toEqual({ start: 0, end: 9 })
    expect(rangeOf('bytes=4-100', 10)).toEqual({ start: 4, end: 9 })
    expect(rangeOf('bytes=-20', 10)).toEqual({ start: 0, end: 9 })
    expect(rangeOf('bytes=5-2', 10)).toBeNull()
    expect(rangeOf('bytes=0-1,4-5', 10)).toBeNull()
    expect(rangeOf('bytes=12-', 10)).toBe('unsatisfiable')
    expect(rangeOf('bytes=-0', 10)).toBe('unsatisfiable')
    expect(rangeOf('bytes=0-', 0)).toBeNull()
  })

  it('closes a version opened for a request whose connection closed meanwhile', async () => {
    const version = Readable.from(['bytes'])
    let opening = (): void => undefined
    const asked = new Promise<void>(resolve => {
      opening = resolve
    })
    let open = (): void => undefined
    const gate = new Promise<void>(resolve => {
      open = resolve
    })
    const address = shelf.address({ kind: 'stream', identity: 'slow', size: null, open: async () => {
      opening()
      await gate
      return version
    } }, 'video/mp4')
    const request = new AbortController()
    const answer = fetch(`${origin}${address}`, { signal: request.signal }).catch(() => null)
    await asked
    request.abort()
    await answer
    await new Promise(resolve => {
      setTimeout(resolve, 50)
    })
    open()

    await expect.poll(() => version.destroyed).toBe(true)
  })
})

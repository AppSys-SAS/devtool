import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BackendContext, type BackendSettings, type EnvironmentBackend, PossiblyStoredError, type RemoteFile } from '../../src/backends/backend.js'
import { s3 } from '../../src/backends/s3.js'
import { expectCompleteProgress, openDescriptors, progressContent, progressRecorder } from './progress-fixtures.js'

vi.mock('../../src/backends/backend.js', async original => ({ ...await original<typeof import('../../src/backends/backend.js')>(), BACKEND_IDLE_MS: 1_000 }))

const BUCKET = 'acme-dev'
const PAGE_SIZE = 2
const SLOW_CHUNKS = 8
const SLOW_GAP_MS = 400

interface StoredObject {
  body: Buffer
  contentType: string
  etag: string
  updatedAt: Date
}

const objects = new Map<string, StoredObject>()
const requests: string[] = []
const drained: string[] = []
let server: Server
let endpoint: string
let local: string

/**
 * Escapes a text for XML.
 * @param text - The text.
 * @returns The escaped text.
 */
function xml (text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * Reads the body of a request, decoding the aws-chunked encoding the SDK uses for streamed uploads.
 * @param request - The request.
 * @returns The content sent.
 */
async function bodyOf (request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(chunk as Buffer)
  }
  const raw = Buffer.concat(chunks)
  if (!String(request.headers['content-encoding'] ?? '').includes('aws-chunked') && request.headers['x-amz-decoded-content-length'] === undefined) {
    return raw
  }
  const parts: Buffer[] = []
  let offset = 0
  for (;;) {
    const lineEnd = raw.indexOf('\r\n', offset)
    const size = Number.parseInt(raw.subarray(offset, lineEnd).toString().split(';')[0], 16)
    if (size === 0) {
      return Buffer.concat(parts)
    }
    parts.push(raw.subarray(lineEnd + 2, lineEnd + 2 + size))
    offset = lineEnd + 2 + size + 2
  }
}

/**
 * Answers the S3 requests of the tests: ListObjectsV2, GetObject, HeadObject, PutObject and DeleteObject, in path style.
 * @param request - The request.
 * @param response - The response.
 */
async function answer (request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const [, bucket, ...keyParts] = url.pathname.split('/')
  const key = keyParts.map(decodeURIComponent).join('/')
  requests.push(`${request.method} ${key}`)
  if (key === 'never/read.gz') {
    request.pause()
    return
  }
  if (key === 'never/answered.gz' || url.searchParams.get('prefix') === 'never/') {
    request.on('end', () => drained.push(key))
    request.resume()
    return
  }
  if (key === 'slow/body.gz') {
    response.writeHead(200, { 'Content-Length': String(SLOW_CHUNKS), 'ETag': '"slow"' })
    for (let sent = 0; sent < SLOW_CHUNKS; sent++) {
      await delay(SLOW_GAP_MS)
      response.write('x')
    }
    response.end()
    return
  }
  if (bucket !== BUCKET) {
    response.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchBucket</Code></Error>')
    return
  }
  if (request.method === 'GET' && key === '' && url.searchParams.get('list-type') === '2') {
    const prefix = url.searchParams.get('prefix') ?? ''
    const keys = [...objects.keys()].filter(candidate => candidate.startsWith(prefix)).sort()
    const start = Number(url.searchParams.get('continuation-token') ?? '0')
    const page = keys.slice(start, start + PAGE_SIZE)
    const truncated = start + PAGE_SIZE < keys.length
    const contents = page.map(name => {
      const object = objects.get(name)!
      return `<Contents><Key>${xml(name)}</Key><LastModified>${object.updatedAt.toISOString()}</LastModified><ETag>"${object.etag}"</ETag><Size>${object.body.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`
    }).join('')
    const next = truncated ? `<NextContinuationToken>${start + PAGE_SIZE}</NextContinuationToken>` : ''
    response.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${BUCKET}</Name><Prefix>${xml(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${PAGE_SIZE}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${next}${contents}</ListBucketResult>`)
    return
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    const object = objects.get(key)
    if (!object) {
      response.writeHead(404, { 'Content-Type': 'application/xml' }).end(request.method === 'GET' ? '<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>' : undefined)
      return
    }
    response.writeHead(200, { 'Content-Type': object.contentType, 'Content-Length': object.body.length, 'ETag': `"${object.etag}"`, 'Last-Modified': object.updatedAt.toUTCString() })
    response.end(request.method === 'GET' ? object.body : undefined)
    return
  }
  if (request.method === 'PUT') {
    const body = await bodyOf(request)
    const etag = createHash('md5').update(body).digest('hex')
    objects.set(key, { body, contentType: String(request.headers['content-type'] ?? 'application/octet-stream'), etag, updatedAt: new Date() })
    response.writeHead(200, { ETag: `"${etag}"` }).end()
    return
  }
  if (request.method === 'DELETE') {
    objects.delete(key)
    response.writeHead(204).end()
    return
  }
  response.writeHead(400).end()
}

/**
 * Lists the files of a backend that can list them.
 * @param backend - The backend.
 * @returns Its files.
 */
async function filesOf (backend: EnvironmentBackend): Promise<RemoteFile[]> {
  const files = await backend.list()
  if (files === null) {
    throw new Error('the backend cannot list its files')
  }
  return files
}

/**
 * Reads a whole stream.
 * @param stream - The stream.
 * @returns Its content as text.
 */
async function textOf (stream: Readable | null): Promise<string | null> {
  if (stream === null) {
    return null
  }
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Writes a local file to upload.
 * @param name - The name of the file.
 * @param content - Its content.
 * @returns Its path.
 */
async function localFile (name: string, content: string): Promise<string> {
  const file = path.join(local, name)
  await fs.writeFile(file, content)
  return file
}

/**
 * Creates an S3 backend on the fake service of the tests.
 * @param section - Settings merged over the bucket, the endpoint and the credentials.
 * @returns The backend.
 */
function backendOf (section: Record<string, unknown> = {}): EnvironmentBackend {
  const shared: BackendSettings = { type: 's3', slug: 'archive', default: false, encryption: null, groups: { pull: null, push: null } }
  const { options, problems } = s3.readOptions({
    bucket: BUCKET,
    endpoint,
    region: 'eu-west-1',
    pathStyle: true,
    accessKeyId: '{{ op://dev/s3/key }}',
    secretAccessKey: '{{ op://dev/s3/secret }}',
    ...section
  }, shared, 'environment.backends.archive')
  expect(problems).toEqual([])
  const context: BackendContext = {
    resolve: async text => text.replace('{{ op://dev/s3/key }}', 'key-id').replace('{{ op://dev/s3/secret }}', 'secret-key'),
    askSecret: async () => '',
    cacheDir: local,
    configFolder: local,
    auth: null
  }
  return s3.create(options!, context)
}

beforeAll(async () => {
  server = createServer((request, response) => {
    answer(request, response).catch(() => response.writeHead(500).end())
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>(resolve => {
    server.close(() => resolve())
  })
})

beforeEach(async () => {
  objects.clear()
  requests.length = 0
  drained.length = 0
  local = await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-s3-'))
})

describe('s3 backend', () => {
  it('stores, lists under its prefix across pages, reads and deletes objects', async () => {
    const backend = backendOf({ prefix: 'environment' })
    objects.set('other/file.txt', { body: Buffer.from('not mine'), contentType: 'text/plain', etag: 'x', updatedAt: new Date() })
    objects.set('environment/folder/', { body: Buffer.alloc(0), contentType: 'application/x-directory', etag: 'd', updatedAt: new Date() })
    await backend.upload('api/config.yml', await localFile('config.yml', 'port: 3000\n'), 'application/yaml')
    await backend.upload('api/db.gz', await localFile('db.gz', 'archive'), 'application/gzip')
    await backend.upload('devtool/config.yml', await localFile('devtool.yml', 'adt: {}\n'), 'application/yaml')

    expect(objects.get('environment/api/config.yml')).toMatchObject({ contentType: 'application/yaml' })
    expect(objects.get('environment/api/config.yml')?.body.toString()).toBe('port: 3000\n')
    const files = await filesOf(backend)
    expect(files.map(file => file.path)).toEqual(['api/config.yml', 'api/db.gz', 'devtool/config.yml'])
    expect(files[0]).toMatchObject({ size: 11, version: createHash('md5').update('port: 3000\n').digest('hex') })
    expect(files[0].updatedAt).toBeInstanceOf(Date)
    expect(await textOf(await backend.download('api/db.gz'))).toBe('archive')

    await backend.remove('api/db.gz')
    expect(await backend.download('api/db.gz')).toBeNull()
    expect((await filesOf(backend)).map(file => file.path)).toEqual(['api/config.yml', 'devtool/config.yml'])
    await backend.close()
  })

  it('changes the version of a replaced object', async () => {
    const backend = backendOf()
    await backend.upload('api/config.yml', await localFile('a.yml', 'port: 3000\n'), 'application/yaml')
    const before = (await filesOf(backend))[0].version
    await backend.upload('api/config.yml', await localFile('b.yml', 'port: 4000\n'), 'application/yaml')
    expect((await filesOf(backend))[0].version).not.toBe(before)
    expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 4000\n')
    await backend.close()
  })

  it('reports the bytes it sends and receives, against the size of the object', async () => {
    const backend = backendOf()
    const content = progressContent()
    const file = path.join(local, 'db.gz')
    await fs.writeFile(file, content)

    const sent = progressRecorder()
    await backend.upload('api/db.gz', file, 'application/gzip', { onProgress: sent.onProgress })
    expect(objects.get('api/db.gz')?.body.equals(content)).toBe(true)
    expectCompleteProgress(sent.reports, content.length)

    const received = progressRecorder()
    const stream = await backend.download('api/db.gz', { onProgress: received.onProgress })
    const chunks: Buffer[] = []
    for await (const chunk of stream ?? []) {
      chunks.push(chunk as Buffer)
    }
    expect(Buffer.concat(chunks).equals(content)).toBe(true)
    expectCompleteProgress(received.reports, content.length)
    await backend.close()
  })

  it('closes the local file when the service refuses an upload before reading it', async () => {
    const backend = backendOf({ bucket: 'unknown-bucket' })
    const file = path.join(local, 'db.gz')
    await fs.writeFile(file, progressContent())
    const before = openDescriptors()
    for (let attempt = 0; attempt < 10; attempt++) {
      await expect(backend.upload('api/db.gz', file, 'application/gzip')).rejects.toThrow()
    }
    await delay(100)
    expect(openDescriptors() - before).toBeLessThan(3)
    await backend.close()
  })

  it('abandons a listing its signal cancels before the service answers', async () => {
    const backend = backendOf({ prefix: 'never' })
    const cancel = new AbortController()
    setTimeout(() => cancel.abort(new Error('cancelled')), 100)
    await expect(backend.list(cancel.signal)).rejects.toThrow()
    expect(cancel.signal.aborted).toBe(true)
    await backend.close()
  }, 10_000)

  it('abandons a download its signal cancels before the object answers', async () => {
    const backend = backendOf()
    const cancel = new AbortController()
    setTimeout(() => cancel.abort(new Error('cancelled')), 100)
    await expect(backend.download('never/answered.gz', { signal: cancel.signal })).rejects.toThrow()
    expect(cancel.signal.aborted).toBe(true)
    await backend.close()
  }, 10_000)

  it('abandons an upload its signal cancels once the service read the whole file, telling that it may have stored it', async () => {
    const backend = backendOf()
    objects.set('never/answered.gz', { body: Buffer.from('stored'), contentType: 'application/gzip', etag: 'stored', updatedAt: new Date() })
    const cancel = new AbortController()
    const upload = backend.upload('never/answered.gz', await localFile('db.gz', 'replacement'), 'application/gzip', { signal: cancel.signal })
    await vi.waitFor(() => expect(drained).toContain('never/answered.gz'))
    cancel.abort(new Error('cancelled'))
    await expect(upload).rejects.toThrow(PossiblyStoredError)
    expect(objects.get('never/answered.gz')?.body.toString()).toBe('stored')
    await backend.close()
  }, 10_000)

  it('abandons an upload its signal cancels while its file is sent, telling nothing was stored', async () => {
    const backend = backendOf()
    const file = path.join(local, 'big.gz')
    await fs.writeFile(file, Buffer.alloc(32 * 1024 * 1024, 7))
    const cancel = new AbortController()
    setTimeout(() => cancel.abort(new Error('cancelled')), 300)
    const error: unknown = await backend.upload('never/read.gz', file, 'application/gzip', { signal: cancel.signal }).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(PossiblyStoredError)
    await backend.close()
  }, 10_000)

  it('reads a body that keeps coming for longer than the silence it tolerates', async () => {
    const backend = backendOf()
    const started = Date.now()
    expect(await textOf(await backend.download('slow/body.gz'))).toBe('x'.repeat(SLOW_CHUNKS))
    expect(Date.now() - started).toBeGreaterThan(2_000)
    await backend.close()
  }, 15_000)

  it('fails an upload whose service reads the whole file then never answers, the stored object left as it was', async () => {
    const backend = backendOf()
    objects.set('never/answered.gz', { body: Buffer.from('stored'), contentType: 'application/gzip', etag: 'stored', updatedAt: new Date() })
    const started = Date.now()
    await expect(backend.upload('never/answered.gz', await localFile('db.gz', 'replacement'), 'application/gzip')).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(objects.get('never/answered.gz')?.body.toString()).toBe('stored')
    await backend.close()
  }, 10_000)

  it('fails an upload whose file cannot be read whole rather than waiting for it', async () => {
    const backend = backendOf()
    const folder = path.join(local, 'not-a-file')
    await fs.mkdir(folder)
    await expect(backend.upload('api/db.gz', folder, 'application/gzip')).rejects.toThrow('EISDIR')
    expect(objects.has('api/db.gz')).toBe(false)
    await backend.close()
  }, 10_000)

  it.each([
    { spelling: '.', stored: '' },
    { spelling: './', stored: '' },
    { spelling: '/', stored: '' },
    { spelling: 'environment/../', stored: '' },
    { spelling: './environment', stored: 'environment/' },
    { spelling: 'environment//', stored: 'environment/' },
    { spelling: '/environment/./deep/', stored: 'environment/deep/' }
  ])('stores, lists, reads and deletes its objects under the prefix written $spelling', async ({ spelling, stored }) => {
    const backend = backendOf({ prefix: spelling })
    await backend.upload('api/config.yml', await localFile('config.yml', 'port: 3000\n'), 'application/yaml')
    expect([...objects.keys()]).toEqual([`${stored}api/config.yml`])
    expect((await filesOf(backend)).map(file => file.path)).toEqual(['api/config.yml'])
    expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 3000\n')
    await backend.remove('api/config.yml')
    expect(objects.size).toBe(0)
    await backend.close()
  })

  it('refuses a prefix leaving the bucket', () => {
    for (const spelling of ['..', '../outside', 'environment/../../outside', '/../outside', '/environment/../../outside']) {
      expect(s3.readOptions({ bucket: BUCKET, prefix: spelling }, { type: 's3', slug: 'archive', default: false, encryption: null, groups: { pull: null, push: null } }, 'environment.backends.archive').problems).toEqual([{ setting: 'environment.backends.archive.prefix', message: 'must be a folder inside the bucket' }])
    }
  })

  it('stores at the root of the bucket without prefix', async () => {
    const backend = backendOf()
    await backend.upload('notes.txt', await localFile('notes.txt', 'hello'), 'text/plain')
    expect([...objects.keys()]).toEqual(['notes.txt'])
    expect(await backend.download('missing.txt')).toBeNull()
    await backend.close()
  })
})

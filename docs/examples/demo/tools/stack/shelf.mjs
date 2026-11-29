#!/usr/bin/env node
// Backend of the devtool environment storing the files in the folder $ROOT, for a scripts backend.
//
// Usage: shelf.mjs list
//        shelf.mjs download <path> <file>
//        shelf.mjs upload <path> <file>
//        shelf.mjs remove <path>
// With SIZES=false, `list` gives no size, as a storage that cannot tell it; with RATE, `download`
// moves at most that many bytes per second, as a slow storage.
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout } from 'node:timers/promises'

const root = process.env.ROOT
if (!root) {
  process.stderr.write('set ROOT to the folder holding the files\n')
  process.exit(1)
}

/**
 * Gives the stored file of a path of the environment, refusing a path leaving the root.
 * @param {string} item - Path of the file in the environment.
 * @returns {string} The stored file.
 */
function storedFile (item) {
  const file = path.resolve(root, item)
  if (!file.startsWith(path.resolve(root) + path.sep)) {
    process.stderr.write(`invalid path: ${item}\n`)
    process.exit(1)
  }
  return file
}

/**
 * Lists the files under a folder, recursively.
 * @param {string} folder - The folder.
 * @returns {Promise<string[]>} Their paths.
 */
async function filesUnder (folder) {
  const entries = await fs.readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])
  return entries.filter(entry => entry.isFile() && !entry.name.endsWith('.part')).map(entry => path.join(entry.parentPath, entry.name))
}

/**
 * Prints every stored file as the JSON the devtool reads.
 * @returns {Promise<void>} Resolves once printed.
 */
async function list () {
  const files = []
  for (const file of await filesUnder(root)) {
    const stats = await fs.stat(file)
    files.push({
      path: path.relative(root, file).split(path.sep).join('/'),
      size: process.env.SIZES === 'false' ? null : stats.size,
      updatedAt: stats.mtime.toISOString(),
      version: `${stats.mtimeMs}-${stats.size}`
    })
  }
  process.stdout.write(`${JSON.stringify({ files })}\n`)
}

/**
 * Copies a stored file to a local file, exiting with 2 when it is not stored. With RATE, the copy
 * moves at most that many bytes per second, as a slow storage.
 * @param {string} item - Path of the file in the environment.
 * @param {string} target - Local file to write.
 * @returns {Promise<void>} Resolves once copied.
 */
async function download (item, target) {
  const file = storedFile(item)
  if (!(await fs.stat(file).catch(() => null))?.isFile()) {
    process.exit(2)
  }
  const rate = Number(process.env.RATE ?? 0)
  if (rate <= 0) {
    await fs.copyFile(file, target)
    return
  }
  const input = createReadStream(file, { highWaterMark: 256 * 1024 })
  await pipeline(input, async function* (chunks) {
    for await (const chunk of chunks) {
      await setTimeout(chunk.length / rate * 1000)
      yield chunk
    }
  }, createWriteStream(target))
}

/**
 * Stores a local file, reporting the bytes sent, then putting it in place at once.
 * @param {string} item - Path of the file in the environment.
 * @param {string} source - Local file to read.
 * @returns {Promise<void>} Resolves once stored.
 */
async function upload (item, source) {
  const file = storedFile(item)
  await fs.mkdir(path.dirname(file), { recursive: true })
  let sent = 0
  const input = createReadStream(source)
  input.on('data', chunk => {
    sent += chunk.length
    process.stderr.write(`progress: ${sent}\n`)
  })
  await pipeline(input, createWriteStream(`${file}.part`))
  await fs.rename(`${file}.part`, file)
}

/**
 * Deletes a stored file, a missing one counting as deleted.
 * @param {string} item - Path of the file in the environment.
 * @returns {Promise<void>} Resolves once deleted.
 */
async function remove (item) {
  await fs.rm(storedFile(item), { force: true })
}

const [operation, ...args] = process.argv.slice(2)
const operations = { list, download, upload, remove }
if (!Object.hasOwn(operations, operation)) {
  process.stderr.write(`unknown operation: ${operation}\n`)
  process.exit(1)
}
await operations[operation](...args)

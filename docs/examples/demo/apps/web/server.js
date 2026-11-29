import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'

const port = Number(process.env.PORT ?? 17802)
const folder = path.join(import.meta.dirname, 'public')
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' }

/**
 * Gives the file of the public folder a request asks for, its index for a folder.
 * @param {string} url - The address of the request.
 * @returns {string | null} The file, null when the address is invalid or leaves the folder.
 */
function fileOf (url) {
  let name
  try {
    name = new URL(url, 'http://localhost').pathname.replace(/\/$/, '/index.html')
  } catch {
    return null
  }
  const file = path.join(folder, path.normalize(name))
  return file.startsWith(`${folder}${path.sep}`) ? file : null
}

/**
 * Serves the files of the public folder, its index for the root.
 * @param {import('node:http').IncomingMessage} request - The request.
 * @param {import('node:http').ServerResponse} response - The response.
 */
async function serve (request, response) {
  const file = fileOf(request.url ?? '/')
  if (file === null) {
    response.writeHead(400).end('bad request')
    return
  }
  try {
    const body = await readFile(file)
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' })
    response.end(body)
  } catch {
    response.writeHead(404).end('not found')
  }
}

createServer((request, response) => void serve(request, response)).listen(port, '127.0.0.1', () => {
  process.stdout.write(`Front listening on http://127.0.0.1:${port}\n`)
})

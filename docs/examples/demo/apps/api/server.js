import { createServer } from 'node:http'

const port = Number(process.env.PORT ?? 17801)
const greeting = process.env.GREETING ?? 'Hello'

/**
 * Answers every request with a greeting, as JSON.
 * @param {import('node:http').IncomingMessage} request - The request.
 * @param {import('node:http').ServerResponse} response - The response.
 */
function answer (request, response) {
  process.stdout.write(`${request.method} ${request.url} (host ${request.headers.host}, ${request.headers['x-forwarded-proto'] ?? 'http'})\n`)
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ greeting, path: request.url, instance: port }))
}

createServer(answer).listen(port, '127.0.0.1', () => {
  process.stdout.write(`API listening on http://127.0.0.1:${port}\n`)
})

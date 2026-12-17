import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import type { Duplex } from 'node:stream'
import mime from 'mime-types'
import { WebSocketServer, type WebSocket } from 'ws'
import { logger } from '@appsys-sas/devtool-shared'
import { GIT_MEDIA_PATH } from './git-media.js'
import { serveAppIcon, serveIcons } from './icons.js'
import { IDENTITY_PATH, interfaceOrigins } from './instance-registry.js'
import type { ServerContextLike } from './types.js'
import { LISTEN_ADDRESS } from './utils.js'

const MCP_PATH = '/mcp'
const INCOMPLETE_STATE_CODE = 1011
/** How many refused origins are logged, so that a page retrying from many origins cannot fill the logs. */
const MAX_REFUSED_ORIGINS_LOGGED = 100

interface WsConnection extends WebSocket {
  isAlive?: boolean
}

/**
 * Finds the file of the interface a request path names, or the index page of the folder it names.
 * @param uiPath The folder of the interface.
 * @param urlPath The path of the request, without its query.
 * @returns The path of the file, null when the path names no file inside the folder.
 */
async function findUiFile (uiPath: string, urlPath: string): Promise<string | null> {
  const root = path.resolve(uiPath)
  const resolved = path.resolve(root, `.${path.normalize(urlPath)}`)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    return null
  }
  for (const candidate of [resolved, path.join(resolved, 'index.html')]) {
    const stat = await fs.stat(candidate).catch(() => null)
    if (stat?.isFile()) {
      return candidate
    }
  }
  return null
}

/**
 * Tells whether a request is a browser loading a page, as opposed to a script, style or data request.
 * @param req The request.
 * @returns True when the request accepts an HTML document.
 */
function isPageNavigation (req: http.IncomingMessage): boolean {
  return req.headers.accept?.includes('text/html') ?? false
}

export class DevtoolHttp {
  private readonly context: ServerContextLike

  public server: http.Server

  private wss: WebSocketServer

  /** The origins whose connections were refused and logged, each logged once. */
  private readonly _refusedOrigins = new Set<string | null>()

  private constructor (context: ServerContextLike) {
    this.context = context
    this.server = http.createServer((req, res) => {
      void this.onRequest(req, res)
    })
    this.wss = new WebSocketServer({
      noServer: true,
      path: '/ws/'
    })
    this.server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
      this.onUpgrade(req, socket, head)
    })
  }

  /**
   * Opens a WebSocket connection for a page of the interface only, as the configuration read and the one the load
   * balancer still serves place it, refusing any other origin, a request without one included, so that no other site
   * open in a browser drives the devtool.
   * @param req The request asking for the connection.
   * @param socket The socket of the request.
   * @param head The first bytes of the connection.
   */
  private onUpgrade (req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const origin = req.headers.origin ?? null
    const port = this.port() ?? this.context.config.adt.ports.server
    if (origin === null || !(interfaceOrigins(this.context.config, port).has(origin) || interfaceOrigins(this.context.servedConfig(), port).has(origin))) {
      if (this._refusedOrigins.size < MAX_REFUSED_ORIGINS_LOGGED && !this._refusedOrigins.has(origin)) {
        this._refusedOrigins.add(origin)
        logger.warn('HTTP', 'WS connection', `Refused from ${origin ?? 'a client sending no origin'}: not a page of the devtool`)
      }
      socket.on('error', () => socket.destroy())
      socket.once('finish', () => socket.destroy())
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    this.wss.handleUpgrade(req, socket, head, ws => {
      this.wss.emit('connection', ws, req)
    })
  }

  /**
   * Creates the HTTP server of the interfaces and listens to their WebSocket connections.
   * @param context The server the messages of the interfaces go to.
   * @returns The HTTP server, not listening yet.
   */
  static create (context: ServerContextLike): DevtoolHttp {
    const instance = new DevtoolHttp(context)
    instance.create()
    return instance
  }

  /**
   * Listens to the WebSocket connections of the interfaces and keeps them alive, closing a connection whose
   * initial state could not be sent.
   */
  private create (): void {
    this.wss.on('connection', ws => {
      const wsConnection = ws as WsConnection
      wsConnection.isAlive = true

      wsConnection.on('pong', () => {
        wsConnection.isAlive = true
      })

      wsConnection.on('message', message => {
        void this.onMessage(wsConnection, message as Buffer)
      })

      wsConnection.on('close', () => {
        this.context.onConnectionClose(wsConnection)
      })

      this.context.onNewConnection(wsConnection).catch((error: unknown) => {
        logger.error('HTTP', 'WS connection', error instanceof Error ? error.message : 'Unknown WS connection error')
        wsConnection.close(INCOMPLETE_STATE_CODE, 'The devtool could not send its state, see its logs.')
      })
    })

    this.setupPingPong()
  }

  /**
   * Hands a message of an interface to the server, logging the ones it cannot read.
   * @param ws The connection of the interface.
   * @param message The raw message, JSON `{ type, data }`.
   */
  private async onMessage (ws: WsConnection, message: Buffer): Promise<void> {
    try {
      const parsed = JSON.parse(message.toString()) as { type: string, data: unknown }
      await this.context.onConnectionMessage(parsed.type, parsed.data, ws)
    } catch (error) {
      logger.warn('HTTP', 'WS message', error instanceof Error ? error.message : 'Unknown WS parsing error')
    }
  }

  async listen (): Promise<void> {
    const port = this.context.config.adt.ports.server
    await new Promise<void>(resolve => {
      this.server.listen(port, LISTEN_ADDRESS, () => resolve())
    })
    logger.info('Server', 'HTTP', `Started on port ${port}`)
  }

  /**
   * Gives the port the server listens on.
   * @returns The port, null while not listening.
   */
  port (): number | null {
    const address = this.server.address()
    return typeof address === 'object' && address ? address.port : null
  }

  /**
   * Sends a payload to one interface, or to every open interface.
   * @param type The type of the payload.
   * @param data The payload.
   * @param wsInstance The connection of the interface, every connection when null.
   * @returns A promise resolved once the payload is handed to the connections.
   */
  sendToWsConnections (type: string, data: unknown, wsInstance: WebSocket | null = null): Promise<void> {
    const payload = JSON.stringify({ type, data })
    for (const ws of this.wss.clients) {
      if (ws.readyState !== ws.OPEN) {
        continue
      }
      if (wsInstance && ws !== wsInstance) {
        continue
      }
      ws.send(payload)
    }
    return Promise.resolve()
  }

  /**
   * Counts the interfaces connected.
   * @returns The number of open connections.
   */
  clientCount (): number {
    return this.openConnections().length
  }

  /**
   * Lists the connections of the interfaces that are open.
   * @returns The open connections.
   */
  openConnections (): WebSocket[] {
    return [...this.wss.clients].filter(ws => ws.readyState === ws.OPEN)
  }

  /**
   * Answers an HTTP request: the MCP server, the identity of the devtool when it is listed, icons from the installed icon sets,
   * the icon of the devtool, else the files of the interface. A page navigation to a path that is not a file gets the index page,
   * any other request for a missing file a 404, both answers varying with the accepted types.
   * @param req The request.
   * @param res Its response.
   */
  private async onRequest (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const urlPath = (req.url ?? '/').split('?')[0]
      if (urlPath === MCP_PATH) {
        await this.context.onMcpRequest(req, res)
        return
      }

      if (urlPath.startsWith(GIT_MEDIA_PATH)) {
        await this.context.onGitMediaRequest(req, res)
        return
      }

      if (urlPath === IDENTITY_PATH) {
        const identity = this.context.identity()
        res.writeHead(identity ? 200 : 404, { 'content-type': identity ? 'application/json' : 'text/plain', 'cache-control': 'no-store' })
        res.end(identity ? JSON.stringify(identity) : 'Not found')
        return
      }

      if ((await serveIcons(req.url ?? '/', res)) || (await serveAppIcon(req.url ?? '/', res, this.context.config.adt.icon))) {
        return
      }

      const uiPath = this.context.config.adt.uiPath
      if (!uiPath) {
        res.writeHead(404)
        res.end('No UI path configured')
        return
      }

      const requested = await findUiFile(uiPath, urlPath ?? '/')
      const vary = requested === null ? { vary: 'Accept' } : {}
      const filePath = requested ?? (isPageNavigation(req) ? path.resolve(uiPath, 'index.html') : null)
      if (!filePath) {
        res.writeHead(404, { 'content-type': 'text/plain', ...vary })
        res.end('Not found')
        return
      }

      const content = await fs.readFile(filePath)
      const contentType = mime.lookup(path.extname(filePath)) || 'text/plain'

      res.writeHead(200, { 'content-type': contentType, ...vary })
      res.end(content)
    } catch (error) {
      logger.error('HTTP', 'Request', error instanceof Error ? error.message : 'Unknown HTTP error')
      res.writeHead(500)
      res.end('Internal server error')
    }
  }

  private setupPingPong (): void {
    const interval = setInterval(() => {
      for (const ws of this.wss.clients as Set<WsConnection>) {
        if (ws.isAlive === false) {
          ws.terminate()
          continue
        }
        ws.isAlive = false
        ws.ping()
      }
    }, 15000)

    this.wss.on('close', () => {
      clearInterval(interval)
    })
  }
}

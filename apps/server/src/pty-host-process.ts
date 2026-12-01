import { spawn } from '@lydell/node-pty'
import { PtyHost } from './pty-host.js'
import type { PtyHostRequest } from './pty-host-protocol.js'

const host = new PtyHost(spawn, (message, sent) => {
  if (!process.connected) {
    sent()
    return
  }
  process.send?.(message, undefined, undefined, () => sent())
})

let stopping = false

/**
 * Stops every terminal, then the process.
 */
function stop (): void {
  if (stopping) {
    return
  }
  stopping = true
  void host.shutdown().finally(() => process.exit(0))
}

process.on('message', request => host.handle(request as PtyHostRequest))
process.on('disconnect', stop)
process.on('SIGTERM', stop)
process.on('SIGINT', () => undefined)
process.on('SIGHUP', () => undefined)

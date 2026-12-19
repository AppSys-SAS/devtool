import { parentPort } from 'node:worker_threads'
import { logger } from '@appsys-sas/devtool-shared'
import { DevtoolLB } from './lb.js'
import type { LbThreadEvent, LbThreadRequest } from './lb-thread-protocol.js'
import type { ServiceHeaders, ServiceHeadersReader } from './service-headers.js'

if (!parentPort) {
  throw new Error('The load balancer thread runs in a worker thread only')
}

const port = parentPort

/** The load balancer, created by the first configuration it could take. */
let lb: DevtoolLB | null = null

/** The requests of the server run so far, each one starting once those before it are done. */
let queue: Promise<unknown> = Promise.resolve()

let nextRead = 1

/** The reads of headers asked of the server, by id. */
const reads = new Map<number, { resolve: (headers: ServiceHeaders) => void, reject: (error: Error) => void }>()

/**
 * Sends an event to the server.
 * @param event The event.
 */
function tell (event: LbThreadEvent): void {
  port.postMessage(event)
}

/**
 * Gives a reader asking the server for the headers and cookies a service adds, as the configuration of a generation
 * declares them.
 * @param service The key of the service.
 * @param generation The generation of the configuration.
 * @returns The reader.
 */
function readerOf (service: string, generation: number): ServiceHeadersReader {
  return {
    read: async () => new Promise<ServiceHeaders>((resolve, reject) => {
      const id = nextRead++
      reads.set(id, { resolve, reject })
      tell({ type: 'readHeaders', id, service, generation })
    }),
    forget: () => undefined
  }
}

/**
 * Runs a request of the server on the load balancer.
 * @param request The request.
 * @returns What the load balancer gives back: whether its servers must be created again after a reload, else null.
 */
async function run (request: Exclude<LbThreadRequest, { type: 'headers' }>): Promise<boolean | null> {
  switch (request.type) {
    case 'reload': {
      logger.setLevel(request.logLevel)
      const serviceHeaders = Object.fromEntries(request.headerServices.map(([service, literal]) => [service, { ...readerOf(service, request.generation), literal }]))
      if (!lb) {
        lb = await DevtoolLB.create({ config: request.config, serviceHeaders })
        return false
      }
      return lb.reload(request.config, serviceHeaders)
    }
    case 'recreate':
      await lb?.recreate()
      return null
    case 'refresh':
      lb?.refresh()
      return null
    case 'listen':
      await lb?.listen()
      return null
  }
}

port.on('message', (request: LbThreadRequest) => {
  if (request.type === 'headers') {
    const read = reads.get(request.id)
    reads.delete(request.id)
    if (request.headers) {
      read?.resolve(request.headers)
    } else {
      read?.reject(new Error(request.error ?? 'The headers could not be read'))
    }
    return
  }
  queue = queue.then(async () => run(request)).then(
    result => tell({ type: 'done', id: request.id, result, error: null }),
    (error: unknown) => tell({ type: 'done', id: request.id, result: null, error: error instanceof Error ? error : new Error(String(error)) })
  )
})

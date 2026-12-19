import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { logger, type RuntimeConfig } from '@appsys-sas/devtool-shared'
import type { LbThreadEvent, LbThreadRequest } from './lb-thread-protocol.js'
import type { ServiceHeadersReader } from './service-headers.js'
import type { LoadBalancerContext } from './types.js'

/** A request to the thread, without the id it is sent with. */
type ThreadRequest = Omit<Extract<LbThreadRequest, { type: 'reload' }>, 'id'> | { type: 'recreate' | 'listen' | 'refresh' }

/**
 * Locates the program of the load balancer thread next to this module: built, else its source run as this process is.
 * @returns The program and the options of Node running it.
 */
function threadProgram (): { file: string, execArgv: string[] } {
  const built = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lb-thread-worker.js')
  if (existsSync(built)) {
    return { file: built, execArgv: [] }
  }
  return { file: built.replace(/\.js$/, '.ts'), execArgv: process.execArgv }
}

/**
 * Runs the load balancer in a thread of its own, so that the work of the server never holds its requests back: the
 * server gives it each configuration and reads for it the headers and cookies the services add. A thread that stops
 * once listening is started again with the configuration it applied last, and listens again.
 */
export class LoadBalancerThread {
  private _worker: Worker | null = null

  private _nextId = 1

  /** The requests sent to the thread, by id, settled by its answer. */
  private readonly _pending = new Map<number, { resolve: (result: boolean | null) => void, reject: (error: Error) => void }>()

  private _generation = 0

  /** The readers of the headers the services add, by generation of the configurations the thread may still serve. */
  private readonly _headers = new Map<number, Record<string, ServiceHeadersReader>>()

  /** The configuration the thread applied last, started again with it when it stops. */
  private _applied: LoadBalancerContext | null = null

  /** Whether the thread was asked to listen. */
  private _listens = false

  /** Whether the running thread listens, so that it is started again when it stops. */
  private _listening = false

  private _closed = false

  /**
   * @param _execArgv The options of Node running the thread, those of its program by default.
   */
  private constructor (private readonly _execArgv: string[] | null) {}

  /**
   * Starts the thread with a configuration, without listening yet.
   * @param context The configuration and the readers of the headers the services add.
   * @param execArgv The options of Node running the thread, those of its program by default.
   * @returns The thread, once it took the configuration.
   */
  static async create (context: LoadBalancerContext, execArgv: string[] | null = null): Promise<LoadBalancerThread> {
    const thread = new LoadBalancerThread(execArgv)
    await thread.reload(context.config, context.serviceHeaders)
    return thread
  }

  /**
   * Gives the thread a new configuration, as {@link DevtoolLB.reload} takes it. The readers of a configuration it
   * refused are kept until it takes a later one, as a refusal may come once its routes are applied.
   * @param config The configuration.
   * @param serviceHeaders Reads the headers and cookies the services add, by service key.
   * @returns True when the listening server must be recreated.
   */
  async reload (config: RuntimeConfig, serviceHeaders: Record<string, ServiceHeadersReader>): Promise<boolean> {
    const generation = ++this._generation
    this._headers.set(generation, serviceHeaders)
    const headerServices = Object.entries(serviceHeaders).map(([key, reader]) => [key, reader.literal] as [string, typeof reader.literal])
    const result = await this.ask({ type: 'reload', config, generation, headerServices, logLevel: logger.getLevel() })
    for (const older of this._headers.keys()) {
      if (older < generation) {
        this._headers.delete(older)
      }
    }
    this._applied = { config, serviceHeaders }
    return result === true
  }

  /**
   * Creates the servers again for the configuration applied last, as {@link DevtoolLB.recreate} does.
   */
  async recreate (): Promise<void> {
    await this.ask({ type: 'recreate' })
  }

  /** Invalidate snapshots before resolving the current session's service values. */
  async refresh (): Promise<void> {
    await this.ask({ type: 'refresh' })
  }

  /**
   * Starts listening, as {@link DevtoolLB.listen} does.
   */
  async listen (): Promise<void> {
    this._listens = true
    await this.ask({ type: 'listen' })
    this._listening = true
  }

  /**
   * Stops the thread for good, its servers with it, the requests it did not answer failing.
   */
  async close (): Promise<void> {
    this._closed = true
    await this._worker?.terminate()
  }

  /**
   * Sends a request to the thread, starting it when it does not run.
   * @param request The request.
   * @returns What the thread answers.
   */
  private async ask (request: ThreadRequest): Promise<boolean | null> {
    const worker = this.worker()
    const id = this._nextId++
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject })
      try {
        worker.postMessage({ ...request, id })
      } catch (error) {
        this._pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  /**
   * Gives the running thread, started when none runs.
   * @returns The thread.
   */
  private worker (): Worker {
    if (this._closed) {
      throw new Error('The load balancer thread is closed')
    }
    if (this._worker) {
      return this._worker
    }
    const program = threadProgram()
    const worker = new Worker(program.file, { execArgv: this._execArgv ?? program.execArgv })
    worker.on('message', (event: LbThreadEvent) => this.dispatch(worker, event))
    worker.on('error', (error: unknown) => logger.error('LoadBalancer', 'Thread', error instanceof Error ? error.message : String(error)))
    worker.on('exit', code => this.stopped(worker, code))
    this._worker = worker
    this._listening = false
    return worker
  }

  /**
   * Handles an event of the thread: the answer to a request, or a read of the headers a service adds.
   * @param worker The thread.
   * @param event The event.
   */
  private dispatch (worker: Worker, event: LbThreadEvent): void {
    if (event.type === 'done') {
      const pending = this._pending.get(event.id)
      this._pending.delete(event.id)
      if (event.error) {
        pending?.reject(event.error)
      } else {
        pending?.resolve(event.result)
      }
      return
    }
    const reader = this._headers.get(event.generation)?.[event.service]
    const answer = (message: Omit<Extract<LbThreadRequest, { type: 'headers' }>, 'type' | 'id'>): void => {
      if (this._worker === worker) {
        worker.postMessage({ type: 'headers', id: event.id, ...message })
      }
    }
    if (!reader) {
      answer({ headers: null, error: `${event.service} adds no headers in the configuration served` })
      return
    }
    reader.read().then(
      headers => answer({ headers, error: null }),
      (error: unknown) => answer({ headers: null, error: error instanceof Error ? error.message : String(error) })
    )
  }

  /**
   * Fails the requests of a thread that stopped, then, unless it was closed or never listened, starts another one with
   * the configuration applied last and has it listen.
   * @param worker The thread.
   * @param code Its exit code.
   */
  private stopped (worker: Worker, code: number): void {
    if (this._worker !== worker) {
      return
    }
    this._worker = null
    const pending = [...this._pending.values()]
    this._pending.clear()
    for (const request of pending) {
      request.reject(new Error(`The load balancer thread stopped (code ${code})`))
    }
    if (this._closed || !this._listening || !this._listens || !this._applied) {
      return
    }
    logger.error('LoadBalancer', 'Thread', `Stopped (code ${code}), started again`)
    const applied = this._applied
    this.reload(applied.config, applied.serviceHeaders)
      .then(async () => this.listen())
      .catch((error: unknown) => {
        logger.error('LoadBalancer', 'Thread', `Not started again: ${error instanceof Error ? error.message : String(error)}`)
      })
  }
}

import type { LogLevel, RuntimeConfig } from '@appsys-sas/devtool-shared'
import type { ServiceHeaders } from './service-headers.js'

/** What the server asks the thread of the load balancer. */
export type LbThreadRequest
  = | {
    type: 'reload'
    id: number
    config: RuntimeConfig
    /** Names the readers of the headers and cookies the services add, given with this configuration. */
    generation: number
    /** The services adding headers or cookies, by service key, their values read by the server. */
    headerServices: [string, ServiceHeaders | undefined][]
    logLevel: LogLevel
  }
  | { type: 'recreate', id: number }
  | { type: 'listen', id: number }
  | { type: 'refresh', id: number }
  | { type: 'headers', id: number, headers: ServiceHeaders | null, error: string | null }

/** What the thread of the load balancer tells the server. */
export type LbThreadEvent
  = | { type: 'done', id: number, result: boolean | null, error: Error | null }
    | { type: 'readHeaders', id: number, service: string, generation: number }

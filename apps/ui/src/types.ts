import type { ClientConfigPayload, ProjectDefinition, StreamUpdatePayload } from '@appsys-sas/devtool-shared'

export type CommandStreamStatus = 'STOPPED' | 'RUNNING' | 'ERROR'

export interface CommandStream extends StreamUpdatePayload {
  status: CommandStreamStatus
  unread: boolean
}

export interface CommandStreamLine {
  type: 'stdout' | 'stderr' | 'stdin' | 'info'
  date: string
  content: string
  /** The columns of the terminal the output was written for. */
  cols: number
  /** The rows of the terminal the output was written for. */
  rows: number
}

export interface ConfigState {
  warnings: string[]
  loadBalancers: string[]
  projects: Record<string, ProjectDefinition> | null
}

export type WsConfigPayload = ClientConfigPayload

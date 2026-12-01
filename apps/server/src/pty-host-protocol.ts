import type { PortConflict } from '@appsys-sas/devtool-shared'

/** A command to start in a terminal of the pty host. */
export interface PtySpawnRequest {
  type: 'spawn'
  id: number
  /** The shells tried in order, each with its arguments, until one starts. */
  attempts: { file: string, args: string[] }[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  /** The values to hide in the output, by the expression of their block. */
  secrets: [string, string][]
  /** The questions the command answers, as the source and flags of their pattern, in the order they are tried. */
  answers: { source: string, flags: string }[]
  /** The ports checked when an error of port in use names none. */
  ports: number[]
  /** The process of the server, never reported as holding a port. */
  serverPid: number
  /** The characters of output held at most while the server reads it slower than it comes, the oldest dropped first. */
  history: number
}

/** What the server asks the pty host. */
export type PtyHostRequest
  = | PtySpawnRequest
    | { type: 'write', id: number, data: string }
    | { type: 'resize', id: number, cols: number, rows: number }
    | { type: 'remember', id: number, entries: [string, string][] }
    | { type: 'kill', id: number, signal: string }

/** What the pty host tells the server about a terminal. */
export type PtyHostEvent
  = | { type: 'spawned', id: number, pid: number }
    | { type: 'failed', id: number, errors: string[] }
    | { type: 'output', id: number, data: string, cols: number, rows: number }
    | { type: 'answer', id: number, index: number }
    | { type: 'portConflict', id: number, conflict: PortConflict }
    | { type: 'exit', id: number, exitCode: number }

/** A message of the pty host: its events, in the order they happened. */
export interface PtyHostMessage {
  events: PtyHostEvent[]
}

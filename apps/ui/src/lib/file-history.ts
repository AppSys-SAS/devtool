import type { InjectionKey } from 'vue'
import type { GitHistoryStart } from '@appsys-sas/devtool-shared'

/** A history of a file asked for: the file, where its history is read from and the checkout it is compared with. */
export interface FileHistoryRequest {
  /** The identifier of the repository. */
  repository: string
  /** The path of the file, from the root of the repository. */
  path: string
  /** Where the history is read from. */
  start: GitHistoryStart
  /** The folder of the checkout whose file on disk the versions are compared with and brought back to, null for the main working tree. */
  checkout: string | null
}

/** Opens the history of a file, given by the Git page to the views it shows. */
export const FILE_HISTORY: InjectionKey<(request: FileHistoryRequest) => void> = Symbol('file-history')

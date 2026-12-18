/// <reference types="vite/client" />

declare module 'markdown-it-emoji/lib/data/full.mjs' {
  const shortcodes: Record<string, string>
  export default shortcodes
}

declare module 'monaco-editor/editor/common/core/ranges/lineRange' {
  export class LineRange {
    constructor (startLineNumber: number, endLineNumberExclusive: number)
    readonly startLineNumber: number
    readonly endLineNumberExclusive: number
  }
}

declare module 'monaco-editor/editor/common/core/range' {
  export class Range {
    constructor (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number)
  }
}

declare module 'monaco-editor/editor/common/diff/rangeMapping' {
  import type { LineRange } from 'monaco-editor/editor/common/core/ranges/lineRange'
  import type { Range } from 'monaco-editor/editor/common/core/range'
  export class RangeMapping {
    constructor (originalRange: Range, modifiedRange: Range)
  }
  export class DetailedLineRangeMapping {
    constructor (original: LineRange, modified: LineRange, innerChanges: RangeMapping[] | undefined)
    readonly original: LineRange
    readonly modified: LineRange
  }
}

declare module 'monaco-editor/editor/browser/widget/diffEditor/diffProviderFactoryService' {
  import type { DetailedLineRangeMapping } from 'monaco-editor/editor/common/diff/rangeMapping'
  /** The lines of a model the diff editor compares. */
  interface DiffModel {
    isDisposed (): boolean
    getLinesContent (): string[]
  }
  export class WorkerBasedDocumentDiffProvider {
    constructor (options: object, editorWorkerService: object, telemetryService: object)
    computeDiff: (this: WorkerBasedDocumentDiffProvider, original: DiffModel, modified: DiffModel, options: object, cancellationToken: object) => Promise<{ changes: readonly DetailedLineRangeMapping[], identical: boolean, quitEarly: boolean, moves: readonly unknown[] }>
  }
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}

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
    readonly startColumn: number
    readonly endColumn: number
  }
}

declare module 'monaco-editor/editor/common/diff/rangeMapping' {
  import type { LineRange } from 'monaco-editor/editor/common/core/ranges/lineRange'
  import type { Range } from 'monaco-editor/editor/common/core/range'
  export class RangeMapping {
    constructor (originalRange: Range, modifiedRange: Range)
    readonly originalRange: Range
    readonly modifiedRange: Range
  }
  export class DetailedLineRangeMapping {
    constructor (original: LineRange, modified: LineRange, innerChanges: RangeMapping[] | undefined)
    readonly original: LineRange
    readonly modified: LineRange
    readonly innerChanges: RangeMapping[] | undefined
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

declare module 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/algorithms/diffAlgorithm' {
  /** Tells whether a diff may go on computing. */
  export interface ITimeout {
    isValid (): boolean
  }
  export class DateTimeout implements ITimeout {
    constructor (timeout: number)
    isValid (): boolean
  }
}

declare module 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer' {
  import type { ITimeout } from 'monaco-editor/editor/common/diff/defaultLinesDiffComputer/algorithms/diffAlgorithm'
  import type { DetailedLineRangeMapping, RangeMapping } from 'monaco-editor/editor/common/diff/rangeMapping'
  /** The options of a diff of lines. */
  interface LinesDiffOptions {
    ignoreTrimWhitespace: boolean
    maxComputationTimeMs: number
    computeMoves: boolean
    extendToSubwords?: boolean
  }
  export class DefaultLinesDiffComputer {
    computeDiff (originalLines: string[], modifiedLines: string[], options: LinesDiffOptions): { changes: readonly DetailedLineRangeMapping[], hitTimeout: boolean }
    refineDiff: (this: DefaultLinesDiffComputer, originalLines: string[], modifiedLines: string[], diff: object, timeout: ITimeout, considerWhitespaceChanges: boolean, options: LinesDiffOptions) => { mappings: RangeMapping[], hitTimeout: boolean }
  }
}

declare module 'monaco-editor/editor/editor.worker' {}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}

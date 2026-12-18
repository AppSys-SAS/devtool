import { describe, expect, it } from 'vitest'
import { WorkerBasedDocumentDiffProvider } from 'monaco-editor/editor/browser/widget/diffEditor/diffProviderFactoryService'
import '@/lib/monaco-diff'

/** What the diff editor answers for texts the worker compares. */
const FROM_WORKER = { changes: [], identical: false, quitEarly: false, moves: [] }

/**
 * Computes the line changes between two texts as the diff editor does, the worker answering {@link FROM_WORKER}.
 * @param before The text before.
 * @param after The text after.
 * @returns Each change as its lines before then after, `[start, end)`, or `worker` when the worker computed them.
 */
async function changes (before: string, after: string): Promise<number[][] | 'worker'> {
  const model = (text: string, id: number): object => ({
    id,
    uri: { toString: () => `inmemory://${id}` },
    isDisposed: () => false,
    getLinesContent: () => text.split('\n'),
    getLineCount: () => text.split('\n').length,
    getLineMaxColumn: (line: number) => text.split('\n')[line - 1].length + 1,
    getFullModelRange: () => null,
    getAlternativeVersionId: () => 1
  })
  const worker = { computeDiff: () => Promise.resolve(FROM_WORKER) }
  const telemetry = { publicLog2: () => undefined }
  const provider = new WorkerBasedDocumentDiffProvider({}, worker, telemetry)
  const diff = await provider.computeDiff(model(before, 1) as never, model(after, 2) as never, {}, { isCancellationRequested: false })
  return diff === FROM_WORKER
    ? 'worker'
    : diff.changes.map(change => [change.original.startLineNumber, change.original.endLineNumberExclusive, change.modified.startLineNumber, change.modified.endLineNumberExclusive])
}

describe('the diff of a text against an empty text', () => {
  it('adds every line of a file created, and removes none', async () => {
    expect(await changes('', 'one\n\ntwo\n')).toEqual([[1, 1, 1, 4]])
  })

  it('removes every line of a file deleted, and adds none', async () => {
    expect(await changes('one\ntwo\n', '')).toEqual([[1, 3, 1, 1]])
  })

  it('leaves two empty texts equal', async () => {
    expect(await changes('', '')).toEqual([])
  })

  it('leaves texts with lines to the worker', async () => {
    expect(await changes('one\ntwo\n', 'one\nthree\n')).toBe('worker')
  })
})

/** Shortest duration a speed is measured over, in milliseconds. */
const MIN_ELAPSED_MS = 1000

/** The bytes a transfer had moved at a moment. */
interface SpeedSample {
  done: number
  at: number
}

/** The first and the last progress a transfer reported. */
interface TransferProgress {
  start: SpeedSample
  last: SpeedSample
}

/**
 * Measures the average speed of transfers since their first reported progress, so that bursts and
 * pauses average out.
 */
export class TransferSpeeds {
  private readonly _transfers = new Map<string, TransferProgress>()

  /**
   * Records the bytes a transfer has moved so far; fewer bytes than before start its measure again.
   * @param key The transfer.
   * @param done The bytes it has moved.
   * @param at When, in milliseconds.
   */
  record (key: string, done: number, at: number): void {
    const transfer = this._transfers.get(key)
    if (!transfer || done < transfer.last.done) {
      this._transfers.set(key, { start: { done, at }, last: { done, at } })
    } else {
      transfer.last = { done, at }
    }
  }

  /**
   * Forgets the transfers that are no longer measured.
   * @param keys The transfers to keep.
   */
  keep (keys: ReadonlySet<string>): void {
    for (const key of this._transfers.keys()) {
      if (!keys.has(key)) {
        this._transfers.delete(key)
      }
    }
  }

  /**
   * Gives the average speed of a transfer from its first reported progress to a moment.
   * @param key The transfer.
   * @param at The moment, in milliseconds.
   * @returns The speed in bytes per second, null until the transfer has moved bytes since its first report.
   */
  speed (key: string, at: number): number | null {
    const transfer = this._transfers.get(key)
    if (!transfer || transfer.last.done === transfer.start.done) {
      return null
    }
    return ((transfer.last.done - transfer.start.done) * 1000) / Math.max(at - transfer.start.at, MIN_ELAPSED_MS)
  }
}

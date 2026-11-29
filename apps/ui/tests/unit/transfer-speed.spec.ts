import { describe, expect, it } from 'vitest'
import { TransferSpeeds } from '@/lib/transfer-speed'

const MB = 1024 ** 2
const PUBLISH_MS = 200

/**
 * Publishes the progress of a transfer every 200 milliseconds, as the server does, and reads its speed
 * at each publication.
 * @param doneAt The bytes the transfer has moved at a moment, in milliseconds.
 * @param until When the simulation ends, in milliseconds.
 * @returns The speed read at each moment.
 */
function simulate (doneAt: (at: number) => number, until: number): { at: number, speed: number | null }[] {
  const speeds = new TransferSpeeds()
  const read: { at: number, speed: number | null }[] = []
  for (let at = 0; at <= until; at += PUBLISH_MS) {
    speeds.record('step', doneAt(at), at)
    read.push({ at, speed: speeds.speed('step', at) })
  }
  return read
}

describe('TransferSpeeds', () => {
  it('shows a steady transfer at its speed once a second has passed', () => {
    const read = simulate(at => (4 * MB * at) / 1000, 12_000).filter(({ at }) => at >= 1000)

    for (const { speed } of read) {
      expect(speed).toBeCloseTo(4 * MB, -2)
    }
  })

  it('averages a transfer moving in bursts instead of showing the speed of each burst', () => {
    const speeds = new TransferSpeeds()
    const read: { at: number, speed: number | null }[] = []
    let done = 0
    speeds.record('step', 0, 0)
    for (let at = 0; at <= 60_000; at += PUBLISH_MS) {
      if (at > 0 && at % 2000 === 0) {
        speeds.record('step', done + 0.1 * MB, at)
        done += 5 * MB
        speeds.record('step', done, at + 6)
      }
      read.push({ at: at + 6, speed: speeds.speed('step', at + 6) })
    }

    expect(read.filter(({ at }) => at >= 2006).every(({ speed }) => speed !== null)).toBe(true)
    for (const { speed } of read.filter(({ at }) => at >= 20_000)) {
      expect(speed).toBeGreaterThanOrEqual(2.25 * MB)
      expect(speed).toBeLessThanOrEqual(2.55 * MB)
    }
  })

  it('keeps showing the speed of a paused transfer, decreasing slowly', () => {
    const speeds = new TransferSpeeds()
    for (let at = 0; at <= 6000; at += PUBLISH_MS) {
      speeds.record('step', (4 * MB * at) / 1000, at)
    }

    const paused = [7000, 12_000, 30_000, 60_000].map(at => speeds.speed('step', at))
    expect(paused.every(speed => speed !== null && speed > 0 && speed < 4 * MB)).toBe(true)
    expect(paused).toEqual([...paused].sort((left, right) => (right ?? 0) - (left ?? 0)))
    expect(paused.at(-1)).toBeCloseTo(0.4 * MB, -3)
  })

  it('keeps a steady value for a transfer reported only every few seconds', () => {
    const speeds = new TransferSpeeds()
    const read: number[] = []
    for (let at = 0; at <= 90_000; at += 250) {
      if (at % 10_000 === 0) {
        speeds.record('step', (MB * at) / 1000, at)
      }
      if (at >= 30_000) {
        read.push(speeds.speed('step', at) ?? 0)
      }
    }

    expect(Math.min(...read)).toBeGreaterThanOrEqual(0.75 * MB)
    expect(Math.max(...read)).toBeLessThanOrEqual(MB)
  })

  it('shows no speed before the transfer has moved bytes since its first report', () => {
    const speeds = new TransferSpeeds()
    speeds.record('step', 3 * MB, 0)
    speeds.record('step', 3 * MB, 5000)

    expect(speeds.speed('step', 5000)).toBeNull()
    expect(speeds.speed('other', 5000)).toBeNull()
  })

  it('measures again from nothing when a transfer reports fewer bytes than before', () => {
    const speeds = new TransferSpeeds()
    speeds.record('step', 0, 0)
    speeds.record('step', 8 * MB, 2000)
    speeds.record('step', 1 * MB, 3000)

    expect(speeds.speed('step', 3000)).toBeNull()
    speeds.record('step', 2 * MB, 4000)
    expect(speeds.speed('step', 4000)).toBeCloseTo(1 * MB, -2)
  })

  it('forgets the transfers it is not asked to keep', () => {
    const speeds = new TransferSpeeds()
    speeds.record('done', 0, 0)
    speeds.record('done', MB, 1000)
    speeds.record('running', 0, 0)
    speeds.record('running', MB, 1000)

    speeds.keep(new Set(['running']))

    expect(speeds.speed('done', 1000)).toBeNull()
    expect(speeds.speed('running', 1000)).toBeCloseTo(MB, -2)
  })
})

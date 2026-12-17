import { describe, expect, it, vi } from 'vitest'
import { keptObjectRead } from '../../src/ref-cache.js'

const MEBIBYTE = 1024 * 1024

describe('keptObjectRead', () => {
  it('reads once what it keeps, and again what failed or is larger than one read may be', async () => {
    const read = vi.fn(async () => 'value')
    expect(await keptObjectRead('once', read)).toBe('value')
    expect(await keptObjectRead('once', read)).toBe('value')
    expect(read).toHaveBeenCalledTimes(1)

    const large = vi.fn(async () => 'large')
    await keptObjectRead('large', large, () => 2 * MEBIBYTE)
    await keptObjectRead('large', large, () => 2 * MEBIBYTE)
    expect(large).toHaveBeenCalledTimes(2)

    const failing = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('refused')).mockResolvedValue('read')
    await expect(keptObjectRead('failing', failing)).rejects.toThrow('refused')
    expect(await keptObjectRead('failing', failing)).toBe('read')
  })

  it('forgets the reads used longest ago once those kept grow past their size in all', async () => {
    const first = vi.fn(async () => 'first')
    await keptObjectRead('size:first', first, () => MEBIBYTE)
    for (let index = 0; index < 64; index++) {
      await keptObjectRead(`size:${index}`, async () => index, () => MEBIBYTE)
    }
    await keptObjectRead('size:first', first, () => MEBIBYTE)
    expect(first).toHaveBeenCalledTimes(2)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { type HoverLinger, useHoverLinger } from '@/lib/hover-linger'

describe('useHoverLinger', () => {
  let scope: EffectScope
  let linger: HoverLinger

  beforeEach(() => {
    vi.useFakeTimers()
    scope = effectScope()
    linger = scope.run(() => useHoverLinger(300))!
  })

  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('shows the buttons of a row at once when the pointer enters it, and of that row only', () => {
    expect(linger.shown('a')).toBe(false)
    linger.on('a').mouseenter()
    expect(linger.shown('a')).toBe(true)
    expect(linger.shown('b')).toBe(false)
  })

  it('keeps the buttons for the delay once the pointer left, then hides them', () => {
    linger.on('a').mouseenter()
    linger.on('a').mouseleave()
    vi.advanceTimersByTime(299)
    expect(linger.shown('a')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(linger.shown('a')).toBe(false)
  })

  it('keeps showing a row the pointer came back to before the delay ended', () => {
    linger.on('a').mouseenter()
    linger.on('a').mouseleave()
    vi.advanceTimersByTime(200)
    linger.on('a').mouseenter()
    vi.advanceTimersByTime(1000)
    expect(linger.shown('a')).toBe(true)
  })

  it('counts the delay from the last time the pointer left', () => {
    linger.on('a').mouseenter()
    linger.on('a').mouseleave()
    vi.advanceTimersByTime(200)
    linger.on('a').mouseenter()
    linger.on('a').mouseleave()
    vi.advanceTimersByTime(200)
    expect(linger.shown('a')).toBe(true)
    vi.advanceTimersByTime(100)
    expect(linger.shown('a')).toBe(false)
  })

  it('forgets a row removed while hovered or while keeping its buttons, and its timer', () => {
    linger.on('a').mouseenter()
    linger.forget('a')
    expect(linger.shown('a')).toBe(false)

    linger.on('b').mouseenter()
    linger.on('b').mouseleave()
    linger.forget('b')
    expect(linger.shown('b')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops its timers once its component is gone', () => {
    linger.on('a').mouseenter()
    linger.on('a').mouseleave()
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

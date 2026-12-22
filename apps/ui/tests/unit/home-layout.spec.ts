import { describe, expect, it } from 'vitest'
import { arrangeHome, HOME_MAX_GAP, HOME_SPACING, homeBandGap, placeHome } from '@/lib/home-layout'

/**
 * Gives the height of blocks named by it, such as `running:300`.
 * @param slug The block.
 * @returns Its height.
 */
function heightOf (slug: string): number {
  return Number(slug.split(':')[1])
}

describe('the layout of the home page', () => {
  it('puts side by side the blocks whose columns end together, small ones beside a tall one', () => {
    expect(arrangeHome(['attention:90', 'running:300', 'tools:100', 'reviews:80'], heightOf)).toEqual([[['attention:90', 'tools:100', 'reviews:80'], ['running:300']]])
  })

  it('gives the whole width to a block no other one fits beside', () => {
    expect(arrangeHome(['attention:90', 'running:120', 'reviews:600'], heightOf)).toEqual([[['attention:90'], ['running:120']], [['reviews:600']]])
    expect(arrangeHome(['reviews:600'], heightOf)).toEqual([[['reviews:600']]])
    expect(arrangeHome([], heightOf)).toEqual([])
  })

  it('never leaves a gap nor breaks the order of reading, whatever the heights', () => {
    const heights = [90, 140, 260, 420, 700]
    for (const first of heights) {
      for (const second of heights) {
        for (const third of heights) {
          for (const fourth of heights) {
            const slugs = [`a:${first}`, `b:${second}`, `c:${third}`, `d:${fourth}`]
            const bands = arrangeHome(slugs, heightOf)
            expect(Math.max(...bands.map(band => homeBandGap(band, heightOf)))).toBeLessThanOrEqual(HOME_MAX_GAP)
            const { places, height } = placeHome(bands, heightOf)
            const tops = slugs.map(slug => places[slug].top)
            expect(tops).toEqual([...tops].sort((left, right) => left - right))
            for (const side of ['left', 'right']) {
              const column = slugs.map(slug => places[slug]).filter(place => place.column === 'whole' || place.column === side)
              expect(column.reduce((sum, place) => sum + place.height, 0) + HOME_SPACING * (column.length - 1)).toBe(height)
            }
          }
        }
      }
    }
  })
})

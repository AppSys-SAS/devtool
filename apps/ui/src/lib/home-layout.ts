/** The space between two blocks of the home page, in pixels. */
export const HOME_SPACING = 16

/** How far from each other the ends of two columns side by side may be, in pixels, the shorter one stretched by as much. */
export const HOME_MAX_GAP = 80

/** The blocks of a part of the page, by column: one block across the page, or two columns side by side. */
export type HomeBand = [string[]] | [string[], string[]]

/** Where a block is, in pixels from the top of the blocks. */
export interface HomePlacement {
  column: 'whole' | 'left' | 'right'
  top: number
  height: number
}

/**
 * Puts blocks in two columns in the order they are read, each one where the columns end first, on the left when they
 * end together.
 * @param slugs The blocks, in order.
 * @param heightOf Gives the height of a block.
 * @returns The blocks of each column.
 */
function columnsOf (slugs: string[], heightOf: (slug: string) => number): [string[], string[]] {
  const columns: [string[], string[]] = [[], []]
  const ends = [0, 0]
  for (const slug of slugs) {
    const side = ends[0] <= ends[1] ? 0 : 1
    columns[side].push(slug)
    ends[side] += heightOf(slug) + HOME_SPACING
  }
  return columns
}

/**
 * Gives where a column ends.
 * @param slugs The blocks of the column.
 * @param heightOf Gives the height of a block.
 * @returns Its end, the space between its blocks included.
 */
function endOf (slugs: string[], heightOf: (slug: string) => number): number {
  return slugs.reduce((end, slug) => end + heightOf(slug), 0) + HOME_SPACING * Math.max(0, slugs.length - 1)
}

/**
 * Tells how far from each other the columns of a part of the page end.
 * @param band The part of the page.
 * @param heightOf Gives the height of a block.
 * @returns The distance, in pixels, 0 for a block across the page.
 */
export function homeBandGap (band: HomeBand, heightOf: (slug: string) => number): number {
  return band.length === 1 ? 0 : Math.abs(endOf(band[0], heightOf) - endOf(band[1], heightOf))
}

/**
 * Tells whether blocks are read in their order where they are: from left to right, then from top to bottom.
 * @param slugs The blocks, in order.
 * @param places Where each block is, by slug.
 * @returns Whether no block is above, or on the left at the same height, of one before it.
 */
export function readInOrder (slugs: string[], places: Record<string, HomePlacement>): boolean {
  return slugs.slice(1).every((slug, index) => {
    const before = places[slugs[index]]
    const { top } = places[slug]
    return before.top < top || (before.top === top && before.column === 'left')
  })
}

/**
 * Arranges the blocks of the page, read from left to right then from top to bottom in their order: side by side where
 * two columns end within {@link HOME_MAX_GAP} of each other, else across the page, as few of them across it as
 * possible, then with the columns ending as close as possible.
 * @param slugs The blocks, in order.
 * @param heightOf Gives the height of a block in a column.
 * @returns The parts of the page, from top to bottom.
 */
export function arrangeHome (slugs: string[], heightOf: (slug: string) => number): HomeBand[] {
  const best: { bands: HomeBand[], whole: number, gap: number }[] = [{ bands: [], whole: 0, gap: 0 }]
  for (let end = 1; end <= slugs.length; end += 1) {
    const before = best[end - 1]
    let kept = { bands: [...before.bands, [[slugs[end - 1]]] as HomeBand], whole: before.whole + 1, gap: before.gap }
    for (let start = end - 2; start >= 0; start -= 1) {
      const band = columnsOf(slugs.slice(start, end), heightOf)
      const gap = homeBandGap(band, heightOf)
      const candidate = { bands: [...best[start].bands, band], whole: best[start].whole, gap: best[start].gap + gap }
      if (gap <= HOME_MAX_GAP && (candidate.whole < kept.whole || (candidate.whole === kept.whole && candidate.gap < kept.gap))) {
        kept = candidate
      }
    }
    best.push(kept)
  }
  return best[slugs.length].bands
}

/**
 * Places the blocks of the page, the last block of the shorter of two columns stretched to the end of the other.
 * @param bands The parts of the page, from top to bottom.
 * @param heightOf Gives the height of a block where it is.
 * @returns Where each block is, by slug, and the height of them all.
 */
export function placeHome (bands: HomeBand[], heightOf: (slug: string) => number): { places: Record<string, HomePlacement>, height: number } {
  const places: Record<string, HomePlacement> = {}
  let top = 0
  for (const band of bands) {
    const height = Math.max(...band.map(column => endOf(column, heightOf)))
    band.forEach((column, index) => {
      let start = top
      column.forEach((slug, position) => {
        const own = position === column.length - 1 ? top + height - start : heightOf(slug)
        places[slug] = { column: band.length === 1 ? 'whole' : index === 0 ? 'left' : 'right', top: start, height: own }
        start += own + HOME_SPACING
      })
    })
    top += height + HOME_SPACING
  }
  return { places, height: Math.max(0, top - HOME_SPACING) }
}

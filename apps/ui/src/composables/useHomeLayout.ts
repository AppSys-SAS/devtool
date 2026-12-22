import { computed, type ComputedRef, type CSSProperties, type Ref, shallowRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { arrangeHome, HOME_MAX_GAP, HOME_SPACING, type HomeBand, homeBandGap, type HomePlacement, placeHome, readInOrder } from '@/lib/home-layout'

/** The least width of the blocks for two columns, in pixels. */
const TWO_COLUMNS_WIDTH = 760

/** The width of each column, and where the right one starts. */
const COLUMN_WIDTH = `calc(50% - ${HOME_SPACING / 2}px)`
const RIGHT_COLUMN_START = `calc(50% + ${HOME_SPACING / 2}px)`

/**
 * Lays the blocks of the home page out in two columns by their heights, or one under the other in a narrow page. Their
 * places are kept while the columns end close to each other and are read in order, and chosen again when they no longer
 * are, when a block comes or goes, when one across the page grows or shrinks much, or when the page becomes wide enough. The elements never move in the document, so that the keyboard
 * reads them in their order and nothing they hold is lost.
 * @param container The element holding one element for each block, in order, its `data-block` naming the block and the
 * element with `data-block-content` in it as tall as its content.
 * @param slugs Gives the blocks shown, in order.
 * @returns The styles of the container and of the element of a block, empty while the blocks are one under the other.
 */
export function useHomeLayout (container: Ref<HTMLElement | null>, slugs: () => string[]): { containerStyle: ComputedRef<CSSProperties>, styleOf: (slug: string) => CSSProperties } {
  const observed = shallowRef<HTMLElement[]>([])
  const layout = shallowRef<{ places: Record<string, HomePlacement>, height: number } | null>(null)
  let bands: HomeBand[] = []
  /** The heights the blocks across the page had when they were placed: far from them, another one may fit beside. */
  let wholeHeights = new Map<string, number>()

  /**
   * Finds the elements of the blocks.
   * @returns The elements, by slug, in their order.
   */
  function elementsOf (): Map<string, HTMLElement> {
    const elements = [...container.value?.children ?? []].filter((element): element is HTMLElement => element instanceof HTMLElement)
    return new Map(elements.flatMap(element => (element.dataset.block === undefined ? [] : [[element.dataset.block, element]])))
  }

  /**
   * Measures the content of a block with its frame, in some width when given, the width it has put back.
   * @param element The element of the block.
   * @param width The width, as in a style.
   * @returns The height, in pixels.
   */
  function measure (element: HTMLElement, width?: string): number {
    const before = element.style.width
    if (width !== undefined) {
      element.style.width = width
    }
    const content = element.querySelector<HTMLElement>('[data-block-content]')
    const frame = content?.parentElement
    const height = content && frame ? content.offsetHeight + frame.offsetHeight - frame.clientHeight : element.offsetHeight
    element.style.width = before
    return height
  }

  /**
   * Places the blocks by the heights they have now.
   */
  function update (): void {
    const elements = elementsOf()
    const shown = [...elements.keys()]
    if ((container.value?.clientWidth ?? 0) < TWO_COLUMNS_WIDTH) {
      bands = []
      layout.value = null
      return
    }
    const heights = new Map([...elements].map(([slug, element]) => [slug, measure(element)]))
    const heightOf = (slug: string): number => heights.get(slug) ?? 0
    const placed = new Set(bands.flat(2))
    const kept = placed.size === shown.length && shown.every(slug => placed.has(slug))
      && ![...wholeHeights].some(([slug, height]) => Math.abs(heightOf(slug) - height) > HOME_MAX_GAP)
      && !bands.some(band => homeBandGap(band, heightOf) > HOME_MAX_GAP)
      && readInOrder(shown, placeHome(bands, heightOf).places)
    if (!kept) {
      elements.forEach((element, slug) => heights.set(slug, measure(element, COLUMN_WIDTH)))
      bands = arrangeHome(shown, heightOf)
      wholeHeights = new Map(bands.filter(band => band.length === 1).flat().map(([slug]) => [slug, measure(elements.get(slug)!, '100%')]))
      wholeHeights.forEach((height, slug) => heights.set(slug, height))
    }
    layout.value = placeHome(bands, heightOf)
  }

  watch([container, () => slugs().join('\n')], () => {
    bands = []
    observed.value = [...(container.value ? [container.value] : []), ...[...elementsOf().values()].flatMap(element => element.querySelector<HTMLElement>('[data-block-content]') ?? [])]
    update()
  }, { immediate: true, flush: 'post' })
  useResizeObserver(observed, update)

  /**
   * Gives the style of the element of a block.
   * @param slug The block.
   * @returns Its place, empty while the blocks are one under the other.
   */
  function styleOf (slug: string): CSSProperties {
    const place = layout.value?.places[slug]
    if (!place) {
      return {}
    }
    return {
      position: 'absolute',
      top: `${place.top}px`,
      left: place.column === 'right' ? RIGHT_COLUMN_START : '0',
      width: place.column === 'whole' ? '100%' : COLUMN_WIDTH,
      height: `${place.height}px`
    }
  }

  return { containerStyle: computed(() => (layout.value ? { height: `${layout.value.height}px` } : {})), styleOf }
}

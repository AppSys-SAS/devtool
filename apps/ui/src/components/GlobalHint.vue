<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { openDialogs } from '@/components/ui/dialog'
import { forgeHover } from '@/lib/forge-hover'
import { hintSource, isOnShown, shownMiddle, titledAround } from '@/lib/hints'
import { hintHtml } from '@/lib/sanitize'

/** How long the pointer rests on an element before its hint shows, as long as a `Hint`, in milliseconds. */
const DELAY_MS = 300
/** The space between the element and its hint, in pixels. */
const GAP_PX = 6
/** The space kept between the hint and the edges of the window, in pixels. */
const EDGE_PX = 8

/** The `title` taken off an element, and whether the `aria-label` of the element was set from it to keep its name. */
interface TakenTitle {
  title: string
  labelled: boolean
}

/** The element whose hint shows or is about to show, null for none. */
const held = shallowRef<Element | null>(null)
/** The text of the hint showing, null while none shows. */
const text = ref<string | null>(null)
/** The hint showing as the HTML its element carries in `data-hint-html`, sanitized, null for the text alone. */
const html = computed(() => {
  const written = text.value === null ? null : held.value?.getAttribute('data-hint-html')
  return written ? hintHtml(written) : null
})
/** Where the hint showing is drawn, in pixels from the top left corner of the window, null until it is measured. */
const place = ref<{ top: number, left: number } | null>(null)
const bubble = useTemplateRef<HTMLElement>('bubble')
/** Whether the hint held was asked for by the focus rather than the pointer. */
let byFocus = false
/** The element the pointer is over, null outside the page. */
let over: Element | null = null
/** The element whose hint the pointer is on, its hint hidden meanwhile or not, null for none. */
let pointed: Element | null = null
/** The titles of the element of the hint and of those the pointer rests on, emptied so that the browser shows none of its own. */
const taken = new Map<Element, TakenTitle>()
let timer: ReturnType<typeof setTimeout> | null = null
/** Watches the elements whose `title` is taken, for one their page writes or removes. */
const watcher = new MutationObserver(records => new Set(records.map(record => record.target as Element)).forEach(followTitle))

/**
 * Takes off an element the `aria-label` its name was kept in, unless its page changed it.
 * @param element The element.
 * @param kept The `title` taken off it.
 */
function unlabel (element: Element, kept: TakenTitle): void {
  if (kept.labelled && element.getAttribute('aria-label') === kept.title) {
    element.removeAttribute('aria-label')
  }
}

/**
 * Hides the hint, giving each `title` taken back to its element unless its page changed it meanwhile.
 */
function release (): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  watcher.disconnect()
  taken.forEach((kept, element) => {
    if (element.getAttribute('title') === '') {
      element.setAttribute('title', kept.title)
    }
    unlabel(element, kept)
  })
  taken.clear()
  held.value = null
  text.value = null
  place.value = null
}

/**
 * Takes the `title` off an element, its name kept in an `aria-label` when nothing else names it.
 * @param element The element, left as it is without a `title`.
 */
function take (element: Element): void {
  const title = element.getAttribute('title')
  if (!title?.trim()) {
    return
  }
  const labels = 'labels' in element ? (element as HTMLInputElement).labels : null
  const labelled = !element.hasAttribute('aria-label') && !element.hasAttribute('aria-labelledby') && !labels?.length && !element.textContent?.trim()
  taken.set(element, { title, labelled })
  element.setAttribute('title', '')
  if (labelled) {
    element.setAttribute('aria-label', title)
  }
  watcher.observe(element, { attributes: true, attributeFilter: ['title'] })
}

/**
 * Takes the `title` off each element the browser may show one of where the pointer is.
 */
function silence (): void {
  titledAround(over).forEach(take)
}

/**
 * Follows the `title` a page writes on an element whose `title` is taken: a new one is taken in its place and becomes
 * the text of the hint of the element, a removed one hides that hint and is not given back.
 * @param element The element.
 */
function followTitle (element: Element): void {
  const kept = taken.get(element)
  const written = element.getAttribute('title')
  if (!kept || written === '') {
    return
  }
  if (written === null) {
    unlabel(element, kept)
    taken.delete(element)
    if (element === held.value) {
      release()
    }
    return
  }
  if (kept.labelled && element.getAttribute('aria-label') === kept.title) {
    element.setAttribute('aria-label', written)
  }
  kept.title = written
  element.setAttribute('title', '')
  if (element === held.value) {
    text.value = written.trim() || null
    void nextTick(position)
  }
}

/**
 * Places the hint showing above its element, or below it when the window has no room above, in the middle of what the
 * element shows, inside the window.
 */
function position (): void {
  const element = held.value
  const shown = bubble.value
  if (!element || !shown) {
    return
  }
  const anchor = element.getBoundingClientRect()
  const { width, height } = shown.getBoundingClientRect()
  const above = anchor.top - GAP_PX - height
  const left = Math.min(shownMiddle(element) - width / 2, window.innerWidth - width - EDGE_PX)
  place.value = { top: above >= EDGE_PX ? above : anchor.bottom + GAP_PX, left: Math.max(left, EDGE_PX) }
}

/**
 * Gives the `title` of an element, taken off it or not, or the text of its hint while it shows.
 * @param element The element.
 * @returns The text, null for none.
 */
function titleOf (element: Element): string | null {
  if (element === held.value && text.value !== null) {
    return text.value
  }
  return taken.get(element)?.title ?? element.getAttribute('title')
}

/**
 * Shows the hint of the element held, if any, its text read now: its `title`, or its whole text while it is still cut;
 * the browser then shows no `title` where the pointer is.
 */
function show (): void {
  timer = null
  const element = held.value
  const source = element?.isConnected ? hintSource(element, titleOf, () => true) : null
  if (element && source?.element !== element) {
    release()
    return
  }
  silence()
  if (element && source) {
    take(element)
    text.value = source.text
    void nextTick(position)
  }
}

/**
 * Finds the element whose hint answers at a place.
 * @param node What the pointer is over, or what is focused.
 * @param reached Tells whether the place is on what an element shows.
 * @returns The element, null when the place has no hint.
 */
function hintedElement (node: EventTarget | null, reached: (element: Element) => boolean): Element | null {
  return node instanceof Element ? hintSource(node, titleOf, reached)?.element ?? null : null
}

/**
 * Holds the hint of an element in place of the one held, which stays when it is the same.
 * @param element The element, null for a place without hint, where the browser shows none of its own either.
 * @param delay How long a new hint waits before it shows, in milliseconds.
 * @param focus Whether the focus moved there.
 */
function follow (element: Element | null, delay: number, focus: boolean): void {
  if (element && element === held.value) {
    if (text.value !== null) {
      silence()
    }
    return
  }
  release()
  held.value = element
  byFocus = focus && element !== null
  if (element || titledAround(over).length) {
    timer = setTimeout(show, delay)
  }
}

/**
 * Follows the pointer: the hint of an element shows while the pointer is on what it shows, and once hidden otherwise,
 * as by a click, waits for the pointer to leave it and come back. A place with a hover card has no hint.
 * @param event The move of the pointer.
 */
function followPointer (event: PointerEvent): void {
  const entered = event.type === 'pointerover'
  over = event.target instanceof Element ? event.target : null
  const element = over && forgeHover(over) ? null : hintedElement(over, candidate => isOnShown(candidate, event.clientX, event.clientY))
  if (element !== pointed || (entered && (!element || (byFocus && held.value)))) {
    pointed = element
    follow(element, DELAY_MS, false)
  } else if (entered && text.value !== null) {
    silence()
  }
}

useEventListener(document, ['pointerover', 'pointermove'], followPointer, { passive: true, capture: true })
useEventListener(document, 'pointerout', (event: PointerEvent) => {
  if (event.relatedTarget === null) {
    over = null
    pointed = null
    if (!byFocus) {
      release()
    }
  }
}, { passive: true, capture: true })
useEventListener(document, 'focusin', (event: FocusEvent) => {
  if (event.target instanceof Element && event.target.matches(':focus-visible') && !event.target.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) {
    follow(hintedElement(event.target, () => true), 0, true)
  }
}, { capture: true })
useEventListener(document, 'focusout', (event: FocusEvent) => {
  if (byFocus && held.value && event.target instanceof Node && held.value.contains(event.target)) {
    release()
  }
}, { capture: true })
useEventListener(document, 'pointerdown', release, { passive: true, capture: true })
useEventListener(document, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    release()
  }
}, { passive: true, capture: true })
useEventListener(document, 'scroll', release, { passive: true, capture: true })
useEventListener(window, 'resize', release, { passive: true })
useEventListener(window, 'blur', release)
watch(openDialogs, release)

onBeforeUnmount(release)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="text"
      ref="bubble"
      role="tooltip"
      :class="['pointer-events-none fixed top-0 left-0 z-[3020] max-w-md rounded-md bg-foreground px-2 py-1 text-xs break-words whitespace-pre-line text-background shadow-md', !place && 'invisible']"
      :style="place ? { top: `${place.top}px`, left: `${place.left}px` } : undefined"
    >
      <!-- eslint-disable vue/no-v-html -- sanitized by DOMPurify -->
      <span
        v-if="html"
        v-html="html"
      />
      <!-- eslint-enable vue/no-v-html -->
      <template v-else>
        {{ text }}
      </template>
    </div>
  </Teleport>
</template>

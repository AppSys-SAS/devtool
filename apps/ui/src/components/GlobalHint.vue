<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef } from 'vue'
import { useEventListener } from '@vueuse/core'
import { hintSource } from '@/lib/hints'

/** How long the pointer rests on an element before its hint shows, as long as a `Hint`, in milliseconds. */
const DELAY_MS = 300
/** The space between the element and its hint, in pixels. */
const GAP_PX = 6
/** The space kept between the hint and the edges of the window, in pixels. */
const EDGE_PX = 8

/** The element whose hint shows or is about to show, null for none. */
const held = shallowRef<Element | null>(null)
/** The text of the hint showing, null while none shows. */
const text = ref<string | null>(null)
/** Where the hint showing is drawn, in pixels from the top left corner of the window, null until it is measured. */
const place = ref<{ top: number, left: number } | null>(null)
const bubble = useTemplateRef<HTMLElement>('bubble')
/** Whether the hint held was asked for by the focus rather than the pointer. */
let byFocus = false
/**
 * The `title` of the element of the hint, emptied while the hint shows so that the browser shows none of its own, and
 * whether its `aria-label` was set from it to keep its name; null when it had none.
 */
let taken: { title: string, labelled: boolean } | null = null
let timer: ReturnType<typeof setTimeout> | null = null
/** Watches the `title` of the element of the hint while it shows, for one its page writes or removes. */
let watcher: MutationObserver | null = null

/**
 * Takes off an element the `aria-label` its name was kept in, unless its page changed it.
 * @param element The element.
 * @param title The `title` the label was set from.
 */
function unlabel (element: Element, title: string): void {
  if (taken?.labelled && element.getAttribute('aria-label') === title) {
    element.removeAttribute('aria-label')
  }
}

/**
 * Hides the hint, giving its element its `title` back unless its page changed it meanwhile.
 */
function release (): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  watcher?.disconnect()
  watcher = null
  const element = held.value
  if (element && taken && element.getAttribute('title') === '') {
    element.setAttribute('title', taken.title)
    unlabel(element, taken.title)
  }
  taken = null
  held.value = null
  text.value = null
  place.value = null
}

/**
 * Empties the `title` of an element while its hint shows, its name kept in an `aria-label` when nothing else names it,
 * and follows the `title` its page writes meanwhile: a new one becomes the text of the hint, a removed one hides the
 * hint and is not given back.
 * @param element The element.
 */
function take (element: Element): void {
  const title = element.getAttribute('title')
  if (title === null) {
    return
  }
  const labels = 'labels' in element ? (element as HTMLInputElement).labels : null
  const labelled = !element.hasAttribute('aria-label') && !element.hasAttribute('aria-labelledby') && !labels?.length && !element.textContent?.trim()
  taken = { title, labelled }
  element.setAttribute('title', '')
  if (labelled) {
    element.setAttribute('aria-label', title)
  }
  watcher = new MutationObserver(() => {
    const written = element.getAttribute('title')
    if (written === null && taken) {
      unlabel(element, taken.title)
      taken = null
      release()
    } else if (written && taken) {
      if (taken.labelled && element.getAttribute('aria-label') === taken.title) {
        element.setAttribute('aria-label', written)
      }
      taken.title = written
      element.setAttribute('title', '')
      text.value = written.trim() || null
      void nextTick(position)
    }
  })
  watcher.observe(element, { attributes: true, attributeFilter: ['title'] })
}

/**
 * Places the hint showing above its element, or below it when the window has no room above, inside the window.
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
  const left = Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - EDGE_PX)
  place.value = { top: above >= EDGE_PX ? above : anchor.bottom + GAP_PX, left: Math.max(left, EDGE_PX) }
}

/**
 * Shows the hint of the element held, its text read now: its `title`, or its whole text while it is still cut.
 */
function show (): void {
  timer = null
  const element = held.value
  const source = element?.isConnected ? hintSource(element, null) : null
  if (!element || !source || source.element !== element) {
    release()
    return
  }
  take(element)
  text.value = source.text
  void nextTick(position)
}

/**
 * Holds the hint of an element, to show after a rest, or at once.
 * @param element The element.
 * @param delay How long before it shows, in milliseconds.
 * @param focus Whether the focus asks for it.
 */
function hold (element: Element, delay: number, focus: boolean): void {
  release()
  held.value = element
  byFocus = focus
  timer = setTimeout(show, delay)
}

/**
 * Follows the place under the pointer or focused: holds the hint of its element, keeps the one held while it stays
 * inside its element, or hides it.
 * @param node What the pointer is over, or what is focused.
 * @param delay How long a new hint waits before it shows, in milliseconds.
 * @param focus Whether the focus moved there.
 */
function follow (node: EventTarget | null, delay: number, focus: boolean): void {
  const current = held.value
  const source = node instanceof Element ? hintSource(node, current ? { element: current, text: text.value ?? '' } : null) : null
  if (source && source.element === current) {
    return
  }
  if (source) {
    hold(source.element, delay, focus)
  } else {
    release()
  }
}

useEventListener(document, 'pointerover', (event: PointerEvent) => {
  follow(event.target, DELAY_MS, false)
}, { passive: true, capture: true })
useEventListener(document, 'pointerout', (event: PointerEvent) => {
  if (event.relatedTarget === null && !byFocus) {
    release()
  }
}, { passive: true, capture: true })
useEventListener(document, 'focusin', (event: FocusEvent) => {
  if (event.target instanceof Element && event.target.matches(':focus-visible') && !event.target.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) {
    follow(event.target, 0, true)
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

onBeforeUnmount(release)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="text"
      ref="bubble"
      role="tooltip"
      :class="['pointer-events-none fixed top-0 left-0 z-[100] max-w-md rounded-md bg-foreground px-2 py-1 text-xs break-words whitespace-pre-line text-background shadow-md', !place && 'invisible']"
      :style="place ? { top: `${place.top}px`, left: `${place.left}px` } : undefined"
    >
      {{ text }}
    </div>
  </Teleport>
</template>

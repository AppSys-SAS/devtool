<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useEventListener, useMutationObserver } from '@vueuse/core'
import { Briefcase, LoaderCircle, MapPin, Smile } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot } from 'reka-ui'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { openDialogs } from '@/components/ui/dialog'
import { forgeItemReference, forgeReferenceIcon } from '@/lib/forge'
import { type ForgeHover, forgeHover } from '@/lib/forge-hover'
import forgeListsStore from '@/stores/forge-lists'

/** How long the pointer rests on a name or a link before its card shows, in milliseconds. */
const OPEN_DELAY_MS = 400
/** How long a card stays once the pointer left it and its name, in milliseconds. */
const CLOSE_DELAY_MS = 200

/** What the card shows, null before the first one. */
const shown = shallowRef<ForgeHover | null>(null)
const open = ref(false)
/** The element with a card the pointer is on, or the card itself, null for neither; a card closed there stays closed. */
let pointed: Element | null = null
let openTimer: ReturnType<typeof setTimeout> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Closes the card, the one about to open included.
 */
function close (): void {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
  open.value = false
}

/**
 * Opens the card of an element, unless the element left the page or shows none any more.
 * @param element The element.
 */
function show (element: Element): void {
  const found = element.isConnected ? forgeHover(element) : null
  if (found) {
    shown.value = found
    open.value = true
  }
}

/**
 * Gives the card a place of the page is in.
 * @param target The place.
 * @returns The card, null outside it.
 */
function cardAround (target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest('[data-forge-card]') : null
}

/**
 * Follows the pointer: the card of an element opens once the pointer rests on it, stays while the pointer is on either
 * of them, and closes a moment after it left both.
 * @param element The element with a card the pointer is on, or the card itself, null for neither.
 */
function point (element: Element | null): void {
  if (element === pointed) {
    return
  }
  pointed = element
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
  if (!element) {
    closeTimer = setTimeout(close, CLOSE_DELAY_MS)
  } else if (!cardAround(element) && !(open.value && element === shown.value?.element)) {
    openTimer = setTimeout(show, OPEN_DELAY_MS, element)
  }
}

useEventListener(document, 'pointerover', (event: PointerEvent) => {
  if (event.pointerType !== 'touch' && event.buttons === 0 && event.target instanceof Element) {
    point(cardAround(event.target) ?? forgeHover(event.target)?.element ?? null)
  }
}, { passive: true })
useEventListener(document, 'pointerout', (event: PointerEvent) => {
  if (event.relatedTarget === null) {
    point(null)
  }
}, { passive: true })
useEventListener(document, ['pointerdown', 'wheel'], (event: Event) => {
  if (!cardAround(event.target)) {
    close()
  }
}, { passive: true, capture: true })
useEventListener(document, 'scroll', (event: Event) => {
  const scrolled = event.target
  if (scrolled instanceof Node && [pointed, open.value ? shown.value?.element : null].some(element => element && scrolled.contains(element))) {
    pointed = null
    close()
  }
}, { passive: true, capture: true })
useEventListener(document, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    clearTimeout(openTimer)
  }
}, { passive: true, capture: true })
useEventListener(window, ['resize', 'blur'], close)
watch(openDialogs, close)
useMutationObserver(() => (open.value ? document.body : null), records => {
  const element = shown.value?.element
  if (!element?.isConnected || records.some(record => record.type === 'attributes' && record.target === element)) {
    open.value = false
  }
}, { childList: true, subtree: true, attributeFilter: ['data-forge-user', 'data-forge-link'] })

onBeforeUnmount(close)

watch(shown, value => {
  if (value?.type === 'user') {
    forgeListsStore.readUser(value.key, value.username)
  } else if (value && !forgeListsStore.itemOf(value.key, value.number)?.item) {
    forgeListsStore.readItem(value.key, value.number)
  }
})

const user = computed(() => (shown.value?.type === 'user' ? forgeListsStore.userOf(shown.value.key, shown.value.username) : null))
const item = computed(() => {
  const value = shown.value
  return value?.type === 'item' ? forgeListsStore.itemOf(value.key, value.number) : null
})
const itemIcon = computed(() => {
  const value = shown.value
  return value?.type === 'item' && item.value?.item ? forgeReferenceIcon(value.kind, item.value.item.state) : null
})
</script>

<!--
  Portal of the card, moved to the end of the page each time the card opens, over a dialog opened before it.
-->
<template>
  <PopoverRoot :open="open">
    <PopoverPortal v-if="open && shown">
      <PopoverContent
        :reference="shown.element"
        data-forge-card
        side="bottom"
        align="start"
        :side-offset="6"
        :collision-padding="8"
        class="z-50 w-80 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md"
        @open-auto-focus.prevent
        @close-auto-focus.prevent
        @escape-key-down="open = false"
        @interact-outside="open = false"
      >
        <template v-if="shown.type === 'user'">
          <div
            v-if="!user"
            class="flex items-center gap-2 text-muted-foreground"
          >
            <LoaderCircle class="size-4 animate-spin" />
            Reading @{{ shown.username }}
          </div>
          <p
            v-else-if="!user.user"
            class="text-muted-foreground"
          >
            {{ user.error ? `@${shown.username}: ${user.error}` : `The forge knows no @${shown.username}` }}
          </p>
          <div
            v-else
            class="space-y-2"
          >
            <a
              :href="user.user.url ?? undefined"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center gap-3"
            >
              <GitAuthorAvatar
                :name="user.user.name"
                :email="user.user.username"
                :url="user.user.avatarUrl"
                :size="40"
              />
              <span class="min-w-0">
                <span class="block truncate font-semibold hover:underline">{{ user.user.name }}</span>
                <span class="block truncate text-xs text-muted-foreground">@{{ user.user.username }}{{ user.user.pronouns ? ` · ${user.user.pronouns}` : "" }}</span>
              </span>
            </a>
            <p
              v-if="user.user.status"
              class="flex items-center gap-1.5 text-xs"
            >
              <Smile class="size-3.5 shrink-0 text-muted-foreground" />
              {{ user.user.status }}
            </p>
            <p
              v-if="user.user.bio"
              class="line-clamp-3 text-xs whitespace-pre-line text-muted-foreground"
            >
              {{ user.user.bio }}
            </p>
            <p
              v-if="user.user.work"
              class="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Briefcase class="size-3.5 shrink-0" />
              {{ user.user.work }}
            </p>
            <p
              v-if="user.user.location"
              class="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <MapPin class="size-3.5 shrink-0" />
              {{ user.user.location }}
            </p>
          </div>
        </template>
        <template v-else>
          <div
            v-if="!item?.item"
            class="flex items-center gap-2 text-muted-foreground"
          >
            <template v-if="item">
              {{ forgeItemReference(shown.provider, shown.kind, shown.number) }}: {{ item.error ?? "not found on the forge" }}
            </template>
            <template v-else>
              <LoaderCircle class="size-4 animate-spin" />
              Reading {{ forgeItemReference(shown.provider, shown.kind, shown.number) }}
            </template>
          </div>
          <div
            v-else
            class="space-y-2"
          >
            <p class="flex items-center gap-1.5 text-xs text-muted-foreground">
              <component
                :is="itemIcon.icon"
                v-if="itemIcon"
                class="size-4"
                :class="itemIcon.class"
              />
              {{ forgeItemReference(shown.provider, shown.kind, shown.number) }}
              <span v-if="item.item.author">· {{ item.item.author.name }}</span>
            </p>
            <p class="font-semibold">
              {{ item.item.title }}
            </p>
            <div
              v-if="item.item.labels.length"
              class="flex flex-wrap gap-1"
            >
              <ForgeLabelBadge
                v-for="label in item.item.labels"
                :key="label.name"
                :label="label"
              />
            </div>
          </div>
        </template>
        <p
          v-if="shown.note"
          class="mt-2 border-t pt-2 text-xs text-muted-foreground"
        >
          {{ shown.note }}
        </p>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

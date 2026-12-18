<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { Briefcase, LoaderCircle, MapPin, Smile } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot } from 'reka-ui'
import type { ForgeKind } from '@appsys-sas/devtool-shared'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { forgeItemReference, forgeLink, forgeReferenceIcon } from '@/lib/forge'
import forgeListsStore from '@/stores/forge-lists'
import gitStore from '@/stores/git'

const props = defineProps<{
  /** The element whose links and names show a card when the pointer rests on them. */
  root: HTMLElement | null
  /** The integration of the item shown. */
  forgeKey: string
  /** What the item shown is. */
  kind: ForgeKind
  /** The name of the forge. */
  provider: string | null
  /** The address of the repository on the forge, which its links are relative to. */
  baseUrl: string
}>()

/** How long the pointer rests on a name or a link before its card shows, in milliseconds. */
const OPEN_DELAY_MS = 400
/** How long a card stays once the pointer left it and its name, in milliseconds. */
const CLOSE_DELAY_MS = 200

/** What a card shows: a person, or an item of the repository. */
type Shown = { type: 'user', username: string } | { type: 'item', key: string, kind: ForgeKind, number: number }

const anchor = shallowRef<HTMLElement | null>(null)
const shown = shallowRef<Shown | null>(null)
const open = ref(false)
let openTimer: ReturnType<typeof setTimeout> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Gives the integration listing the items of a kind of the repository of the item shown.
 * @param kind The kind.
 * @returns The integration, null when the repository lists none of that kind.
 */
function keyOf (kind: ForgeKind): string | null {
  if (kind === props.kind) {
    return props.forgeKey
  }
  return gitStore.repositoryShowing(props.forgeKey)?.integrations.find(entry => entry.integration.type === kind)?.key ?? null
}

/**
 * Tells what a card shows for an element: the person a name or a mention is, or the item of the repository a link
 * leads to.
 * @param element The element under the pointer.
 * @returns The element the card is placed against and what it shows, null for none.
 */
function shownFor (element: Element): { element: HTMLElement, shown: Shown } | null {
  const named = element.closest<HTMLElement>('[data-forge-user]')
  if (named?.dataset.forgeUser) {
    return { element: named, shown: { type: 'user', username: named.dataset.forgeUser } }
  }
  const link = element.closest('a')
  if (!link || !props.root?.contains(link)) {
    return null
  }
  if (link.matches('[data-reference-type="user"], [data-hovercard-type="user"]')) {
    const username = decodeURIComponent(new URL(link.href).pathname.split('/').filter(Boolean).at(-1) ?? '')
    return username ? { element: link, shown: { type: 'user', username } } : null
  }
  const found = forgeLink(link.href, props.baseUrl)
  const key = found?.type === 'item' ? keyOf(found.kind) : null
  return found?.type === 'item' && key ? { element: link, shown: { type: 'item', key, kind: found.kind, number: found.number } } : null
}

/**
 * Keeps the card open, the pointer back on it.
 */
function keepOpen (): void {
  clearTimeout(closeTimer)
}

/**
 * Closes the card after a moment, unless the pointer comes back.
 */
function closeLater (): void {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    open.value = false
  }, CLOSE_DELAY_MS)
}

useEventListener(() => props.root, 'pointerover', (event: PointerEvent) => {
  const found = event.target instanceof Element ? shownFor(event.target) : null
  if (!found) {
    return
  }
  clearTimeout(closeTimer)
  if (open.value && found.element === anchor.value) {
    return
  }
  clearTimeout(openTimer)
  openTimer = setTimeout(() => {
    anchor.value = found.element
    shown.value = found.shown
    open.value = true
  }, OPEN_DELAY_MS)
})

useEventListener(() => props.root, 'pointerout', (event: PointerEvent) => {
  const from = event.target instanceof Element ? shownFor(event.target) : null
  if (from && !(event.relatedTarget instanceof Node && from.element.contains(event.relatedTarget))) {
    closeLater()
  }
})

onBeforeUnmount(() => {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
})

watch(shown, value => {
  if (value?.type === 'user') {
    forgeListsStore.readUser(props.forgeKey, value.username)
  } else if (value && !forgeListsStore.itemOf(value.key, value.number)?.item) {
    forgeListsStore.readItem(value.key, value.number)
  }
})

const user = computed(() => (shown.value?.type === 'user' ? forgeListsStore.userOf(props.forgeKey, shown.value.username) : null))
const item = computed(() => {
  const value = shown.value
  return value?.type === 'item' ? forgeListsStore.itemOf(value.key, value.number) : null
})
const itemIcon = computed(() => {
  const value = shown.value
  return value?.type === 'item' && item.value?.item ? forgeReferenceIcon(value.kind, item.value.item.state) : null
})
</script>

<template>
  <PopoverRoot :open="open">
    <PopoverPortal>
      <PopoverContent
        v-if="anchor && shown"
        :reference="anchor"
        side="bottom"
        align="start"
        :side-offset="6"
        :collision-padding="8"
        class="z-50 w-80 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md"
        @open-auto-focus.prevent
        @close-auto-focus.prevent
        @pointerenter="keepOpen"
        @pointerleave="closeLater"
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
            {{ user.error ?? `The forge knows no @${shown.username}` }}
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
            <template v-if="item?.error">
              {{ item.error }}
            </template>
            <template v-else>
              <LoaderCircle class="size-4 animate-spin" />
              Reading {{ forgeItemReference(provider, shown.kind, shown.number) }}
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
              {{ forgeItemReference(provider, shown.kind, shown.number) }}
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
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

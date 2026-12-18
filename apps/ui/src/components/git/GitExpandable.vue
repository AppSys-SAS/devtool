<script lang="ts">
import type { InjectionKey, Ref } from 'vue'

/** What a diff inside an area that can be enlarged reads and changes. */
export interface GitExpandableContext {
  /** Whether the area fills the window. */
  expanded: Ref<boolean>
  /** Whether the columns next to the diff are hidden while the area fills the window, null when it has none. */
  sideHidden: Ref<boolean> | null
}

/** Gives the diffs of an area that can be enlarged its state. */
export const GIT_EXPANDABLE: InjectionKey<GitExpandableContext> = Symbol('git-expandable')

/** The element the areas that can be enlarged fill in place of the window, such as the content of a dialog holding them. */
export const GIT_EXPANDABLE_LAYER: InjectionKey<Readonly<Ref<HTMLElement | null>>> = Symbol('git-expandable-layer')
</script>

<script setup lang="ts">
import { inject, onDeactivated, provide } from 'vue'
import { useEventListener } from '@vueuse/core'
import { FocusScope } from 'reka-ui'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  /** Names the area once it fills the window. */
  title: string
  /** Whether columns sit next to the diff, which may then be hidden. */
  side?: boolean
  /** Whether the area stays where it is, as inside a dialog already filling the window; read once. */
  fixed?: boolean
}>()

/** Whether the area fills the window. */
const expanded = defineModel<boolean>('expanded', { default: false })
/** Whether the columns next to the diff are hidden while the area fills the window. */
const sideHidden = defineModel<boolean>('sideHidden', { default: false })
/** The element the area fills when enlarged, null for the window. */
const layer = inject(GIT_EXPANDABLE_LAYER, null)

if (!props.fixed) {
  provide(GIT_EXPANDABLE, { expanded, sideHidden: props.side ? sideHidden : null })
}

useEventListener(document, 'keydown', event => {
  if (expanded.value && event.key === 'Escape') {
    event.preventDefault()
    expanded.value = false
  }
})
onDeactivated(() => {
  expanded.value = false
})
</script>

<template>
  <Teleport
    :to="layer ?? 'body'"
    :disabled="!expanded"
  >
    <div
      v-if="expanded"
      class="fixed inset-0 z-40 bg-black/50"
      aria-hidden="true"
      @click="expanded = false"
    />
    <FocusScope
      as-child
      :trapped="expanded"
      :loop="expanded"
      @mount-auto-focus="event => expanded || event.preventDefault()"
      @unmount-auto-focus="event => expanded || event.preventDefault()"
    >
      <div
        v-bind="expanded ? {} : $attrs"
        :class="expanded ? 'fixed inset-6 z-40 flex flex-col rounded-lg bg-background shadow-lg' : 'flex min-h-0 flex-col'"
        :role="expanded ? 'dialog' : undefined"
        :aria-modal="expanded ? 'true' : undefined"
        :aria-label="expanded ? title : undefined"
      >
        <slot />
      </div>
    </FocusScope>
  </Teleport>
</template>

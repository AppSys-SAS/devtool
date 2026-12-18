<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { ForgeReaction } from '@appsys-sas/devtool-shared'
import ForgeReactionPicker from '@/components/forge/ForgeReactionPicker.vue'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'

const props = defineProps<{
  /** The reactions given. */
  reactions: ForgeReaction[]
  /** What the reactions are given to: a comment or the item, as the forge identifies it. */
  subjectId: string
  /** Whether the person may give a reaction or take one back. */
  allowed: boolean
  /** Whether thumbs up and down are shown even when nobody gave them, with the picker, as under a description. */
  full?: boolean
}>()

/** The reactions shown even when nobody gave them, by their name on each forge. */
const DEFAULTS: Record<string, ForgeReaction[]> = {
  github: [
    { name: 'THUMBS_UP', emoji: String.fromCodePoint(0x1f44d), count: 0, mine: false },
    { name: 'THUMBS_DOWN', emoji: String.fromCodePoint(0x1f44e), count: 0, mine: false }
  ],
  gitlab: [
    { name: 'thumbsup', emoji: String.fromCodePoint(0x1f44d), count: 0, mine: false },
    { name: 'thumbsdown', emoji: String.fromCodePoint(0x1f44e), count: 0, mine: false }
  ]
}

const context = inject(FORGE_ITEM_CONTEXT, null)
const busy = ref(false)
const error = ref<string | null>(null)

const shown = computed(() => {
  const defaults = props.full ? (DEFAULTS[context?.provider ?? ''] ?? []).filter(reaction => !props.reactions.some(given => given.name === reaction.name)) : []
  return [...defaults, ...props.reactions]
})

/**
 * Gives a reaction, or takes it back.
 * @param name The name of the reaction for the forge.
 * @param add Whether the reaction is given rather than taken back.
 */
async function react (name: string, add: boolean): Promise<void> {
  if (!context || busy.value || !props.allowed) {
    return
  }
  busy.value = true
  error.value = await context.act({ type: 'react', subjectId: props.subjectId, name, add })
  busy.value = false
}

defineExpose({ react })
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-1.5"
    :class="!shown.length && !full && !error && 'hidden'"
  >
    <button
      v-for="reaction in shown"
      :key="reaction.name"
      type="button"
      class="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums transition-colors hover:bg-accent disabled:opacity-60"
      :class="reaction.mine && 'border-primary/50 bg-primary/10'"
      :title="reaction.mine ? `Take back ${reaction.name}` : `React with ${reaction.name}`"
      :disabled="!context || busy || !allowed"
      @click="react(reaction.name, !reaction.mine)"
    >
      {{ reaction.emoji }} {{ reaction.count }}
    </button>
    <ForgeReactionPicker
      v-if="full && context && allowed"
      :reactions="reactions"
      button-class="size-6 rounded-full border"
      @pick="react"
    />
    <p
      v-if="error"
      class="w-full text-xs text-destructive"
    >
      {{ error }}
    </p>
  </div>
</template>

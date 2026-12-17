<script setup lang="ts">
import { computed, inject } from 'vue'
import { SmilePlus } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import type { ForgeReaction } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'

const props = defineProps<{
  /** The reactions given already, telling which ones the person gave. */
  reactions: ForgeReaction[]
  /** The classes of the button opening the picker. */
  buttonClass?: string
}>()

const emit = defineEmits<{
  /** A reaction was picked: given when the person had not given it, taken back otherwise. */
  pick: [name: string, add: boolean]
}>()

/** The reactions offered, by their name on each forge, with their emoji. */
const REACTIONS: Record<string, { name: string, emoji: string }[]> = {
  github: [
    { name: 'THUMBS_UP', emoji: String.fromCodePoint(0x1f44d) },
    { name: 'THUMBS_DOWN', emoji: String.fromCodePoint(0x1f44e) },
    { name: 'LAUGH', emoji: String.fromCodePoint(0x1f604) },
    { name: 'HOORAY', emoji: String.fromCodePoint(0x1f389) },
    { name: 'CONFUSED', emoji: String.fromCodePoint(0x1f615) },
    { name: 'HEART', emoji: String.fromCodePoint(0x2764, 0xfe0f) },
    { name: 'ROCKET', emoji: String.fromCodePoint(0x1f680) },
    { name: 'EYES', emoji: String.fromCodePoint(0x1f440) }
  ],
  gitlab: [
    { name: 'thumbsup', emoji: String.fromCodePoint(0x1f44d) },
    { name: 'thumbsdown', emoji: String.fromCodePoint(0x1f44e) },
    { name: 'smile', emoji: String.fromCodePoint(0x1f604) },
    { name: 'tada', emoji: String.fromCodePoint(0x1f389) },
    { name: 'confused', emoji: String.fromCodePoint(0x1f615) },
    { name: 'heart', emoji: String.fromCodePoint(0x2764, 0xfe0f) },
    { name: 'rocket', emoji: String.fromCodePoint(0x1f680) },
    { name: 'eyes', emoji: String.fromCodePoint(0x1f440) }
  ]
}

const context = inject(FORGE_ITEM_CONTEXT, null)
const offered = computed(() => REACTIONS[context?.provider ?? ''] ?? [])
</script>

<template>
  <PopoverRoot v-if="offered.length">
    <PopoverTrigger as-child>
      <Button
        size="icon"
        variant="ghost"
        :class="buttonClass ?? 'size-6'"
        title="Add a reaction"
        aria-label="Add a reaction"
      >
        <SmilePlus class="size-3.5" />
      </Button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex gap-1 rounded-md border bg-popover p-1 shadow-md"
      >
        <button
          v-for="reaction in offered"
          :key="reaction.name"
          type="button"
          class="rounded-sm px-1.5 py-0.5 text-base hover:bg-accent"
          :class="props.reactions.some(given => given.name === reaction.name && given.mine) && 'bg-primary/10'"
          :title="reaction.name"
          @click="emit('pick', reaction.name, !props.reactions.some(given => given.name === reaction.name && given.mine))"
        >
          {{ reaction.emoji }}
        </button>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

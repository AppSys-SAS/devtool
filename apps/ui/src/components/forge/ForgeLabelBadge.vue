<script setup lang="ts">
import { computed } from 'vue'
import type { ForgeLabel } from '@appsys-sas/devtool-shared'
import { replaceEmojiShortcodes } from '@/lib/emoji'
import { forgeLabelColors, forgeLabelScope } from '@/lib/forge'

const props = defineProps<{
  label: ForgeLabel
}>()

const name = computed(() => replaceEmojiShortcodes(props.label.name))
const scoped = computed(() => forgeLabelScope(name.value))
const colors = computed(() => forgeLabelColors(props.label.color))
</script>

<template>
  <span
    class="inline-flex max-w-56 shrink-0 items-stretch overflow-hidden rounded-full border text-[11px] leading-4 font-medium"
    :style="colors ? { borderColor: colors.background } : undefined"
    :title="label.name"
  >
    <span
      class="truncate px-1.5"
      :class="!colors && 'bg-muted text-foreground'"
      :style="colors ?? undefined"
    >{{ scoped?.scope ?? name }}</span>
    <span
      v-if="scoped"
      class="truncate bg-card px-1.5 text-foreground"
    >{{ scoped.value }}</span>
  </span>
</template>

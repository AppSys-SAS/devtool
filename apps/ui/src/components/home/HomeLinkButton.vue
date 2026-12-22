<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { Icon } from '@iconify/vue'
import type { HomeLinkTarget } from '@/lib/home'
import { cn } from '@/lib/utils'

const { link } = defineProps<{
  link: HomeLinkTarget
}>()

const shortcut = computed(() => link.shortcut)
const status = computed(() => shortcut.value.command?.stream()?.status ?? null)
const running = computed(() => status.value === 'RUNNING')

/** The element of the button with what it does: a link, or the start of a command, whose page is shown when it runs. */
const target = computed(() => {
  const { command, route, open } = shortcut.value
  if (command) {
    return { is: 'button', props: { type: 'button', onClick: running.value ? open : command.start } }
  }
  return route ? { is: RouterLink, props: { to: route } } : { is: 'a', props: { href: link.url, target: '_blank', rel: 'noopener' } }
})
</script>

<template>
  <component
    :is="target.is"
    v-bind="target.props"
    class="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm transition-colors hover:bg-accent/60"
    :title="shortcut.command && !running ? `Run ${link.title}` : link.title"
  >
    <Icon
      :icon="shortcut.icon"
      class="size-4 shrink-0"
    />
    <span class="truncate">{{ shortcut.name }}</span>
    <span
      v-if="running || status === 'ERROR'"
      :class="cn('size-2 shrink-0 rounded-full', running ? 'bg-valid' : 'bg-destructive')"
      role="img"
      :aria-label="running ? 'Running' : 'Failed'"
    />
  </component>
</template>

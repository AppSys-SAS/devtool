<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink } from '@lucide/vue'
import type { AgentDefinition, ForgeAgentAction, ForgeEntry } from '@appsys-sas/devtool-shared'
import { forgeCriteriaKeep } from '@appsys-sas/devtool-shared'
import AgentButton from '@/components/agents/AgentButton.vue'
import { Button } from '@/components/ui/button'

const props = defineProps<{
  /** The item. */
  entry: ForgeEntry
  /** The name of the forge, in the title of its link. */
  forge: string
  /** What agents may do with the items of the integration, offered on those matching their conditions. */
  actions: ForgeAgentAction[]
  /** Whether the buttons of the agents show their icon alone. */
  compact: boolean
}>()

const emit = defineEmits<{
  start: [action: ForgeAgentAction, agent: AgentDefinition]
}>()

const offered = computed(() => props.actions.filter(action => forgeCriteriaKeep(action.criteria, props.entry)))
</script>

<template>
  <div class="flex shrink-0 items-center gap-1">
    <Button
      as-child
      size="icon"
      variant="ghost"
      class="size-7"
    >
      <a
        :href="entry.item.url"
        target="_blank"
        rel="noopener"
        :title="`Open on ${forge}`"
      >
        <ExternalLink class="size-3.5" />
      </a>
    </Button>
    <AgentButton
      v-for="action in offered"
      :key="action.slug"
      :label="action.name"
      :icon="action.icon"
      :compact="compact"
      @start="emit('start', action, $event)"
    />
  </div>
</template>

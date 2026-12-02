<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { RouterLink } from 'vue-router'
import type { IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { hasIntegrationPage, integrationRoute } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'

withDefaults(defineProps<{
  integration: IntegrationDefinition
  /** The project declaring it, or holding the directory declaring it, if any. */
  projectSlug?: string
  /** The directory declaring it, if any. */
  directorySlug?: string
  /** Whether the link draws its own frame, false in a list that frames its rows. */
  framed?: boolean
}>(), {
  projectSlug: undefined,
  directorySlug: undefined,
  framed: true
})
</script>

<template>
  <component
    :is="hasIntegrationPage(integration) ? RouterLink : 'a'"
    v-bind="hasIntegrationPage(integration) ? { to: integrationRoute(integration, projectSlug, directorySlug) } : { href: integration.url, target: '_blank', rel: 'noopener' }"
    :class="cn('flex w-full items-start gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60', framed && 'rounded-md border bg-card')"
  >
    <Icon
      :icon="integration.icon"
      class="mt-0.5 size-4 shrink-0"
    />
    <span class="min-w-0 flex-1">
      <strong class="block truncate">{{ integration.name }}</strong>
      <span class="block truncate text-xs text-muted-foreground">{{ integration.url }}</span>
    </span>
  </component>
</template>

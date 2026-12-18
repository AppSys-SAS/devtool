<script setup lang="ts">
import { ExternalLink } from '@lucide/vue'
import type { ForgeSecurityFinding } from '@appsys-sas/devtool-shared'
import { Badge } from '@/components/ui/badge'
import { FORGE_SEVERITIES } from '@/lib/forge'

const emit = defineEmits<{
  /** Asks for the file the finding is in to be shown in the devtool. */
  open: [path: string]
}>()

defineProps<{
  /** The finding. */
  finding: ForgeSecurityFinding
  /** The words of the badge at the end of its row, such as `New` or `Dismissed`, none when null. */
  badge: string | null
  /** The name of the scan that found it, shown before its location, none when null. */
  scan?: string | null
}>()
</script>

<template>
  <details class="border-t first:border-t-0">
    <summary class="flex cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm hover:bg-accent/40">
      <Badge
        variant="outline"
        class="w-16 shrink-0 justify-center text-[11px]"
        :class="FORGE_SEVERITIES[finding.severity].class"
      >
        {{ FORGE_SEVERITIES[finding.severity].label }}
      </Badge>
      <span class="min-w-0 flex-1 truncate">{{ finding.title }}</span>
      <span
        v-if="finding.location || scan"
        class="hidden max-w-[40%] truncate text-xs text-muted-foreground @xl/reports:inline"
      >{{ [scan, finding.location].filter(Boolean).join(" · ") }}</span>
      <Badge
        v-if="badge"
        variant="outline"
        class="shrink-0 text-[11px]"
      >
        {{ badge }}
      </Badge>
    </summary>
    <div class="space-y-2 px-4 pt-1 pb-3 pl-22 text-sm">
      <p
        v-if="finding.location"
        class="flex items-center gap-1.5 text-xs"
      >
        <span class="text-muted-foreground">Location:</span>
        <button
          v-if="finding.file"
          type="button"
          class="min-w-0 truncate text-left text-primary hover:underline"
          @click="emit('open', finding.file)"
        >
          {{ finding.location }}
        </button>
        <span
          v-else
          class="min-w-0 truncate"
        >{{ finding.location }}</span>
        <a
          v-if="finding.url"
          :href="finding.url"
          target="_blank"
          rel="noopener noreferrer"
          class="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Open on the forge"
        ><ExternalLink class="size-3" /></a>
      </p>
      <p
        v-if="finding.scanner"
        class="text-xs"
      >
        <span class="text-muted-foreground">Scanner:</span> {{ finding.scanner }}
      </p>
      <p
        v-if="finding.identifiers.length"
        class="flex flex-wrap gap-x-2 text-xs"
      >
        <span class="text-muted-foreground">Identifiers:</span>
        <template
          v-for="identifier in finding.identifiers"
          :key="identifier.name"
        >
          <a
            v-if="identifier.url"
            :href="identifier.url"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary hover:underline"
          >{{ identifier.name }}</a>
          <span v-else>{{ identifier.name }}</span>
        </template>
      </p>
      <p
        v-if="finding.description"
        class="text-xs whitespace-pre-wrap text-muted-foreground"
      >
        {{ finding.description }}
      </p>
    </div>
  </details>
</template>

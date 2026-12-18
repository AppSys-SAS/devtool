<script setup lang="ts">
import { computed } from 'vue'
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { Check, ChevronDown, Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from '@lucide/vue'
import { ALERT_KINDS } from '@/lib/forge-rich'

const props = defineProps(nodeViewProps)

/** The title and icon of each kind of alert, as the forges show them. */
const KINDS: Record<typeof ALERT_KINDS[number], { title: string, icon: typeof Info }> = {
  NOTE: { title: 'Note', icon: Info },
  TIP: { title: 'Tip', icon: Lightbulb },
  IMPORTANT: { title: 'Important', icon: MessageSquareWarning },
  WARNING: { title: 'Warning', icon: TriangleAlert },
  CAUTION: { title: 'Caution', icon: OctagonAlert }
}

/** The kind of the alert, as its marker names it in capitals. */
const kind = computed(() => String(props.node.attrs.kind ?? 'NOTE').toUpperCase() as typeof ALERT_KINDS[number])
const shown = computed(() => KINDS[kind.value] ?? KINDS.NOTE)
</script>

<template>
  <NodeViewWrapper
    as="span"
    class="forge-rich-alert-kind"
    :data-alert-kind="kind"
    contenteditable="false"
  >
    <DropdownMenuRoot>
      <DropdownMenuTrigger as-child>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-sm font-semibold hover:bg-accent"
          aria-label="Kind of alert"
          @mousedown.prevent
        >
          {{ shown.title }}
          <ChevronDown class="size-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          align="start"
          :side-offset="4"
          class="z-50 min-w-40 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
          @close-auto-focus.prevent
        >
          <DropdownMenuItem
            v-for="choice in ALERT_KINDS"
            :key="choice"
            class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1 outline-none data-highlighted:bg-accent"
            @select="updateAttributes({ kind: choice })"
          >
            <Check
              class="size-3.5 shrink-0"
              :class="kind !== choice && 'invisible'"
            />
            <component
              :is="KINDS[choice].icon"
              class="size-3.5 shrink-0"
              :style="{ color: `var(--alert-${choice.toLowerCase()})` }"
            />
            {{ KINDS[choice].title }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
  </NodeViewWrapper>
</template>

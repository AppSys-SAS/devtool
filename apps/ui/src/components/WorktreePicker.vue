<script setup lang="ts">
import { Check, ChevronDown, GitBranch } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import { cn } from '@/lib/utils'

/** A worktree offered by the picker. */
export interface WorktreeChoice {
  name: string
  /** Shown on hover, such as its branch and folder. */
  title?: string
  /** Whether a command runs in it. */
  running?: boolean
  /** Shown after its name, such as how much it gives. */
  note?: string
}

const props = withDefaults(defineProps<{
  /** The worktree chosen, null for the folder of the section itself, undefined when several are at once. */
  current?: string | null
  /** The worktrees offered after the folder of the section itself. */
  worktrees: WorktreeChoice[]
  /** Shown after the folder of the section itself, as the note of a worktree. */
  baseNote?: string
  /** The choice marked as the default one, the worktree or null for the folder of the section itself; undefined for none. */
  fallback?: string | null
  /** Whether the trigger stands out, as when the choice is not the usual one. */
  highlighted?: boolean
  /** Whether a dot on the trigger tells something else runs. */
  dot?: boolean
  /** Names the picker for assistive technologies. */
  label: string
  /** Shown on hover of the trigger. */
  title?: string
  class?: string
}>(), { current: undefined, baseNote: undefined, fallback: undefined, highlighted: false, dot: false, title: undefined, class: undefined })

const emit = defineEmits<{
  choose: [worktree: string | null]
}>()

defineSlots<{
  /** Actions shown under the choices, after a separator. */
  actions?: () => unknown
}>()

const ITEM = 'relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

/**
 * Tells whether a choice is the one marked as the default.
 * @param worktree The worktree, null for the folder of the section itself.
 * @returns True when the picker marks it.
 */
function isFallback (worktree: string | null): boolean {
  return props.fallback !== undefined && props.fallback === worktree
}
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        :class="cn(
          'relative flex h-5 max-w-28 min-w-0 shrink-0 items-center gap-1 rounded px-1 text-[11px] font-medium normal-case tracking-normal text-muted-foreground hover:bg-accent hover:text-foreground',
          highlighted && 'text-primary',
          props.class,
        )"
        :title="title"
        :aria-label="label"
        @click.stop.prevent
      >
        <GitBranch class="size-3 shrink-0" />
        <span class="truncate">{{ current === undefined ? 'mixed' : current ?? 'base' }}</span>
        <ChevronDown class="size-3 shrink-0" />
        <span
          v-if="dot"
          class="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-valid"
          title="Something else of the repository runs"
        />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 max-h-(--reka-dropdown-menu-content-available-height) max-w-80 min-w-56 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <DropdownMenuItem
          :class="ITEM"
          title="The folder of the section itself"
          @select="emit('choose', null)"
        >
          <Check
            v-if="current === null"
            class="absolute left-2 size-3.5"
          />
          <span class="min-w-0 flex-1 truncate">base</span>
          <span
            v-if="isFallback(null)"
            class="shrink-0 text-xs text-muted-foreground"
          >default</span>
          <span
            v-if="baseNote"
            class="shrink-0 text-xs text-muted-foreground tabular-nums"
          >{{ baseNote }}</span>
</DropdownMenuItem>
        <DropdownMenuItem
          v-for="worktree in worktrees"
          :key="worktree.name"
          :class="ITEM"
          :title="worktree.title"
          @select="emit('choose', worktree.name)"
        >
          <Check
            v-if="current === worktree.name"
            class="absolute left-2 size-3.5"
          />
          <span class="min-w-0 flex-1 truncate">{{ worktree.name }}</span>
          <span
            v-if="isFallback(worktree.name)"
            class="shrink-0 text-xs text-muted-foreground"
          >default</span>
          <span
            v-if="worktree.note"
            class="shrink-0 text-xs text-muted-foreground tabular-nums"
          >{{ worktree.note }}</span>
          <span
            v-if="worktree.running"
            class="size-2 shrink-0 rounded-full bg-valid"
            title="A command runs in it"
          />
        </DropdownMenuItem>
        <template v-if="$slots.actions">
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <slot name="actions" />
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

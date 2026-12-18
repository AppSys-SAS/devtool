<script setup lang="ts">
import { computed, inject } from 'vue'
import { Bell, BellOff, Check, Copy, EllipsisVertical, GitBranch, Link, ListTodo, Lock, LockOpen } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import type { ForgeAction, ForgeEntry, ForgeItemDetail } from '@appsys-sas/devtool-shared'
import { Button } from '@/components/ui/button'
import { forgeItemReference } from '@/lib/forge'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'

const props = defineProps<{
  entry: ForgeEntry
  /** What the page of the item shows, null before it is read. */
  detail: ForgeItemDetail | null
}>()

const emit = defineEmits<{
  /** Something failed, with why. */
  error: [message: string]
}>()

/** An entry of the menu: what it shows and what it does. */
interface Entry {
  label: string
  icon: typeof Copy
  run: () => Promise<string | null>
}

/** The class of the entries of the menu. */
const ITEM = 'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent'

const context = inject(FORGE_ITEM_CONTEXT, null)

/**
 * Copies a text to the clipboard.
 * @param text The text.
 * @returns Why it could not be copied, null once copied.
 */
async function copy (text: string): Promise<string | null> {
  try {
    await navigator.clipboard.writeText(text)
    return null
  } catch (error) {
    return `Could not copy: ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * Does something to the item.
 * @param action What is done.
 * @returns Why the forge refused it, null once done.
 */
function act (action: ForgeAction): Promise<string | null> {
  return context ? context.act(action) : Promise.resolve('Nothing can be done here')
}

/**
 * Locks the discussion of the item once the person confirms it.
 * @returns Why the forge refused it, null once done or when the person did not confirm.
 */
async function lock (): Promise<string | null> {
  const confirmed = await context?.confirm({
    title: 'Lock the discussion?',
    body: 'Only the people allowed to manage the item can comment on it then; it can be unlocked.',
    confirmLabel: 'Lock the discussion'
  })
  return confirmed ? act({ type: 'lock', locked: true }) : null
}

/** The entries of the menu, by group. */
const groups = computed((): Entry[][] => {
  const { entry, detail } = props
  const reference = forgeItemReference(context?.provider, entry.kind, entry.item.number)
  const copies: Entry[] = [
    { label: `Copy the reference ${reference}`, icon: Copy, run: () => copy(reference) },
    { label: 'Copy the link', icon: Link, run: () => copy(entry.item.url) }
  ]
  if (entry.kind === 'pullRequests') {
    const branch = entry.item.branch
    copies.push({ label: 'Copy the source branch name', icon: GitBranch, run: () => copy(branch) })
  }
  const follow: Entry[] = []
  if (detail && detail.subscribed !== null) {
    follow.push(detail.subscribed
      ? { label: 'Turn notifications off', icon: BellOff, run: () => act({ type: 'subscribe', subscribed: false }) }
      : { label: 'Turn notifications on', icon: Bell, run: () => act({ type: 'subscribe', subscribed: true }) })
  }
  if (detail && detail.todo !== undefined) {
    const todo = detail.todo
    follow.push(todo
      ? { label: 'Mark the to-do item as done', icon: Check, run: () => act({ type: 'todo', done: todo }) }
      : { label: 'Add a to-do item', icon: ListTodo, run: () => act({ type: 'todo', done: null }) })
  }
  if (detail?.permissions.lock) {
    follow.push(detail.locked
      ? { label: 'Unlock the discussion', icon: LockOpen, run: () => act({ type: 'lock', locked: false }) }
      : { label: 'Lock the discussion', icon: Lock, run: lock })
  }
  return [copies, follow].filter(group => group.length)
})

/**
 * Runs an entry of the menu, telling why it failed.
 * @param entry The entry.
 */
async function run (entry: Entry): Promise<void> {
  const failed = await entry.run()
  if (failed) {
    emit('error', failed)
  }
}
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <Button
        size="icon"
        variant="outline"
        class="size-8"
        title="More actions"
        aria-label="More actions"
      >
        <EllipsisVertical class="size-4" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 min-w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <template
          v-for="(group, index) in groups"
          :key="index"
        >
          <DropdownMenuSeparator
            v-if="index"
            class="my-1 h-px bg-border"
          />
          <DropdownMenuItem
            v-for="choice in group"
            :key="choice.label"
            :class="ITEM"
            @select="run(choice)"
          >
            <component
              :is="choice.icon"
              class="size-4 text-muted-foreground"
            />
            {{ choice.label }}
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

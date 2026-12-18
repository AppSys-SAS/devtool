<script setup lang="ts">
import { computed } from 'vue'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { X } from '@lucide/vue'
import { DialogPortal } from '@/components/ui/dialog'
import type { PageShortcut } from '@/lib/page-shortcuts'

const props = defineProps<{
  /** The shortcuts of the page, listed by part. */
  shortcuts: readonly Pick<PageShortcut, 'keys' | 'label' | 'group'>[]
}>()

const open = defineModel<boolean>('open', { required: true })

/** The parts of the help, each with its shortcuts, in the order they first come. */
const groups = computed(() => {
  const found = new Map<string, Pick<PageShortcut, 'keys' | 'label' | 'group'>[]>()
  for (const shortcut of props.shortcuts) {
    found.set(shortcut.group, [...(found.get(shortcut.group) ?? []), shortcut])
  }
  return [...found]
})

/**
 * Splits keys pressed one after the other as they are drawn: each key, Shift written out.
 * @param keys The keys, separated by spaces.
 * @returns The keys drawn.
 */
function drawn (keys: string): string[] {
  return keys.split(' ').map(key => (key.startsWith('shift+') ? `Shift ${key.slice(6).toUpperCase()}` : key))
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-xl"
      >
        <div class="flex items-center justify-between">
          <DialogTitle class="text-lg font-semibold">
            Keyboard shortcuts
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <div class="min-h-0 space-y-4 overflow-y-auto">
          <section
            v-for="[group, entries] in groups"
            :key="group"
          >
            <h3 class="mb-1.5 text-xs font-semibold text-muted-foreground">
              {{ group }}
            </h3>
            <div
              v-for="entry in entries"
              :key="entry.label"
              class="flex items-center justify-between gap-4 border-b py-1.5 text-sm last:border-b-0"
            >
              <span>{{ entry.label }}</span>
              <span class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                <template
                  v-for="(keys, index) in entry.keys"
                  :key="keys"
                >
                  <span v-if="index">or</span>
                  <template
                    v-for="(key, step) in drawn(keys)"
                    :key="step"
                  >
                    <span v-if="step">then</span>
                    <kbd class="rounded border bg-muted px-1.5 py-0.5 font-mono text-foreground">{{ key }}</kbd>
                  </template>
                </template>
              </span>
            </div>
          </section>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

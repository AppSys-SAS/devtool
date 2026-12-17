<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, RotateCcw } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
}>()

/** The emails of the authors whose commits are shown, none for every author. */
const chosen = defineModel<string[]>({ required: true })

const search = ref('')
const list = computed(() => gitStore.authors.value[props.repository] ?? null)

/**
 * Reads the authors again each time the list opens, those read before shown meanwhile, the search emptied.
 * @param open Whether the list opens.
 */
function opened (open: boolean): void {
  if (open) {
    search.value = ''
    wsStore.gitAuthorsRead(props.repository)
  }
}

/** The authors by email, the names an email committed under joined, the most frequent first. */
const byEmail = computed(() => {
  const found = new Map<string, { email: string, names: string[], commits: number }>()
  for (const entry of (list.value?.authors ?? []).filter(author => author.email !== '')) {
    const known = found.get(entry.email.toLowerCase())
    if (known) {
      known.commits += entry.commits
      if (!known.names.includes(entry.name)) {
        known.names.push(entry.name)
      }
    } else {
      found.set(entry.email.toLowerCase(), { email: entry.email, names: [entry.name], commits: entry.commits })
    }
  }
  return [...found.values()].sort((first, second) => second.commits - first.commits)
})

/** The authors offered, the one the repository commits as first, those matching the search only. */
const entries = computed(() => {
  const me = list.value?.me ?? null
  const all = [
    ...(me ? [{ email: me, label: 'Me', detail: me, names: me }] : []),
    ...byEmail.value.filter(entry => entry.email.toLowerCase() !== me?.toLowerCase()).map(entry => ({ email: entry.email, label: entry.names[0], detail: `${entry.email} · ${entry.commits}`, names: entry.names.join(', ') }))
  ]
  const text = search.value.trim().toLowerCase()
  return text ? all.filter(entry => `${entry.names} ${entry.email}`.toLowerCase().includes(text)) : all
})

/** The authors chosen, in a few words. */
const label = computed(() => {
  if (!chosen.value.length) {
    return 'Every author'
  }
  if (chosen.value.length > 1) {
    return `${chosen.value.length} authors`
  }
  const email = chosen.value[0]
  return email === list.value?.me ? 'Me' : byEmail.value.find(entry => entry.email === email)?.names[0] ?? email
})

/**
 * Shows the commits of an author too, or no longer.
 * @param email The email of the author.
 */
function toggle (email: string): void {
  chosen.value = chosen.value.includes(email) ? chosen.value.filter(entry => entry !== email) : [...chosen.value, email]
}
</script>

<template>
  <PopoverRoot @update:open="opened">
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="cn('flex h-8 max-w-52 min-w-28 flex-1 basis-28 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-xs shadow-xs outline-none dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50', chosen.length && 'border-primary/50')"
        aria-label="Author"
        :title="label"
      >
        <span class="min-w-0 truncate">{{ label }}</span>
        <ChevronDown class="size-4 shrink-0 opacity-50" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex max-h-(--reka-popover-content-available-height) w-96 max-w-(--reka-popover-content-available-width) flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <div class="mb-1 flex shrink-0 items-center gap-0.5">
          <input
            v-model="search"
            class="h-7 min-w-0 flex-1 rounded-sm border bg-transparent px-2 text-sm outline-none"
            placeholder="Search authors"
            aria-label="Search authors"
          >
          <Button
            v-if="chosen.length"
            size="icon"
            variant="ghost"
            class="size-6 shrink-0"
            title="Show every author"
            aria-label="Show every author"
            @click="chosen = []"
          >
            <RotateCcw class="size-3.5" />
          </Button>
        </div>
        <LoadingRows
          v-if="!list"
          label="Reading the authors"
          icon
        />
        <div
          v-else-if="list.error"
          class="flex items-center gap-2 px-2 py-1.5 text-sm"
        >
          <span class="min-w-0 flex-1 text-destructive">{{ list.error }}</span>
          <Button
            size="sm"
            variant="outline"
            class="h-6 shrink-0 px-2 text-xs"
            @click="wsStore.gitAuthorsRead(repository)"
          >
            Retry
          </Button>
        </div>
        <p
          v-else-if="!entries.length"
          class="px-2 py-1.5 text-sm text-muted-foreground"
        >
          {{ search.trim() ? 'No author matches.' : 'No author.' }}
        </p>
        <div
          v-else
          class="min-h-0 overflow-y-auto"
          role="group"
          aria-label="Authors"
        >
          <button
            v-for="entry in entries"
            :key="entry.email"
            type="button"
            role="checkbox"
            :aria-checked="chosen.includes(entry.email)"
            :aria-label="`Choose ${entry.label}`"
            class="flex h-7 w-full items-center gap-2 rounded-sm px-1.5 text-left text-sm hover:bg-accent"
            :title="`${entry.names} <${entry.email}>`"
            @click="toggle(entry.email)"
          >
            <span :class="cn('flex size-3.5 shrink-0 items-center justify-center rounded-sm border border-input', chosen.includes(entry.email) && 'border-primary bg-primary text-primary-foreground')">
              <Check
                v-if="chosen.includes(entry.email)"
                class="size-3"
              />
            </span>
            <span class="shrink-0 truncate">{{ entry.label }}</span>
            <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ entry.detail }}</span>
          </button>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

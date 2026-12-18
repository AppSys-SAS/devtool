<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { Check, ChevronDown, RotateCcw } from '@lucide/vue'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import type { ForgeChoice, ForgeLabel, ForgeOptionField, ForgeUser } from '@appsys-sas/devtool-shared'
import ForgeLabelBadge from '@/components/forge/ForgeLabelBadge.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import LoadMore from '@/components/LoadMore.vue'
import { Button } from '@/components/ui/button'
import { CheckMark } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import forgeListsStore from '@/stores/forge-lists'

const props = defineProps<{
  /** The integration, `<section>[/<project>]/<slug>`. */
  integration: string
  /** What the forge suggests. */
  field: Exclude<ForgeOptionField, 'references'>
  /** What the filter is about, in its button and its search. */
  name: string
  /** The words of the button. */
  label: string
  /** Whether several values may be chosen together. */
  multiple?: boolean
  /** The username of the person, offered first among people, null when unknown. */
  me?: string | null
  /** Which edge of the button the menu lines up with, its start by default. */
  align?: 'start' | 'end'
  /** Whether its button takes the whole width given, as a field of a form. */
  block?: boolean
  /** People, labels and choices already known, drawn in full when chosen but not among the suggestions. */
  known?: (ForgeUser | ForgeLabel | ForgeChoice)[]
}>()

/** The usernames, label names or milestone titles chosen, none for any. */
const chosen = defineModel<string[]>({ required: true })

const emit = defineEmits<{
  /** The menu closed, with the values chosen then. */
  closed: [chosen: string[]]
}>()

const search = ref('')
const open = ref(false)
const suggestions = computed(() => forgeListsStore.optionsOf(props.integration, props.field))

/** A value offered, with what draws it. */
interface Entry {
  value: string
  user: ForgeUser | null
  label: ForgeLabel | null
  choice: ForgeChoice | null
}

/** The values offered: the person first, then those chosen the forge did not suggest, then the suggestions. */
const entries = computed((): Entry[] => {
  const found = suggestions.value
  const offered: Entry[] = !found ? [] : entriesOf(found)
  const me = props.field === 'users' && props.me && !search.value.trim() ? [{ value: props.me, user: null, label: null, choice: null }] : []
  const known = new Set([...me, ...offered].map(entry => entry.value))
  const missing = chosen.value.filter(value => !known.has(value)).map((value): Entry => {
    const found = props.known?.find(entry => ('username' in entry ? entry.username : 'id' in entry ? entry.id : entry.name) === value)
    return {
      value,
      user: found && 'username' in found ? found : null,
      label: found && 'color' in found ? found : null,
      choice: found && 'id' in found ? found : null
    }
  })
  const seen = new Set<string>()
  return [...me, ...missing, ...offered].filter(entry => !seen.has(entry.value) && seen.add(entry.value))
})

/**
 * Gives the values the forge suggested, each with what draws it.
 * @param found The suggestions.
 * @returns The values.
 */
function entriesOf (found: NonNullable<typeof suggestions.value>): Entry[] {
  switch (found.field) {
    case 'users':
      return found.options.map(user => ({ value: user.username, user, label: null, choice: null }))
    case 'labels':
      return found.options.map(label => ({ value: label.name, user: null, label, choice: null }))
    case 'milestones':
    case 'branches':
      return found.options.map(title => ({ value: title, user: null, label: null, choice: null }))
    case 'savedReplies':
      return []
    default:
      return found.options.map(choice => ({ value: choice.id, user: null, label: null, choice }))
  }
}

const read = useDebounceFn(() => forgeListsStore.readOptions(props.integration, props.field, search.value.trim()), 300)

watch(search, () => {
  if (open.value) {
    void read()
  }
})

/**
 * Asks the forge for its suggestions each time the menu opens, the search emptied, and tells what was chosen once it
 * closes.
 * @param value Whether the menu opens.
 */
function opened (value: boolean): void {
  open.value = value
  if (value) {
    search.value = ''
    forgeListsStore.readOptions(props.integration, props.field, '')
  } else {
    emit('closed', chosen.value)
  }
}

/**
 * Chooses a value, or no longer; a filter of one value closes once a value is chosen.
 * @param value The value.
 */
function toggle (value: string): void {
  if (props.multiple) {
    chosen.value = chosen.value.includes(value) ? chosen.value.filter(entry => entry !== value) : [...chosen.value, value]
    return
  }
  chosen.value = chosen.value.includes(value) ? [] : [value]
  opened(false)
}
</script>

<template>
  <PopoverRoot
    :open="open"
    @update:open="opened"
  >
    <PopoverTrigger as-child>
      <slot
        v-if="$slots.trigger"
        name="trigger"
      />
      <button
        v-else
        type="button"
        :class="cn('flex h-8 max-w-48 min-w-0 shrink items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs shadow-xs outline-none dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50', chosen.length && 'border-primary/50', block && 'w-full max-w-none justify-between')"
        :aria-label="name"
        :title="label"
      >
        <span class="min-w-0 truncate">{{ label }}</span>
        <ChevronDown class="size-3.5 shrink-0 opacity-50" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        :align="align ?? 'start'"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex max-h-(--reka-popover-content-available-height) w-72 max-w-(--reka-popover-content-available-width) flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <div class="mb-1 flex shrink-0 items-center gap-0.5">
          <input
            v-model="search"
            class="h-7 min-w-0 flex-1 rounded-sm border bg-transparent px-2 text-sm outline-none"
            :placeholder="`Search ${name.toLowerCase()}`"
            :aria-label="`Search ${name.toLowerCase()}`"
          >
          <Button
            v-if="chosen.length"
            size="icon"
            variant="ghost"
            class="size-6 shrink-0"
            :title="`Any ${name.toLowerCase()}`"
            :aria-label="`Any ${name.toLowerCase()}`"
            @click="chosen = []"
          >
            <RotateCcw class="size-3.5" />
          </Button>
        </div>
        <LoadingRows
          v-if="!suggestions && !entries.length"
          :label="`Reading the ${name.toLowerCase()}`"
          icon
        />
        <p
          v-else-if="suggestions?.error"
          class="px-2 py-1.5 text-sm text-destructive"
        >
          {{ suggestions.error }}
        </p>
        <p
          v-else-if="!entries.length"
          class="px-2 py-1.5 text-sm text-muted-foreground"
        >
          Nothing matches.
        </p>
        <div
          v-else
          class="min-h-0 overflow-x-hidden overflow-y-auto"
          role="listbox"
          :aria-label="name"
          :aria-multiselectable="multiple"
        >
          <button
            v-for="entry in entries"
            :key="entry.value"
            type="button"
            role="option"
            :aria-selected="chosen.includes(entry.value)"
            class="flex w-full min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            @click="toggle(entry.value)"
          >
            <CheckMark
              v-if="multiple"
              :checked="chosen.includes(entry.value)"
            />
            <Check
              v-else
              class="size-3.5 shrink-0"
              :class="chosen.includes(entry.value) ? 'opacity-100' : 'opacity-0'"
            />
            <template v-if="entry.user">
              <GitAuthorAvatar
                :name="entry.user.name"
                :email="entry.user.username"
                :url="entry.user.avatarUrl"
                :size="18"
              />
              <span
                class="min-w-0 truncate"
                :title="entry.user.name"
              >{{ entry.user.name }}</span>
              <span
                class="ml-auto max-w-[50%] min-w-0 shrink truncate text-xs text-muted-foreground"
                :title="`@${entry.user.username}`"
              >@{{ entry.user.username }}</span>
            </template>
            <ForgeLabelBadge
              v-else-if="entry.label"
              :label="entry.label"
            />
            <template v-else-if="entry.choice">
              <span
                class="min-w-0 truncate"
                :title="entry.choice.label"
              >{{ entry.choice.label }}</span>
              <span
                v-if="entry.choice.detail"
                class="ml-auto max-w-[50%] min-w-0 shrink truncate text-xs text-muted-foreground"
                :title="entry.choice.detail"
              >{{ entry.choice.detail }}</span>
            </template>
            <span
              v-else
              class="min-w-0 truncate"
            >{{ field === 'users' && entry.value === me ? `Me (@${me})` : field === 'users' ? `@${entry.value}` : entry.value }}</span>
          </button>
          <LoadMore
            :loading="forgeListsStore.readingOptions(integration, field)"
            :available="suggestions?.next !== null && suggestions?.next !== undefined"
            :count="entries.length"
            margin="0px 0px 80px 0px"
            @more="forgeListsStore.readMoreOptions(integration, field)"
          />
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

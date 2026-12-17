<script setup lang="ts">
import { computed } from 'vue'
import { Check, ChevronDown, EyeOff, Focus, RotateCcw, X } from '@lucide/vue'
import GitBranchPicker from '@/components/git/GitBranchPicker.vue'
import GitRefVisibilityToggle from '@/components/git/GitRefVisibilityToggle.vue'
import { Button } from '@/components/ui/button'
import { type GitRefKind, useGitRefVisibility } from '@/composables/useGitRefVisibility'
import { HEAD } from '@/lib/git'
import { cn } from '@/lib/utils'
import gitStore from '@/stores/git'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  /** The remotes of the repository, by name. */
  remotes: string[]
  /** The branch checked out in the main folder, empty when HEAD is detached. */
  head: string
}>()

/** Whether the history is of the branch checked out only, rather than of every reference not hidden. */
const headOnly = defineModel<boolean>('headOnly', { required: true })
/** Whether the merge commits are left out of the history. */
const noMerges = defineModel<boolean>('noMerges', { required: true })

const refs = useGitRefVisibility(() => props.repository)

/** The groups of references hidden or shown at once, each by the pattern hiding it. */
const groups = computed<{ kind: GitRefKind, pattern: string, label: string }[]>(() => [
  { kind: 'local', pattern: '*', label: 'Local branches' },
  ...props.remotes.map(remote => ({ kind: 'remote' as const, pattern: `${remote}/*`, label: `Branches of ${remote}` })),
  { kind: 'tag', pattern: '*', label: 'Tags' }
])

/** The references hidden one by one, and those shown alone, each with its kind. */
const listed = computed(() => {
  const { hidden, solo } = refs.visibility.value
  const entries = (names: typeof hidden, keep: (name: string) => boolean): { kind: GitRefKind, name: string }[] => (['local', 'remote', 'tag'] as const)
    .flatMap(kind => names[kind].filter(keep).map(name => ({ kind, name })))
  return {
    hidden: entries(hidden, name => name !== '*' && !name.endsWith('/*')),
    solo: entries(solo, () => true)
  }
})

/** The values the branch list marks: HEAD for the branch checked out, else the branches shown alone. */
const marked = computed(() => (headOnly.value ? [HEAD] : [...refs.visibility.value.solo.local, ...refs.visibility.value.solo.remote]))

/** The references shown alone the repository still holds, as the history shows them, all of them until its list is read. */
const presentSolo = computed(() => {
  const list = gitStore.branchLists.value[props.repository]
  if (!list) {
    return listed.value.solo
  }
  const present: Record<GitRefKind, Set<string>> = {
    local: new Set(list.local.map(branch => branch.name)),
    remote: new Set(list.remote.map(branch => branch.name)),
    tag: new Set(list.tags.map(tag => tag.name))
  }
  return listed.value.solo.filter(entry => present[entry.kind].has(entry.name))
})

/** What the history shows, in a few words. */
const label = computed(() => `${refsLabel.value}${noMerges.value ? ' · no merges' : ''}`)

/** The references the history shows, in a few words. */
const refsLabel = computed(() => {
  if (headOnly.value) {
    return 'Branch checked out'
  }
  const solo = presentSolo.value
  if (solo.length) {
    return solo.length === 1 ? solo[0].name : `${solo.length} ${solo.some(entry => entry.kind === 'tag') ? 'references' : 'branches'}`
  }
  const hidden = refs.hiddenCount.value
  return hidden ? `Every branch · ${hidden} hidden` : 'Every branch'
})

/**
 * Shows the history of the branch checked out, of every reference, or a branch alone, or no longer alone.
 * @param value `HEAD`, or a branch, local or of a remote.
 */
function choose (value: string): void {
  if (value === HEAD) {
    headOnly.value = !headOnly.value
    refs.leaveSolo()
    return
  }
  headOnly.value = false
  const kind = gitStore.branches.value[props.repository]?.local.includes(value) ? 'local' : 'remote'
  refs.setSolo(kind, value, !refs.isSolo(kind, value))
}

/**
 * Shows the history of every reference again, none hidden nor alone.
 */
function showEvery (): void {
  headOnly.value = false
  refs.leaveSolo()
  refs.showAll()
}

const ITEM_CLASS = 'relative flex w-full shrink-0 items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-left text-sm hover:bg-accent'
</script>

<template>
  <GitBranchPicker
    :repository="repository"
    :selected="marked"
    :head="head"
    :tabs="[{ value: 'alone', label: 'Alone', count: refs.soloCount.value }, { value: 'hidden', label: 'Hidden', count: refs.hiddenCount.value }]"
    @choose="choose"
  >
    <button
      type="button"
      :class="cn('flex h-8 max-w-52 min-w-28 flex-1 basis-28 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-xs shadow-xs outline-none dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50', (refs.hiddenCount.value || refs.soloCount.value || noMerges) && 'border-primary/50')"
      aria-label="Branches"
      :title="label"
    >
      <span class="min-w-0 truncate">{{ label }}</span>
      <ChevronDown class="size-4 shrink-0 opacity-50" />
    </button>
    <template #item="{ branch }">
      <GitRefVisibilityToggle
        :state="refs"
        :kind="gitStore.branches.value[repository]?.local.includes(branch) ? 'local' : 'remote'"
        :name="branch"
      />
    </template>
    <template #actions>
      <Button
        v-if="headOnly || refs.soloCount.value || refs.hiddenCount.value"
        size="icon"
        variant="ghost"
        class="size-6 shrink-0"
        title="Show every branch"
        aria-label="Show every branch"
        @click="showEvery"
      >
        <RotateCcw class="size-3.5" />
      </Button>
    </template>
    <template #before>
      <div
        role="group"
        aria-label="References shown"
        class="mb-1 border-b pb-1"
      >
        <button
          v-for="group in groups"
          :key="`${group.kind}:${group.pattern}`"
          type="button"
          role="menuitemcheckbox"
          :aria-checked="!refs.visibility.value.hidden[group.kind].includes(group.pattern)"
          :class="cn(ITEM_CLASS, 'text-muted-foreground hover:text-foreground')"
          @click="refs.setHidden(group.kind, group.pattern, !refs.visibility.value.hidden[group.kind].includes(group.pattern))"
        >
          <Check
            v-if="!refs.visibility.value.hidden[group.kind].includes(group.pattern)"
            class="absolute left-2 size-3.5"
          />
          {{ group.label }}
        </button>
        <button
          type="button"
          role="checkbox"
          :aria-checked="refs.visibility.value.own"
          :disabled="!listed.solo.length"
          :title="listed.solo.length ? 'Leave out the commits the default branch already holds' : 'Tick branches to show them alone first'"
          :class="cn(ITEM_CLASS, 'text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50')"
          @click="refs.setOwn(!refs.visibility.value.own)"
        >
          <Check
            v-if="refs.visibility.value.own"
            class="absolute left-2 size-3.5"
          />
          Only commits not on {{ gitStore.branchLists.value[repository]?.base ?? 'the default branch' }}
        </button>
        <button
          type="button"
          role="checkbox"
          :aria-checked="noMerges"
          :class="cn(ITEM_CLASS, 'text-muted-foreground hover:text-foreground')"
          @click="noMerges = !noMerges"
        >
          <Check
            v-if="noMerges"
            class="absolute left-2 size-3.5"
          />
          No merges
        </button>
      </div>
    </template>
    <template #tab="{ tab, search }">
      <template v-if="tab === 'alone'">
        <p
          v-if="!listed.solo.length"
          class="px-2 py-1.5 text-sm text-muted-foreground"
        >
          Every branch is shown. Tick branches to show them alone.
        </p>
        <button
          v-for="entry in listed.solo.filter(solo => solo.name.toLowerCase().includes(search))"
          :key="`${entry.kind}:${entry.name}`"
          type="button"
          :class="ITEM_CLASS"
          :title="`Stop showing ${entry.name} alone`"
          @click="refs.setSolo(entry.kind, entry.name, false)"
        >
          <Focus class="absolute left-2 size-3.5" />
          <span class="min-w-0 flex-1 truncate">{{ entry.name }}</span>
          <X class="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </template>
      <p
        v-else-if="!refs.hiddenCount.value"
        class="px-2 py-1.5 text-sm text-muted-foreground"
      >
        Nothing hidden. Hide a branch or a tag from its eye, or a group above.
      </p>
      <template v-else>
        <button
          v-for="entry in listed.hidden.filter(hidden => hidden.name.toLowerCase().includes(search))"
          :key="`${entry.kind}:${entry.name}`"
          type="button"
          :class="ITEM_CLASS"
          :title="`Show ${entry.name} again`"
          @click="refs.setHidden(entry.kind, entry.name, false)"
        >
          <EyeOff class="absolute left-2 size-3.5" />
          <span class="min-w-0 flex-1 truncate">{{ entry.name }}</span>
          <X class="size-3.5 shrink-0 text-muted-foreground" />
        </button>
        <button
          type="button"
          :class="ITEM_CLASS"
          @click="refs.showAll()"
        >
          Show all
        </button>
      </template>
    </template>
  </GitBranchPicker>
</template>

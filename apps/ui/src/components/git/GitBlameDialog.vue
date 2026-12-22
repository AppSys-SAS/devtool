<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { X } from '@lucide/vue'
import { isUncommittedHash } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { DialogPortal } from '@/components/ui/dialog'
import { useGitAvatars } from '@/composables/useGitAvatars'
import { useVirtualRows } from '@/composables/useVirtualRows'
import { formatRelativeDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import gitStore, { blameKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = withDefaults(defineProps<{
  /** The identifier of the repository. */
  repository: string
  /** The folder of the checkout whose file on disk is blamed, null for a file read in a commit. */
  checkout: string | null
  /** The path of the file, from the root of the checkout or of the commit, null when none is chosen. */
  path: string | null
  /** The commit the file is read in, null for the file of the checkout. */
  commit?: string | null
}>(), { commit: null })

const open = defineModel<boolean>('open', { required: true })

/** The height of a line, in pixels. */
const ROW_HEIGHT = 20

const router = useRouter()

/** The blame of the file chosen, once read since the window opened on it. */
const blame = computed(() => {
  const read = props.path === null ? null : gitStore.blames.value[blameKey(props.checkout, props.commit, props.path)] ?? null
  return read?.repository === props.repository ? read : null
})

/** The authors as the forge of the repository knows them. */
const authorAvatars = useGitAvatars(() => props.repository)
watch(blame, read => {
  authorAvatars.want(Object.entries(read?.commits ?? {}).filter(([hash]) => !isUncommittedHash(hash)).map(([, commit]) => ({ email: commit.email, name: commit.author })))
}, { immediate: true })

/** The lines, each marked when it starts a run of lines of the same commit, the runs drawn in turn on two shades. */
const rows = computed(() => {
  const lines = blame.value?.lines ?? []
  let band = 0
  return lines.map((line, index) => {
    const first = index === 0 || lines[index - 1].commit !== line.commit
    if (first && index > 0) {
      band = 1 - band
    }
    return { number: index + 1, ...line, first, band }
  })
})

const { list, containerProps, wrapperProps } = useVirtualRows(rows, { itemHeight: ROW_HEIGHT })

/**
 * The width every line takes, that of the longest one, so that scrolling sideways keeps the margin of each line in view:
 * the margin and the numbers, then the text in characters of the monospace font, a tab taking eight.
 */
const rowWidth = computed(() => {
  const longest = rows.value.reduce((widest, row) => Math.max(widest, row.text.replace(/\t/g, '        ').length), 0)
  return `calc(21.5rem + ${longest}ch)`
})

watch([open, () => props.path, () => props.commit], ([shown, path, commit], previous) => {
  const [, before, beforeCommit] = previous ?? [false, null, null]
  if (before && (before !== path || beforeCommit !== commit)) {
    gitStore.forgetBlame(props.checkout, beforeCommit ?? null, before)
  }
  if (!path) {
    return
  }
  gitStore.forgetBlame(props.checkout, commit, path)
  if (shown) {
    wsStore.gitBlameRead(props.repository, props.checkout, path, commit)
  }
}, { immediate: true })

/**
 * Tells what the margin of a run of lines says of its commit.
 * @param hash The whole hash of the commit.
 * @returns The author, with their username on the forge once read, the date and the summary, or that the lines are not
 * committed yet.
 */
function describe (hash: string): { author: string, email: string, username: string | null, when: string, summary: string, short: string } {
  if (isUncommittedHash(hash)) {
    return { author: 'Not committed yet', email: '', username: null, when: '', summary: 'Lines changed on disk, not committed yet', short: '' }
  }
  const commit = blame.value?.commits[hash]
  return {
    author: commit?.author ?? '',
    email: commit?.email ?? '',
    username: authorAvatars.avatars.value[commit?.email.toLowerCase() ?? '']?.username ?? null,
    when: commit?.time ? formatRelativeDate(new Date(commit.time * 1000).toISOString()) : '',
    summary: commit?.summary ?? '',
    short: hash.slice(0, 7)
  }
}

/**
 * Shows a commit in the whole history of the repository, looked for however old it is.
 * @param hash The whole hash of the commit.
 */
function showCommit (hash: string): void {
  if (isUncommittedHash(hash)) {
    return
  }
  open.value = false
  void router.push({ name: 'git', params: { repository: props.repository, tab: 'tree' }, query: { commit: hash } })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        :data-forge-key="gitStore.authorsForge(repository)"
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex h-[calc(100dvh-4rem)] w-[calc(100%-4rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-4 shadow-lg"
      >
        <div class="flex items-center justify-between gap-2">
          <DialogTitle class="min-w-0 truncate font-mono text-sm font-semibold">
            Blame · {{ path }}<template v-if="commit">
              · {{ commit.slice(0, 7) }}
            </template>
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <p
          v-if="blame?.error"
          class="text-sm text-destructive"
        >
          {{ blame.error }}
        </p>
        <p
          v-else-if="!blame"
          class="text-sm text-muted-foreground"
        >
          Reading the blame…
        </p>
        <div
          v-else
          v-bind="containerProps"
          class="surface min-h-0 flex-1 overflow-auto rounded-md border font-mono text-xs"
        >
          <div v-bind="wrapperProps">
            <div
              v-for="{ data: row } in list"
              :key="row.number"
              :class="cn('flex min-w-full', row.band ? 'bg-muted/40' : '', row.first && row.number > 1 && 'border-t border-border/60')"
              :style="{ height: `${ROW_HEIGHT}px`, width: rowWidth }"
            >
              <div class="sticky left-0 z-10 flex shrink-0 bg-card dark:bg-background">
                <div
                  v-if="row.band"
                  class="pointer-events-none absolute inset-0 bg-muted/40"
                />
                <div class="relative flex w-72 shrink-0 items-center gap-2 overflow-hidden border-r px-2 font-sans">
                  <template v-if="row.first">
                    <GitAuthorAvatar
                      v-if="describe(row.commit).email"
                      :name="describe(row.commit).author"
                      :email="describe(row.commit).email"
                      :url="null"
                      :size="14"
                      :data-forge-user="describe(row.commit).username"
                    />
                    <Hint :label="describe(row.commit).summary || describe(row.commit).author">
                      <button
                        v-if="describe(row.commit).short"
                        type="button"
                        class="shrink-0 font-mono text-primary hover:underline"
                        @click="showCommit(row.commit)"
                      >
                        {{ describe(row.commit).short }}
                      </button>
                      <span
                        v-else
                        class="shrink-0 text-amber-600 dark:text-amber-400"
                      >{{ describe(row.commit).author }}</span>
                    </Hint>
                    <span
                      v-if="describe(row.commit).short"
                      class="min-w-0 flex-1 truncate"
                    ><span :data-forge-user="describe(row.commit).username">{{ describe(row.commit).author }}</span></span>
                    <span class="shrink-0 text-muted-foreground">{{ describe(row.commit).when }}</span>
                  </template>
                </div>
                <span class="relative w-12 shrink-0 border-r pr-2 text-right leading-5 text-muted-foreground select-none">{{ row.number }}</span>
              </div>
              <span class="pl-2 leading-5 whitespace-pre">{{ row.text }}</span>
            </div>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

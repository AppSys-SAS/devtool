<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { TriangleAlert, X } from '@lucide/vue'
import { GIT_OPTIMIZE_OPTIONS, type GitOptimizeOption, type GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogPortal } from '@/components/ui/dialog'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: GitRepositoryPayload
}>()

const open = defineModel<boolean>('open', { required: true })

/** What each step of the optimization does, as the window tells it, and whether it starts chosen. */
const STEPS: Record<GitOptimizeOption, { label: string, detail: string, chosen: boolean, warning?: string }> = {
  untrackedCache: { label: 'Cache the untracked files', detail: 'git config core.untrackedCache true: git status skips the folders that did not change.', chosen: true },
  indexVersion: { label: 'Compress the index', detail: 'git config index.version 4, then git update-index --index-version 4: a smaller index, read faster.', chosen: true },
  indexThreads: { label: 'Read the index with several threads', detail: 'git config index.threads true.', chosen: true },
  changedPaths: { label: 'Speed up the history of a file', detail: 'git config commitGraph.changedPaths true: the commit graph keeps which paths each commit changed.', chosen: true },
  fsmonitor: {
    label: 'Watch the files for git status',
    detail: 'git config core.fsmonitor true: git status asks a watcher instead of reading every file.',
    chosen: false,
    warning: 'A watcher process keeps running in each checkout of the repository. git supports it on macOS, not reliably on Linux.'
  },
  maintenance: {
    label: 'Run the maintenance',
    detail: 'git maintenance run with the commit-graph, loose-objects, incremental-repack and pack-refs tasks: only how git stores the repository changes, never its history.',
    chosen: true
  }
}

/** The steps chosen. */
const chosen = ref(new Set<GitOptimizeOption>())
/** The main working tree, where the optimization runs. */
const main = computed(() => props.repository.checkouts.find(checkout => checkout.main) ?? null)
/** The optimization running, or run last, in the repository. */
const action = computed(() => (props.repository.branchAction?.action === 'optimize' ? props.repository.branchAction : null))
const running = computed(() => props.repository.branchAction?.status === 'running')
/** Why the optimization cannot start now, null when it can. */
const blocked = computed(() => (!main.value
  ? 'The repository has no main working tree to optimize from.'
  : running.value && !action.value ? 'Another git command runs on the branches of the repository: wait for it to end.' : null))

watch(open, shown => {
  if (shown) {
    chosen.value = new Set(GIT_OPTIMIZE_OPTIONS.filter(option => STEPS[option].chosen))
    if (main.value) {
      gitStore.forgetResult(props.repository.id, main.value.path)
    }
  }
}, { immediate: true })

/**
 * Chooses a step, or leaves it out.
 * @param option The step.
 * @param on Whether it is chosen.
 */
function choose (option: GitOptimizeOption, on: boolean): void {
  const next = new Set(chosen.value)
  if (on) {
    next.add(option)
  } else {
    next.delete(option)
  }
  chosen.value = next
}

/**
 * Runs the steps chosen in the main working tree of the repository.
 */
function optimize (): void {
  if (!main.value || !chosen.value.size) {
    return
  }
  gitStore.forgetResult(props.repository.id, main.value.path)
  wsStore.gitRun({ repository: props.repository.id, checkout: main.value.path, action: 'optimize', options: GIT_OPTIMIZE_OPTIONS.filter(option => chosen.value.has(option)) })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-xl"
      >
        <div class="flex items-center justify-between gap-2">
          <DialogTitle class="truncate text-lg font-semibold">
            Optimize {{ repository.name }}
          </DialogTitle>
          <DialogClose
            class="rounded-sm p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X class="size-4" />
          </DialogClose>
        </div>
        <p class="text-sm text-muted-foreground">
          Makes git faster on this repository. Each step is chosen below; nothing runs before Optimize.
        </p>
        <div class="min-h-0 space-y-3 overflow-y-auto">
          <label
            v-for="option in GIT_OPTIMIZE_OPTIONS"
            :key="option"
            class="flex cursor-pointer gap-3"
          >
            <Checkbox
              class="mt-0.5"
              :model-value="chosen.has(option)"
              :disabled="running"
              @update:model-value="on => choose(option, on === true)"
            />
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium">{{ STEPS[option].label }}</span>
              <span class="block text-xs break-words text-muted-foreground">{{ STEPS[option].detail }}</span>
              <span
                v-if="STEPS[option].warning"
                class="mt-1 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400"
              >
                <TriangleAlert class="mt-px size-3.5 shrink-0" />
                {{ STEPS[option].warning }}
              </span>
            </span>
          </label>
        </div>
        <GitActionLine
          v-if="action"
          :action="action"
          @stop="wsStore.gitAction(repository.id, 'branches', true)"
          @dismiss="wsStore.gitAction(repository.id, 'branches', false)"
        />
        <GitRefusal
          v-if="main"
          :repository="repository.id"
          :checkout="main.path"
        />
        <p
          v-if="blocked"
          class="text-xs text-muted-foreground"
        >
          {{ blocked }}
        </p>
        <div class="flex justify-end gap-2">
          <DialogClose as-child>
            <Button variant="outline">
              Close
            </Button>
          </DialogClose>
          <Button
            :disabled="running || !chosen.size || blocked !== null"
            @click="optimize"
          >
            Optimize
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

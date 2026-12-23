<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpFromLine, ChevronDown, ChevronRight, FileDown, FolderGit2, GitMerge, RefreshCw, SquareArrowOutUpRight, SquareTerminal, Trash2, Undo2 } from '@lucide/vue'
import type { GitCheckoutPayload, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import { forgeEntries, isConflict } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitBranchMenu from '@/components/git/GitBranchMenu.vue'
import GitChangedFiles from '@/components/git/GitChangedFiles.vue'
import GitCommitAuthor from '@/components/git/GitCommitAuthor.vue'
import GitConflictDialog from '@/components/git/GitConflictDialog.vue'
import { Button } from '@/components/ui/button'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { useRouteQuery } from '@/composables/useRouteQuery'
import WorktreeFilesDialog from '@/components/WorktreeFilesDialog.vue'
import WorktreeRemoveDialog from '@/components/WorktreeRemoveDialog.vue'
import { openCheckoutTerminal } from '@/lib/checkout-terminal'
import { forgeItemIcon, PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS } from '@/lib/forge'
import { commitDate, shortHash } from '@/lib/git'
import { cn } from '@/lib/utils'
import configStore from '@/stores/config'
import forgeItemsStore from '@/stores/forge-items'
import gitStore, { checkoutKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: GitRepositoryPayload
  checkout: GitCheckoutPayload
}>()

const emit = defineEmits<{
  /** Asks to show what a push or a pull would send or bring. */
  sync: [direction: 'push' | 'pull']
  /** Asks to show a pull request of the repository. */
  openPullRequest: [number: number]
}>()

/** Whether the changed files are listed, kept for the session of the browser tab. */
const open = useKeptState(() => `git-checkout:${JSON.stringify([props.repository.id, props.checkout.path])}:open`, () => false, isBoolean)
/** The branch asked to switch to, kept until the confirmation closes. */
const switchTo = ref('')
const switchOpen = ref(false)
const filesOpen = ref(false)
const removeOpen = ref(false)
const forgetOpen = ref(false)
const undoOpen = ref(false)

const name = computed(() => (props.checkout.main ? 'Main folder' : props.checkout.path.split('/').pop() ?? props.checkout.path))
/** Whether a git command started from the page runs in the checkout, its buttons then disabled. */
const busy = computed(() => props.checkout.action?.status === 'running')
/** The commands of the devtool running in the checkout. */
const running = computed(() => configStore.commandStreams.value.filter(stream => stream.status === 'RUNNING' && (stream.cwd === props.checkout.path || stream.cwd.startsWith(`${props.checkout.path}/`))))
const refusal = computed(() => gitStore.results.value[checkoutKey(props.repository.id, props.checkout.path)] ?? null)
/** The copy of a section in the worktree, offering the actions on worktrees of the sidebar. */
const copy = computed(() => {
  const slug = props.checkout.sections[0]
  const project = slug ? configStore.projects.value?.[slug] : undefined
  return project?.worktree ? { slug, name: project.worktree.name } : null
})
/**
 * The open pull request of the branch checked out, with the icon of its state and of its checks, its title, and what
 * the hover card reads to show it.
 */
const pullRequest = computed(() => {
  const entry = props.repository.integrations.find(integration => integration.integration.type === 'pullRequests')
  const state = entry ? forgeItemsStore.get(entry.key) : null
  const found = state && props.checkout.branch ? forgeEntries(state).find(item => item.kind === 'pullRequests' && item.item.state === 'open' && item.item.branch === props.checkout.branch) : undefined
  if (!entry || found?.kind !== 'pullRequests') {
    return null
  }
  const checks = found.item.checks ? PULL_REQUEST_CHECKS[found.item.checks] : null
  const review = found.item.review ? PULL_REQUEST_REVIEWS[found.item.review].label : null
  return {
    number: found.item.number,
    state: forgeItemIcon(found),
    checks,
    title: [`${found.item.draft ? 'Draft pull request' : 'Pull request'}: ${found.item.title}`, checks?.title, review].filter(Boolean).join(' · '),
    hover: {
      'data-forge-key': entry.key,
      'data-forge-provider': entry.integration.provider?.name,
      'data-forge-url': entry.integration.url,
      'data-forge-link': found.item.url,
      'data-forge-note': [found.item.draft && 'Draft', checks?.title, review].filter(Boolean).join(' · ') || undefined
    }
  }
})
/** The files in conflict, to resolve before the operation in progress goes on. */
const conflicted = computed(() => props.checkout.changes.filter(isConflict))
const conflictsQuery = useRouteQuery('checkoutConflicts')
/** Whether the conflicts of the checkout are shown, kept in the address as the folder of the checkout. */
const conflictsOpen = computed({
  get: () => conflictsQuery.value === props.checkout.path,
  set: shown => {
    if (shown) {
      conflictsQuery.value = props.checkout.path
    } else if (conflictsQuery.value === props.checkout.path) {
      conflictsQuery.value = null
    }
  }
})
const counts = computed(() => {
  const letters = props.checkout.changes.map(change => (change.status === '??' ? '?' : change.status.replace(' ', '').charAt(0)))
  return {
    modified: letters.filter(letter => !'AD?'.includes(letter)).length,
    added: letters.filter(letter => letter === 'A').length,
    deleted: letters.filter(letter => letter === 'D').length,
    untracked: letters.filter(letter => letter === '?').length
  }
})

/**
 * Runs a command changing the checkout, its outcome shown on the checkout.
 * @param action The command.
 */
function run (action: 'fetch' | 'conflictAbort' | 'conflictContinue'): void {
  wsStore.gitRun({ repository: props.repository.id, checkout: props.checkout.path, action })
}

/**
 * Pulls the branch followed: shows first the commits the last fetch knows it brings, else pulls at once by
 * fast-forward, git fetching what is new.
 */
function pull (): void {
  if (props.checkout.behind) {
    emit('sync', 'pull')
  } else {
    wsStore.gitRun({ repository: props.repository.id, checkout: props.checkout.path, action: 'pull', mode: 'ff' })
  }
}

/**
 * Switches the checkout to the branch chosen, once confirmed.
 */
function confirmSwitch (): void {
  if (switchTo.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: props.checkout.path, action: 'switch', branch: switchTo.value })
  }
}

/**
 * Asks to confirm switching to a branch.
 * @param branch The branch.
 */
function askSwitch (branch: string): void {
  switchTo.value = branch
  switchOpen.value = true
}
</script>

<template>
  <section
    class="rounded-lg border bg-card p-3"
    :data-checkout="checkout.path"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <span
          class="flex min-w-0 items-center gap-1.5 text-sm font-semibold"
          :title="checkout.path"
        >
          <FolderGit2
            v-if="!checkout.main"
            class="size-3.5 shrink-0"
          />
          <span class="truncate">{{ name }}</span>
        </span>
        <span
          v-if="checkout.gone"
          class="truncate font-mono text-xs text-muted-foreground"
          :title="checkout.branch"
        >{{ checkout.branch || 'detached HEAD' }}</span>
        <GitBranchMenu
          v-else
          :repository="repository.id"
          :current="checkout.branch"
          :disabled="busy"
          @choose="askSwitch"
        />
        <span
          v-if="!checkout.gone"
          class="truncate text-xs text-muted-foreground"
          :title="checkout.upstream ?? undefined"
        >{{ checkout.upstream ?? 'no remote branch' }}</span>
        <button
          v-if="checkout.ahead"
          type="button"
          class="flex items-center text-xs text-emerald-600 hover:underline"
          title="Commits to push"
          @click="emit('sync', 'push')"
        >
          <ArrowUp class="size-3" />{{ checkout.ahead }}
        </button>
        <button
          v-if="checkout.behind"
          type="button"
          class="flex items-center text-xs text-amber-600 hover:underline"
          title="Commits to pull"
          @click="emit('sync', 'pull')"
        >
          <ArrowDown class="size-3" />{{ checkout.behind }}
        </button>
        <Button
          v-if="pullRequest !== null"
          v-bind="pullRequest.hover"
          size="sm"
          variant="outline"
          class="h-6 gap-1 px-2 text-xs"
          :title="pullRequest.title"
          data-pull-request
          @click="emit('openPullRequest', pullRequest.number)"
        >
          <component
            :is="pullRequest.state.icon"
            :class="cn('size-3', pullRequest.state.class)"
          />
          #{{ pullRequest.number }}
          <component
            :is="pullRequest.checks.icon"
            v-if="pullRequest.checks"
            :class="cn('size-3', pullRequest.checks.class)"
          />
        </Button>
        <span
          v-if="running.length"
          class="flex items-center gap-1 text-xs text-valid"
          :title="running.map(stream => stream.name).join(', ')"
        >
          <span class="size-1.5 rounded-full bg-valid" />
          {{ running.length }} {{ running.length === 1 ? 'command' : 'commands' }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <Button
          v-if="checkout.gone"
          size="sm"
          variant="outline"
          class="h-7 gap-1 px-2 text-xs"
          title="Forget this worktree, its branch kept"
          @click="forgetOpen = true"
        >
          <Trash2 class="size-3" />
          Remove
        </Button>
        <div
          v-else
          class="flex overflow-hidden rounded-md border"
        >
          <Button
            v-if="checkout.main"
            size="sm"
            variant="ghost"
            class="h-7 gap-1 rounded-none border-r px-2 text-xs"
            :disabled="busy"
            title="Fetch every remote, forgetting the branches gone from it"
            @click="run('fetch')"
          >
            <RefreshCw class="size-3" />
            Fetch
          </Button>
          <Button
            v-if="checkout.upstream"
            size="sm"
            variant="ghost"
            class="h-7 gap-1 rounded-none border-r px-2 text-xs"
            :disabled="busy"
            :title="checkout.behind ? 'Show what a pull brings' : 'Pull what the remote branch has new, by fast-forward'"
            @click="pull"
          >
            <ArrowDownToLine class="size-3" />
            Pull
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 gap-1 rounded-none px-2 text-xs"
            :disabled="busy || !checkout.branch || (!!checkout.upstream && checkout.ahead === 0)"
            :title="checkout.upstream && checkout.ahead === 0 ? 'Nothing to push' : 'Show what a push sends'"
            @click="emit('sync', 'push')"
          >
            <ArrowUpFromLine class="size-3" />
            Push
          </Button>
        </div>
        <div class="flex overflow-hidden rounded-md border">
          <Button
            size="icon"
            variant="ghost"
            :class="cn('size-7 rounded-none', copy && 'border-r')"
            title="Open a terminal in the checkout"
            :disabled="checkout.gone"
            @click="openCheckoutTerminal(repository.id, checkout)"
          >
            <SquareTerminal class="size-3.5" />
          </Button>
          <template v-if="copy">
            <Button
              as-child
              size="icon"
              variant="ghost"
              class="size-7 rounded-none border-r"
            >
              <RouterLink
                :to="{ name: 'project', params: { projectSlug: copy.slug } }"
                title="Open the copy of the section"
              >
                <SquareArrowOutUpRight class="size-3.5" />
              </RouterLink>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-7 rounded-none border-r"
              title="Copy the local files"
              @click="filesOpen = true"
            >
              <FileDown class="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-7 rounded-none"
              title="Remove the worktree"
              @click="removeOpen = true"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </template>
        </div>
      </div>
    </div>
    <div
      v-if="checkout.lastCommit"
      class="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
    >
      <p
        class="min-w-0 truncate"
        :title="checkout.lastCommit.subject"
      >
        <span class="font-mono">{{ shortHash(checkout.lastCommit.hash) }}</span> · {{ checkout.lastCommit.subject }} · <GitCommitAuthor
          :repository="repository.id"
          :commit="checkout.lastCommit"
        /> · {{ commitDate(checkout.lastCommit) }}
      </p>
      <Button
        v-if="checkout.lastCommit.parents.length && !checkout.operation"
        size="sm"
        variant="ghost"
        class="h-6 shrink-0 gap-1 px-1.5 text-xs"
        :disabled="busy"
        title="Undo the last commit, its changes kept staged"
        @click="undoOpen = true"
      >
        <Undo2 class="size-3" />
        Undo
      </Button>
    </div>
    <GitActionLine
      v-if="checkout.action"
      :action="checkout.action"
      @stop="wsStore.gitAction(repository.id, checkout.path, true)"
      @dismiss="wsStore.gitAction(repository.id, checkout.path, false)"
      @resolve="conflictsOpen = true"
    />
    <div
      v-if="checkout.operation || conflicted.length"
      class="mt-1.5 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-2 py-1 text-xs"
      data-git-conflict-banner
    >
      <GitMerge class="size-3.5 shrink-0 text-amber-600" />
      <span class="font-medium">{{ checkout.operation ? `${checkout.operation.charAt(0).toUpperCase()}${checkout.operation.slice(1)} in progress` : 'Conflicts' }}</span>
      <span class="flex-1 text-muted-foreground">{{ conflicted.length ? `${conflicted.length} ${conflicted.length === 1 ? 'file' : 'files'} in conflict` : 'every conflict resolved' }}</span>
      <Button
        size="sm"
        variant="outline"
        class="h-6 gap-1 px-2 text-xs"
        @click="conflictsOpen = true"
      >
        Resolve
      </Button>
    </div>
    <p
      v-if="checkout.error || refusal"
      class="mt-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs break-words text-destructive"
    >
      {{ checkout.error ?? refusal }}
    </p>
    <p
      v-if="!checkout.error && !checkout.changes.length"
      class="mt-1.5 text-xs text-muted-foreground"
    >
      No change to commit.
    </p>
    <template v-else-if="checkout.changes.length">
      <button
        type="button"
        class="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        :aria-expanded="open"
        @click="open = !open"
      >
        <ChevronDown
          v-if="open"
          class="size-3.5"
        />
        <ChevronRight
          v-else
          class="size-3.5"
        />
        {{ checkout.changes.length }} {{ checkout.changes.length === 1 ? 'file changed' : 'files changed' }}:
        {{ counts.modified }} modified, {{ counts.added }} added, {{ counts.deleted }} deleted, {{ counts.untracked }} not tracked
      </button>
      <GitChangedFiles
        v-if="open"
        :repository="repository.id"
        :checkout="checkout"
        :busy="busy"
      />
    </template>
    <ConfirmDialog
      v-model:open="switchOpen"
      title="Switch branch"
      confirm-label="Switch"
      @confirm="confirmSwitch"
    >
      <p>Switch {{ name }} to <span class="font-mono">{{ switchTo }}</span>? Git refuses when a change would be lost.</p>
      <p
        v-if="running.length"
        class="mt-2"
      >
        These commands keep running on the files of the other branch: {{ running.map(stream => stream.name).join(', ') }}.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="undoOpen"
      title="Undo the last commit"
      confirm-label="Undo"
      @confirm="checkout.lastCommit && wsStore.gitRun({ repository: repository.id, checkout: checkout.path, action: 'undoCommit', head: checkout.lastCommit.hash })"
    >
      <p>
        <span class="font-mono">{{ checkout.lastCommit ? shortHash(checkout.lastCommit.hash) : '' }}</span> {{ checkout.lastCommit?.subject }}
        leaves {{ checkout.branch || 'HEAD' }}; its changes come back staged, ready to be committed again.
      </p>
      <p
        v-if="checkout.upstream && checkout.ahead === 0"
        class="mt-2 text-amber-600"
      >
        It is on {{ checkout.upstream }} already: the next push then has to replace it there, which others may have pulled.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="forgetOpen"
      title="Remove the worktree"
      confirm-label="Remove"
      @confirm="wsStore.gitRun({ repository: repository.id, checkout: checkout.path, action: 'worktreeForget' })"
    >
      <p>
        The folder <span class="font-mono break-all">{{ checkout.path }}</span> is gone. Git forgets this worktree;
        {{ checkout.branch ? `its branch ${checkout.branch} is kept.` : 'it had no branch.' }}
      </p>
    </ConfirmDialog>
    <GitConflictDialog
      v-model:open="conflictsOpen"
      :repository="repository"
      :checkout="checkout"
    />
    <WorktreeFilesDialog
      v-if="copy"
      v-model:open="filesOpen"
      :section="copy.slug"
      :worktree="copy.name"
    />
    <WorktreeRemoveDialog
      v-if="copy"
      v-model:open="removeOpen"
      :section="copy.slug"
      :worktree="copy.name"
    />
  </section>
</template>

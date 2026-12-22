<script setup lang="ts">
import { computed, inject, ref, shallowRef, watch } from 'vue'
import { Ban, ChevronDown, CircleAlert, CircleCheck, CircleDashed, CircleMinus, CircleX, FlaskConical, GitMerge, GitPullRequestClosed, LoaderCircle, MessagesSquare, RotateCw, ShieldAlert, ShieldCheck, Sparkles, TriangleAlert } from '@lucide/vue'
import type { ForgeAction, ForgeCheck, ForgeCheckState, ForgeItemDetail, ForgeMergeCheck, ForgeMergeCheckState, ForgeMergeMethod, PullRequestPayload } from '@appsys-sas/devtool-shared'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ForgeAvatars from '@/components/forge/ForgeAvatars.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import ForgePickDialog from '@/components/forge/ForgePickDialog.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { FORGE_CHECK_STATES, forgeItemReference } from '@/lib/forge'
import { hoverUsername } from '@/lib/forge-hover'
import { formatDuration, formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'

const props = defineProps<{
  item: PullRequestPayload
  /** What only a pull request shows on its page. */
  detail: NonNullable<ForgeItemDetail['pullRequest']>
  /** What the person may do with it. */
  permissions: ForgeItemDetail['permissions']
}>()

const emit = defineEmits<{
  /** Asks for the pipelines of the pull request to be shown. */
  pipelines: []
  /** Asks for a job of the pipelines and its log to be shown, by its identifier. */
  job: [id: string]
  /** Asks for the first thread not resolved to be shown. */
  threads: []
  /** Asks for the reviewers to be chosen. */
  reviewers: []
  /** Asks for the conflicts of the pull request with the branch it merges into to be resolved locally. */
  conflicts: []
  /** Asks for a commit to be shown in the history of the repository. */
  commit: [hash: string]
  /** Asks for a report of the last pipeline to be shown. */
  reports: [report: 'tests' | 'codeQuality' | 'security']
}>()

/** The words of each way of merging. */
const METHODS: Record<ForgeMergeMethod, string> = { merge: 'Merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' }

/** The words telling where the checks of the last commit stand, by their state. */
const CHECK_WORDS: Record<ForgeCheckState, string> = {
  success: 'passed',
  failure: 'failed',
  running: 'running',
  pending: 'pending',
  canceled: 'canceled',
  skipped: 'skipped',
  manual: 'waiting for a manual action',
  neutral: 'done'
}

/** The icon and color of each state of a condition of the merge. */
const MERGE_CHECK_ICONS: Record<ForgeMergeCheckState, { icon: typeof CircleCheck, class: string }> = {
  success: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-500' },
  failure: { icon: CircleMinus, class: 'text-destructive' },
  pending: { icon: LoaderCircle, class: 'animate-spin text-sky-600 dark:text-sky-400' },
  warning: { icon: TriangleAlert, class: 'text-amber-500' }
}

/** The words of the button meeting each condition that may be met from the page. */
const FIXES: Record<NonNullable<ForgeMergeCheck['fix']>, string> = {
  threads: 'Go to the first open thread',
  reviewers: 'Assign reviewers',
  update: 'Update the branch',
  ready: 'Mark as ready',
  conflicts: 'Resolve conflicts'
}

const context = inject(FORGE_ITEM_CONTEXT, null)
const busy = ref<string | null>(null)
const error = ref<string | null>(null)
const requesting = ref(false)

watch(() => context?.draftOf('request-changes') ?? null, draft => {
  if (draft !== null) {
    requesting.value = true
  }
}, { immediate: true })
const method = ref<ForgeMergeMethod>('merge')
const squash = ref(false)
const deleteBranch = ref(false)
const message = ref('')
const squashMessage = ref('')

/** How a pull request merges: once its checks pass or now, through the queue of its target or directly. */
interface MergeWay {
  auto: boolean
  queue: boolean
}

/** The merge waiting for the person to confirm it in its dialog, null while none does. */
const confirming = ref<MergeWay | null>(null)
/** Whether the dialog confirming the merge shows. */
const confirmOpen = computed({
  get: () => confirming.value !== null,
  set: value => {
    if (!value) {
      confirming.value = null
    }
  }
})
/** The merge asked last, kept while its dialog closes and until it is done. */
const confirmed = shallowRef<MergeWay | null>(null)
/** The question of the dialog confirming the merge waiting for the person. */
const confirmTitle = computed(() => {
  const way = confirming.value
  const queue = merge.value.queue?.name ?? 'queue'
  if (way?.queue) {
    return way.auto ? `Join the merge ${queue} once checks pass?` : `Add to the merge ${queue}?`
  }
  return way?.auto ? 'Set to auto-merge?' : `${method.value === 'merge' ? 'Merge' : METHODS[method.value]} into ${merge.value.target ?? 'the target branch'}?`
})
/** Whether the warning before merging immediately shows. */
const immediateOpen = ref(false)
/** Names the pull request, the states of the screen of the widget kept for the session under it. */
const stateKey = (): string => `${context?.forgeKey ?? ''}#${props.item.number}`
/** Whether the checks of the merge that passed are listed too. */
const checksOpen = useKeptState(() => `forge-merge-checks-open:${stateKey()}`, () => false, isBoolean)
/** Whether every check of the pipeline is listed. */
const allChecks = useKeptState(() => `forge-merge-all-checks:${stateKey()}`, () => false, isBoolean)

/** The words of the state of a check and of how long it ran, by its state. */
const CHECK_ROW_WORDS: Record<ForgeCheckState, { text: string, timed: 'in' | 'after' | null }> = {
  success: { text: 'Successful', timed: 'in' },
  failure: { text: 'Failing', timed: 'after' },
  canceled: { text: 'Canceled', timed: 'after' },
  running: { text: 'In progress', timed: null },
  pending: { text: 'Queued', timed: null },
  skipped: { text: 'Skipped', timed: null },
  manual: { text: 'Waiting for a manual action', timed: null },
  neutral: { text: 'Completed', timed: 'in' }
}

/**
 * Tells where a check stands and how long it ran, in words.
 * @param check The check.
 * @returns The words, such as `Successful in 2m 5s`.
 */
function checkWords (check: ForgeCheck): string {
  const words = CHECK_ROW_WORDS[check.state]
  return words.timed && check.duration !== null ? `${words.text} ${words.timed} ${formatDuration(check.duration)}` : words.text
}

/** Whether the changes are being reverted or picked onto a branch, null while the dialog is closed. */
const picking = ref<'revert' | 'cherryPick' | null>(null)

/** Whether the dialog reverting or picking the changes shows. */
const pickOpen = computed({
  get: () => picking.value !== null,
  set: (shown: boolean) => {
    if (!shown) {
      picking.value = null
    }
  }
})

const merge = computed(() => props.detail.merge)
/** How the pull request ended, merged or closed without being merged, null while it is open. */
const ended = computed(() => props.detail.merged ?? props.detail.closed)
const checks = computed(() => props.detail.checks)
const open = computed(() => props.item.state === 'open')
const failing = computed(() => merge.value.checks.filter(check => check.state === 'failure'))
const passed = computed(() => merge.value.checks.filter(check => check.state === 'success').length)
/** The conditions shown: those not met always, those met once the list is opened. */
const shownChecks = computed(() => merge.value.checks.filter(check => check.state !== 'success' || checksOpen.value))
const squashing = computed(() => method.value === 'squash' || squash.value)
/** Whether merging adds a merge commit on top of the commits, or of the commit they are squashed into. */
const mergeCommit = computed(() => method.value === 'merge' && !merge.value.fastForward)

watch(merge, value => {
  method.value = value.methods.includes(method.value) ? method.value : value.methods[0] ?? 'merge'
  squash.value = value.squash?.value ?? false
  deleteBranch.value = value.deleteBranch ?? false
}, { immediate: true })
watch(() => [props.detail.head, merge.value.autoMerge, merge.value.queue?.position ?? null], () => {
  confirming.value = null
})

/** Whether the pull request waits in the queue of its target. */
const queued = computed(() => merge.value.queue?.position !== null && merge.value.queue?.position !== undefined)

/** The words of the button confirming the merge waiting for the person. */
const confirmLabel = computed(() => {
  const way = confirming.value
  if (way?.queue) {
    return way.auto ? `Confirm joining the merge ${merge.value.queue?.name ?? 'queue'} once checks pass` : `Confirm adding to the merge ${merge.value.queue?.name ?? 'queue'}`
  }
  return way?.auto ? 'Confirm auto-merge' : 'Confirm merge'
})

/** The checks by group, the groups in the order the forge gives them, with the state of each group. */
const groups = computed(() => {
  const found = new Map<string, ForgeCheck[]>()
  for (const check of checks.value?.checks ?? []) {
    const name = check.group ?? check.name
    found.set(name, [...(found.get(name) ?? []), check])
  }
  return [...found].map(([name, entries]) => {
    const order: ForgeCheckState[] = ['failure', 'running', 'pending', 'manual', 'canceled', 'success', 'skipped', 'neutral']
    const state = order.find(candidate => entries.some(entry => entry.state === candidate)) ?? 'neutral'
    return { name, state, title: `${name}\n${entries.map(entry => `${FORGE_CHECK_STATES[entry.state].label}: ${entry.name}`).join('\n')}` }
  })
})
const checksActive = computed(() => checks.value !== null && ['running', 'pending'].includes(checks.value.state))

/** What merging adds to the target branch, in the words before and after the name of the branch, null when unknown. */
const added = computed(() => {
  const count = merge.value.commits
  if (count === null) {
    return null
  }
  const commits = squashing.value ? '1 commit' : `${count} commit${count === 1 ? '' : 's'}`
  if (!mergeCommit.value) {
    return { before: `${commits} will be added to`, after: '' }
  }
  return { before: `${commits} and 1 merge commit will be added to`, after: squashing.value ? ` (squashes ${count} commit${count === 1 ? '' : 's'})` : '' }
})

/**
 * Does something to the pull request, telling why the forge refused it.
 * @param name What is done, marking its button busy.
 * @param action The action.
 * @returns Why the forge refused it, null once done.
 */
async function run (name: string, action: ForgeAction): Promise<string | null> {
  if (!context || busy.value) {
    return 'Busy'
  }
  busy.value = name
  error.value = await context.act(action)
  busy.value = null
  return error.value
}

/**
 * Opens the dialog reverting the changes of the pull request, or picking them onto another branch.
 * @param type Whether the changes are reverted or picked.
 */
function startPick (type: 'revert' | 'cherryPick'): void {
  error.value = null
  picking.value = type
}

/**
 * Reverts the changes of the pull request, or picks them, as the dialog asks, closing it once done.
 * @param action What is done, onto which branch, and through which new pull request.
 */
async function pick (action: Extract<ForgeAction, { type: 'revert' | 'cherryPick' }>): Promise<void> {
  if (await run(action.type, action) === null) {
    picking.value = null
  }
}

/**
 * Asks the person to confirm a merge, the commit messages the forge would write shown to be changed.
 * @param asked How it merges.
 */
function confirm (asked: MergeWay): void {
  error.value = null
  message.value = merge.value.messages.merge ?? ''
  squashMessage.value = merge.value.messages.squash ?? ''
  confirmed.value = asked
  confirming.value = asked
}

/**
 * Merges the pull request, as it was last read, with the commit messages written in the dialog confirming it.
 * @param way How it merges.
 * @param written Whether the commit messages written in the dialog are taken.
 */
async function mergeNow (way: MergeWay, written: boolean): Promise<void> {
  const done = await run('merge', {
    type: 'merge',
    method: method.value,
    squash: squash.value,
    deleteBranch: deleteBranch.value,
    auto: way.auto,
    queue: way.queue,
    head: props.detail.head,
    message: written && mergeCommit.value && message.value.trim() ? message.value : null,
    squashMessage: written && squashing.value && squashMessage.value.trim() ? squashMessage.value : null
  })
  if (done === null) {
    confirmed.value = null
  }
}

/**
 * Deletes the source branch of the merged pull request once the person confirms it.
 */
async function deleteSourceBranch (): Promise<void> {
  const confirmed = await context?.confirm({
    title: 'Delete the source branch?',
    body: `${props.item.branch} is deleted on the forge; it can be restored from here.`,
    confirmLabel: 'Delete the branch'
  })
  if (confirmed) {
    await run('sourceBranch', { type: 'sourceBranch', exists: false })
  }
}

/**
 * Brings the changes of the target branch into the branch of the pull request.
 * @param rebase Whether its commits are rebased onto the target branch rather than the target branch merged into it.
 */
function updateBranch (rebase: boolean): void {
  void run('update', { type: 'updateBranch', rebase })
}

/**
 * Gives the words of the button meeting a condition of the merge, naming the way the forge updates the branch.
 * @param fix What meets the condition.
 * @returns The words of the button.
 */
function fixLabel (fix: NonNullable<ForgeMergeCheck['fix']>): string {
  if (fix !== 'update') {
    return FIXES[fix]
  }
  if (merge.value.update?.inProgress) {
    return 'Rebasing'
  }
  return merge.value.update?.merge ? 'Update branch' : 'Rebase'
}

/**
 * Tells whether the person may meet a condition of the merge from the page.
 * @param fix What meets it.
 * @returns Whether its button shows.
 */
function fixAllowed (fix: NonNullable<ForgeMergeCheck['fix']>): boolean {
  if (fix === 'update') {
    return merge.value.update !== null && props.permissions.push
  }
  if (fix === 'reviewers') {
    return props.permissions.triage
  }
  if (fix === 'conflicts') {
    return true
  }
  return fix === 'threads' || props.permissions.update
}

/**
 * Meets a condition of the merge from the page.
 * @param fix What meets it.
 */
function fixCheck (fix: NonNullable<ForgeMergeCheck['fix']>): void {
  if (fix === 'threads') {
    emit('threads')
  } else if (fix === 'reviewers') {
    emit('reviewers')
  } else if (fix === 'update') {
    updateBranch(!merge.value.update?.merge)
  } else if (fix === 'conflicts') {
    emit('conflicts')
  } else {
    void run('ready', { type: 'draft', draft: false })
  }
}

/**
 * Asks for changes, with a comment.
 * @param body The comment.
 * @returns Why the forge refused it, null once sent.
 */
async function requestChanges (body: string): Promise<string | null> {
  const failed = await run('changes', { type: 'requestChanges', body })
  if (failed === null) {
    requesting.value = false
  }
  return failed
}
</script>

<template>
  <section class="divide-y overflow-hidden rounded-lg border bg-card shadow-xs">
    <ConfirmDialog
      v-model:open="immediateOpen"
      title="Merge immediately?"
      confirm-label="Merge immediately"
      @confirm="mergeNow({ auto: false, queue: false }, false)"
    >
      {{ merge.queue
        ? `It skips the merge ${merge.queue.name}: the pull requests in it are tested again on top of it.`
        : "It merges before every condition is met, such as its pipeline or its required checks, which may then fail on the target branch." }}
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmTitle"
      :confirm-label="confirmLabel"
      safe
      @confirm="confirmed && mergeNow(confirmed, !confirmed.queue)"
    >
      <div class="space-y-3">
        <p v-if="added && merge.target">
          {{ added.before }} <code class="text-foreground">{{ merge.target }}</code>{{ added.after }}.
        </p>
        <p v-if="merge.deleteBranch !== null && deleteBranch && !detail.fromFork">
          The source branch <code class="text-foreground">{{ item.branch }}</code> is deleted once merged.
        </p>
        <template v-if="confirming && !confirming.queue">
          <label
            v-if="squashing"
            class="block space-y-1 text-xs"
          >
            <span class="font-medium text-foreground">Squash commit message</span>
            <textarea
              v-model="squashMessage"
              class="block min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground field-sizing-content outline-none focus-visible:border-ring"
            />
          </label>
          <label
            v-if="mergeCommit"
            class="block space-y-1 text-xs"
          >
            <span class="font-medium text-foreground">Merge commit message</span>
            <textarea
              v-model="message"
              class="block min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground field-sizing-content outline-none focus-visible:border-ring"
            />
          </label>
        </template>
      </div>
    </ConfirmDialog>
    <div
      v-if="checks"
      class="flex flex-wrap items-center gap-3 px-4 py-3"
    >
      <component
        :is="checks.warnings && checks.state === 'success' ? TriangleAlert : FORGE_CHECK_STATES[checks.state].icon"
        class="size-5 shrink-0"
        :class="checks.warnings && checks.state === 'success' ? 'text-amber-500' : FORGE_CHECK_STATES[checks.state].class"
      />
      <div class="min-w-48 flex-1">
        <p class="text-sm font-medium">
          {{ checks.label ? "Pipeline" : "Checks" }}
          <button
            v-if="checks.label"
            type="button"
            class="text-primary hover:underline"
            @click="emit('pipelines')"
          >
            {{ checks.label }}
          </button>
          {{ CHECK_WORDS[checks.state] }}{{ checks.warnings && checks.state === "success" ? " with warnings" : "" }}
        </p>
        <p
          v-if="checks.sha || checks.createdAt"
          class="text-xs text-muted-foreground"
        >
          <span v-if="checks.sha">for <code>{{ shortHash(checks.sha) }}</code></span>
          <span
            v-if="checks.createdAt"
            :title="new Date(checks.createdAt).toLocaleString()"
          > · {{ formatRelativeDate(checks.createdAt) }}</span>
        </p>
      </div>
      <div class="flex items-center">
        <template
          v-for="(group, index) in groups"
          :key="group.name"
        >
          <span
            v-if="index"
            class="h-px w-2 bg-border"
          />
          <component
            :is="FORGE_CHECK_STATES[group.state].icon"
            class="size-4"
            :class="FORGE_CHECK_STATES[group.state].class"
            :title="group.title"
          />
        </template>
      </div>
      <template v-if="context && checks.id && permissions.pipelines">
        <Button
          v-if="checksActive"
          size="sm"
          variant="outline"
          class="h-7 gap-1.5"
          :disabled="busy !== null"
          @click="run('cancel', { type: 'pipeline', pipelineId: checks.id, operation: 'cancel' })"
        >
          <Ban class="size-3.5" />
          Cancel
        </Button>
        <Button
          v-else-if="checks.state === 'failure' || checks.state === 'canceled'"
          size="sm"
          variant="outline"
          class="h-7 gap-1.5"
          :disabled="busy !== null"
          @click="run('retry', { type: 'pipeline', pipelineId: checks.id, operation: 'retry' })"
        >
          <RotateCw class="size-3.5" />
          Retry
        </Button>
      </template>
      <Button
        v-if="checks.checks.length"
        size="sm"
        variant="ghost"
        class="h-7 gap-1"
        :aria-expanded="allChecks"
        @click="allChecks = !allChecks"
      >
        {{ allChecks ? "Hide all checks" : `Show all checks (${checks.checks.length})` }}
        <ChevronDown
          class="size-3.5 transition-transform"
          :class="allChecks && 'rotate-180'"
        />
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-7"
        @click="emit('pipelines')"
      >
        Details
      </Button>
    </div>
    <ul
      v-if="checks && allChecks && checks.checks.length"
      class="max-h-80 divide-y overflow-y-auto"
    >
      <li
        v-for="check in checks.checks"
        :key="check.id ?? `${check.group}/${check.name}`"
        class="flex items-center gap-2.5 px-4 py-2 text-sm"
      >
        <component
          :is="check.allowFailure && check.state === 'failure' ? CircleAlert : FORGE_CHECK_STATES[check.state].icon"
          class="size-4 shrink-0"
          :class="check.allowFailure && check.state === 'failure' ? 'text-amber-500' : FORGE_CHECK_STATES[check.state].class"
        />
        <span class="min-w-0 flex-1 truncate">
          <span
            v-if="check.group"
            class="text-muted-foreground"
          >{{ check.group }} / </span>{{ check.name }}
          <span class="text-xs text-muted-foreground"> · {{ checkWords(check) }}</span>
        </span>
        <Badge
          v-if="check.required"
          variant="outline"
          class="shrink-0"
        >
          Required
        </Badge>
        <Badge
          v-if="check.allowFailure && check.state === 'failure'"
          variant="outline"
          class="shrink-0 border-amber-500/40 text-amber-700 dark:text-amber-400"
        >
          Allowed to fail
        </Badge>
        <button
          v-if="check.job && check.id"
          type="button"
          class="shrink-0 text-xs text-primary hover:underline"
          @click="check.id && emit('job', check.id)"
        >
          Details
        </button>
        <a
          v-else-if="check.url"
          :href="check.url"
          target="_blank"
          rel="noopener noreferrer"
          class="shrink-0 text-xs text-primary hover:underline"
        >Details</a>
      </li>
    </ul>
    <div
      v-if="checks?.reports.tests"
      class="flex items-center gap-3 px-4 py-2.5 text-sm"
    >
      <FlaskConical
        class="size-5 shrink-0"
        :class="checks.reports.tests.failed || checks.reports.tests.errors ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-500'"
      />
      <span>
        Test summary: <strong>{{ checks.reports.tests.total }}</strong> tests
        <span v-if="checks.reports.tests.failed">, <strong class="text-destructive">{{ checks.reports.tests.failed }}</strong> failed</span>
        <span v-if="checks.reports.tests.errors">, <strong class="text-destructive">{{ checks.reports.tests.errors }}</strong> errors</span>
        <span v-if="checks.reports.tests.skipped">, {{ checks.reports.tests.skipped }} skipped</span>
      </span>
      <button
        type="button"
        class="ml-auto shrink-0 text-xs text-primary hover:underline"
        @click="emit('reports', 'tests')"
      >
        View report
      </button>
    </div>
    <div
      v-if="checks?.reports.codeQuality !== null && checks?.reports.codeQuality !== undefined"
      class="flex items-center gap-3 px-4 py-2.5 text-sm"
    >
      <Sparkles
        class="size-5 shrink-0"
        :class="checks.reports.codeQuality ? 'text-amber-500' : 'text-emerald-600 dark:text-emerald-500'"
      />
      <span>{{ checks.reports.codeQuality ? `Code quality found ${checks.reports.codeQuality} problems` : "Code quality found no problem" }}</span>
      <button
        type="button"
        class="ml-auto shrink-0 text-xs text-primary hover:underline"
        @click="emit('reports', 'codeQuality')"
      >
        View report
      </button>
    </div>
    <div
      v-if="checks?.reports.vulnerabilities"
      class="flex items-center gap-3 px-4 py-2.5 text-sm"
    >
      <ShieldAlert class="size-5 shrink-0 text-amber-500" />
      <span>Security scans found <strong>{{ checks.reports.vulnerabilities }}</strong> vulnerabilities</span>
      <button
        type="button"
        class="ml-auto shrink-0 text-xs text-primary hover:underline"
        @click="emit('reports', 'security')"
      >
        View report
      </button>
    </div>
    <div class="flex flex-wrap items-center gap-3 px-4 py-3">
      <ShieldCheck
        class="size-5 shrink-0"
        :class="detail.approvals.approvedBy.length ? 'text-emerald-600 dark:text-emerald-500' : 'text-muted-foreground'"
      />
      <div class="min-w-64 flex-1 basis-0 space-y-1 text-sm">
        <p class="flex flex-wrap items-center gap-2">
          <span class="font-medium">
            {{ item.approvals.required ? `${item.approvals.given} of ${item.approvals.required} approvals` : detail.approvals.approvedBy.length ? "Approved" : "No approval yet" }}
          </span>
          <ForgeAvatars
            v-if="detail.approvals.approvedBy.length"
            :users="detail.approvals.approvedBy"
            role="Approved by"
          />
        </p>
        <ul
          v-if="detail.approvals.rules.length"
          class="space-y-0.5 text-xs text-muted-foreground"
        >
          <li
            v-for="rule in detail.approvals.rules"
            :key="rule.name"
            class="flex items-center gap-1.5"
          >
            <CircleCheck
              v-if="rule.approved"
              class="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-500"
            />
            <CircleDashed
              v-else
              class="size-3.5 shrink-0"
            />
            <span class="min-w-0 truncate text-foreground">{{ rule.name }}</span>
            <span class="shrink-0">{{ rule.approvedBy.length }}/{{ rule.required }}</span>
            <ForgeAvatars
              v-if="rule.approvedBy.length"
              :users="rule.approvedBy"
              role="Approved by"
            />
          </li>
        </ul>
      </div>
      <template v-if="context && open">
        <template v-if="permissions.approve">
          <Button
            v-if="!detail.approved || detail.approvalRevocable"
            size="sm"
            :variant="detail.approved ? 'outline' : 'default'"
            class="h-7"
            :disabled="busy !== null"
            @click="run('approve', { type: 'approve', approved: !detail.approved })"
          >
            {{ detail.approved ? "Revoke approval" : "Approve" }}
          </Button>
          <Button
            size="sm"
            variant="outline"
            class="h-7"
            :disabled="busy !== null"
            @click="requesting = !requesting"
          >
            Request changes
          </Button>
        </template>
        <Button
          v-if="permissions.triage"
          size="sm"
          variant="ghost"
          class="h-7"
          @click="emit('reviewers')"
        >
          Assign reviewers
        </Button>
      </template>
    </div>
    <div
      v-if="requesting"
      class="px-4 py-3"
    >
      <ForgeComposer
        submit-label="Request changes"
        placeholder="What should change"
        draft-slot="request-changes"
        :state-key="`${stateKey()}:request-changes`"
        cancellable
        :send="requestChanges"
        @cancel="requesting = false"
      />
    </div>
    <div
      v-if="detail.threads"
      class="flex items-center gap-3 px-4 py-2.5 text-sm"
    >
      <MessagesSquare
        class="size-5 shrink-0"
        :class="detail.threads.resolved === detail.threads.resolvable ? 'text-emerald-600 dark:text-emerald-500' : 'text-amber-500'"
      />
      <span class="flex-1 font-medium">{{ detail.threads.resolved }} of {{ detail.threads.resolvable }} threads resolved</span>
      <Button
        v-if="detail.threads.resolved < detail.threads.resolvable"
        size="sm"
        variant="ghost"
        class="h-7"
        @click="emit('threads')"
      >
        Go to the first open thread
      </Button>
    </div>
    <div
      v-if="open"
      class="space-y-3 px-4 py-3"
    >
      <button
        type="button"
        class="flex w-full items-center gap-3 text-left"
        :aria-expanded="checksOpen"
        @click="checksOpen = !checksOpen"
      >
        <component
          :is="queued || merge.autoMerge ? GitMerge : failing.length ? CircleX : merge.mergeable ? GitMerge : CircleDashed"
          class="size-5 shrink-0"
          :class="queued || merge.autoMerge ? 'text-sky-600 dark:text-sky-400' : failing.length ? 'text-destructive' : merge.mergeable ? 'text-emerald-600 dark:text-emerald-500' : 'text-muted-foreground'"
        />
        <span class="flex-1 text-sm">
          <template v-if="queued && merge.queue">
            <strong>In the merge {{ merge.queue.name }}</strong>, position {{ merge.queue.position }}{{ merge.queue.size ? ` of ${merge.queue.size}` : "" }}
          </template>
          <strong v-else-if="merge.autoMerge">{{ merge.queue ? `Set to join the merge ${merge.queue.name} once its checks pass` : "Set to merge once its checks pass" }}</strong>
          <template v-else-if="failing.length">
            <strong>Merge blocked:</strong> {{ failing.length }} check{{ failing.length === 1 ? "" : "s" }} failed
          </template>
          <strong v-else-if="merge.mergeable">Ready to merge</strong>
          <strong v-else>Checking whether it can be merged</strong>
        </span>
        <span
          v-if="passed"
          class="text-xs text-muted-foreground"
        >{{ passed }} check{{ passed === 1 ? "" : "s" }} passed</span>
        <ChevronDown
          v-if="passed"
          class="size-4 text-muted-foreground transition-transform"
          :class="checksOpen && 'rotate-180'"
        />
      </button>
      <ul
        v-if="shownChecks.length"
        class="space-y-1 border-t pt-2 pl-8"
      >
        <li
          v-for="check in shownChecks"
          :key="check.id"
          class="flex items-center gap-2 text-sm"
        >
          <component
            :is="MERGE_CHECK_ICONS[check.state].icon"
            class="size-4 shrink-0"
            :class="MERGE_CHECK_ICONS[check.state].class"
          />
          <span class="min-w-0 flex-1">{{ check.label }}</span>
          <div
            v-if="context && check.fix && check.state !== 'success' && fixAllowed(check.fix)"
            class="flex shrink-0 items-center"
          >
            <Button
              size="sm"
              variant="ghost"
              class="h-7"
              :class="check.fix === 'update' && merge.update?.merge && merge.update.rebase && 'rounded-r-none'"
              :disabled="busy !== null || merge.update?.inProgress"
              @click="fixCheck(check.fix)"
            >
              {{ fixLabel(check.fix) }}
            </Button>
            <DropdownMenuRoot v-if="check.fix === 'update' && merge.update?.merge && merge.update.rebase">
              <DropdownMenuTrigger as-child>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 w-6 rounded-l-none px-0"
                  :disabled="busy !== null"
                  aria-label="Ways of updating the branch"
                >
                  <ChevronDown class="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent
                  align="end"
                  :side-offset="4"
                  class="z-50 min-w-48 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
                >
                  <DropdownMenuItem
                    class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                    @select="updateBranch(false)"
                  >
                    Update with merge commit
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                    @select="updateBranch(true)"
                  >
                    Update with rebase
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuPortal>
            </DropdownMenuRoot>
          </div>
        </li>
      </ul>
      <div
        v-if="context && permissions.merge"
        class="space-y-2 border-t pt-3 pl-8"
      >
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div
            v-if="merge.methods.length > 1"
            class="flex overflow-hidden rounded-md border text-xs"
            role="radiogroup"
            aria-label="How it is merged"
          >
            <button
              v-for="entry in merge.methods"
              :key="entry"
              type="button"
              role="radio"
              :aria-checked="method === entry"
              class="px-2.5 py-1 not-first:border-l"
              :class="method === entry ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/50'"
              @click="method = entry"
            >
              {{ METHODS[entry] }}
            </button>
          </div>
          <label
            v-if="merge.deleteBranch !== null"
            class="flex items-center gap-1.5 text-xs"
          >
            <Checkbox v-model="deleteBranch" />
            Delete the source branch
          </label>
          <label
            v-if="merge.squash !== null"
            class="flex items-center gap-1.5 text-xs"
            :class="!merge.squash.editable && 'text-muted-foreground'"
            :title="merge.squash.editable ? undefined : 'The project sets it'"
          >
            <Checkbox
              v-model="squash"
              :disabled="!merge.squash.editable"
            />
            Squash commits
          </label>
        </div>
        <p
          v-if="added && merge.target"
          class="text-xs text-muted-foreground"
        >
          {{ added.before }} <code class="text-foreground">{{ merge.target }}</code>{{ added.after }}.
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <Button
            v-if="queued"
            size="sm"
            variant="outline"
            class="h-8 gap-1.5"
            :disabled="busy !== null"
            @click="run('dequeue', { type: 'dequeue' })"
          >
            <LoaderCircle
              v-if="busy === 'dequeue'"
              class="size-3.5 animate-spin"
            />
            Remove from the merge {{ merge.queue?.name }}
          </Button>
          <Button
            v-else-if="merge.autoMerge"
            size="sm"
            variant="outline"
            class="h-8"
            :disabled="busy !== null || !permissions.cancelAutoMerge"
            @click="run('cancelAuto', { type: 'cancelAutoMerge' })"
          >
            Cancel auto-merge
          </Button>
          <template v-else>
            <Button
              v-if="!merge.mergeable && merge.autoMergeAvailable"
              size="sm"
              class="h-8 gap-1.5"
              :disabled="busy !== null"
              @click="confirm({ auto: true, queue: merge.queue !== null })"
            >
              <LoaderCircle
                v-if="busy === 'merge' && confirmed?.auto"
                class="size-3.5 animate-spin"
              />
              {{ merge.queue ? `Join the merge ${merge.queue.name} once checks pass` : "Set to auto-merge" }}
            </Button>
            <Button
              size="sm"
              class="h-8 gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
              :disabled="busy !== null || !merge.mergeable"
              @click="confirm({ auto: false, queue: merge.queue !== null })"
            >
              <LoaderCircle
                v-if="busy === 'merge' && !confirmed?.auto"
                class="size-3.5 animate-spin"
              />
              {{ merge.queue ? `Add to the merge ${merge.queue.name}` : method === "merge" ? "Merge" : METHODS[method] }}
            </Button>
            <Button
              v-if="merge.immediate"
              size="sm"
              variant="outline"
              class="h-8"
              :disabled="busy !== null"
              @click="immediateOpen = true"
            >
              Merge immediately
            </Button>
          </template>
          <span
            v-if="!merge.mergeable && merge.autoMergeAvailable && !merge.autoMerge && !queued"
            class="text-xs text-muted-foreground"
          >Merges once every condition is met</span>
        </div>
      </div>
    </div>
    <div
      v-else-if="ended"
      class="space-y-3 px-4 py-3 text-sm"
    >
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <GitMerge
          v-if="detail.merged"
          class="size-5 shrink-0 text-violet-600 dark:text-violet-400"
        />
        <GitPullRequestClosed
          v-else
          class="size-5 shrink-0 text-destructive"
        />
        <span class="flex min-w-48 flex-1 flex-wrap items-center gap-1.5">
          {{ detail.merged ? "Merged by" : "Closed by" }}
          <ForgeAvatars
            v-if="ended.by"
            :users="[ended.by]"
            :role="detail.merged ? 'Merged by' : 'Closed by'"
          />
          <strong :data-forge-user="hoverUsername(ended.by)">{{ ended.by?.name ?? "someone" }}</strong>
          <span
            v-if="ended.at"
            class="text-muted-foreground"
            :title="new Date(ended.at).toLocaleString()"
          >{{ formatRelativeDate(ended.at) }}</span>
        </span>
        <template v-if="context && detail.merged?.commit">
          <Button
            v-if="permissions.revert"
            size="sm"
            variant="outline"
            class="h-7"
            :disabled="busy !== null"
            @click="startPick('revert')"
          >
            Revert
          </Button>
          <Button
            v-if="permissions.cherryPick && detail.merged.cherryPickable"
            size="sm"
            variant="outline"
            class="h-7"
            :disabled="busy !== null"
            @click="startPick('cherryPick')"
          >
            Cherry-pick
          </Button>
        </template>
      </div>
      <ForgePickDialog
        v-if="context && detail.merged"
        v-model:open="pickOpen"
        :type="picking ?? 'revert'"
        :integration="context.forgeKey"
        :any-branch="detail.merged.cherryPickable"
        :noun="context.provider === 'gitlab' ? 'merge request' : 'pull request'"
        :reference="forgeItemReference(context.provider, 'pullRequests', item.number)"
        :title="item.title"
        :target="merge.target"
        :busy="busy !== null"
        :error="error"
        @pick="pick"
      />
      <div class="space-y-1.5 rounded-md bg-muted/30 px-3 py-2 text-xs">
        <template v-if="detail.merged">
          <p class="font-medium text-foreground">
            Merge details
          </p>
          <p class="text-muted-foreground">
            Changes merged into <code class="text-foreground">{{ merge.target }}</code>
            <template v-if="detail.merged.commit">
              with <button
                type="button"
                class="font-mono text-foreground hover:underline"
                :title="`Show ${detail.merged.commit} in the Tree`"
                @click="emit('commit', detail.merged.commit)"
              >
                {{ shortHash(detail.merged.commit) }}
              </button>
            </template>
            <template v-if="detail.merged.squashed">
              (commits were squashed)
            </template>.
          </p>
        </template>
        <p
          v-else
          class="text-muted-foreground"
        >
          The changes were not merged into <code class="text-foreground">{{ merge.target }}</code>.
        </p>
        <p class="flex flex-wrap items-center gap-2 text-muted-foreground">
          <template v-if="ended.sourceBranchExists">
            The source branch <code class="text-foreground">{{ item.branch }}</code> still exists.
            <Button
              v-if="context && permissions.deleteBranch && !detail.fromFork"
              size="sm"
              variant="outline"
              class="h-6 px-2 text-xs"
              :disabled="busy !== null"
              @click="deleteSourceBranch"
            >
              Delete source branch
            </Button>
          </template>
          <template v-else>
            The source branch <code class="text-foreground">{{ item.branch }}</code> has been deleted.
            <Button
              v-if="context && permissions.createBranch && !detail.fromFork"
              size="sm"
              variant="outline"
              class="h-6 px-2 text-xs"
              :disabled="busy !== null"
              @click="run('sourceBranch', { type: 'sourceBranch', exists: true })"
            >
              Restore branch
            </Button>
          </template>
        </p>
        <p
          v-if="detail.merged?.closedIssues.length"
          class="text-muted-foreground"
        >
          Closed issues
          <template
            v-for="(issue, index) in detail.merged.closedIssues"
            :key="issue.number"
          >
            <a
              :href="issue.url ?? undefined"
              :title="issue.title"
              class="text-foreground underline"
            >#{{ issue.number }}</a>{{ index < detail.merged.closedIssues.length - 1 ? ", " : "" }}
          </template>
        </p>
      </div>
    </div>
    <p
      v-if="error"
      class="bg-destructive/5 px-4 py-2 text-xs text-destructive"
    >
      {{ error }}
    </p>
  </section>
</template>

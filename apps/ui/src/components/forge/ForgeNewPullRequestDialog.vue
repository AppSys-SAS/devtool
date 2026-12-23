<script setup lang="ts">
import { computed, nextTick, provide, ref, useTemplateRef, watch } from 'vue'
import { ArrowLeft, ArrowRight, ExternalLink, LoaderCircle } from '@lucide/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import type { ForgePullRequestFormPayload, ForgePullRequestInput } from '@appsys-sas/devtool-shared'
import { FORGE_COMPARED_BRANCHES, forgeComparisonTarget } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useConfirm } from '@/composables/useConfirm'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import GitCommitAuthor from '@/components/git/GitCommitAuthor.vue'
import { GIT_EXPANDABLE_LAYER } from '@/components/git/GitExpandable.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { forgeItemReference } from '@/lib/forge'
import { formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'
import forgeListsStore from '@/stores/forge-lists'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration listing the pull requests of the repository. */
  pullsKey: string
  /** The name of the forge. */
  provider: string | null
  /** The address of the repository on the forge, which the links of the description are relative to. */
  baseUrl: string
  /** The source branch the window opens with, compared at once; none to choose it first. */
  initialSource?: string | null
}>()

const emit = defineEmits<{
  /** Asks to open a pull request, by its number and its address on the forge. */
  open: [pullRequest: { number: number, url: string }]
}>()

const open = defineModel<boolean>('open', { required: true })

provide(GIT_EXPANDABLE_LAYER, useTemplateRef<HTMLElement>('layer'))

/** The value of the template menu standing for no template. */
const NO_TEMPLATE = '\u0000none'
/** The tabs of the form: the description, the commits compared and the files they change. */
const TABS = ['description', 'commits', 'changes'] as const

/** What a pull request is called on the forge. */
const noun = computed(() => (props.provider === 'gitlab' ? 'merge request' : 'pull request'))
/** The form read last, null while it is read. */
const form = ref<ForgePullRequestFormPayload | null>(null)
/** Whether the branches are chosen, the form showing then. */
const compared = ref(false)
const source = ref<string[]>([])
const target = ref<string[]>([])
const tab = ref<typeof TABS[number]>('description')
const template = ref(NO_TEMPLATE)
const title = ref('')
const body = ref('')
const draft = ref(false)
const assignees = ref<string[]>([])
const reviewers = ref<string[]>([])
const labels = ref<string[]>([])
const milestone = ref<string[]>([])
const removeSourceBranch = ref(false)
const squash = ref(false)
const mergeAfter = ref('')
const file = ref<string | null>(null)
const creating = ref(false)
const error = ref<string | null>(null)
/** The pull request opened, with the fields the forge refused to set. */
const created = ref<{ number: number, url: string, failures: string[] } | null>(null)
/** What the pull request was to be opened with once the form was filled, null before; the person changed it when it differs. */
const pristine = ref<string | null>(null)
const { asked: confirmAsked, open: confirmOpen, confirm, accept: confirmAccept } = useConfirm()
/** The number of the last read of the form, an older answer then left aside. */
let reading = 0

const comparison = computed(() => form.value?.comparison ?? null)
const fields = computed(() => form.value?.fields ?? null)
/** The changes of the branches compared, as their diffs are read. */
const changesTarget = computed(() => (comparison.value ? forgeComparisonTarget(comparison.value) : null))
const diff = computed(() => (file.value === null || !changesTarget.value ? null : gitStore.forgeDiffs.value[`${forgeChangesKey(props.pullsKey, FORGE_COMPARED_BRANCHES, changesTarget.value)}\0${file.value}`] ?? null))
/** The commits compared, the newest first. */
const commits = computed(() => [...(comparison.value?.commits ?? [])].reverse())
const templateOptions = computed(() => [
  { value: NO_TEMPLATE, label: 'No template' },
  ...(form.value?.templates ?? []).map(entry => ({ value: entry.name, label: entry.section ? `${entry.section} · ${entry.name}` : entry.name }))
])
const chosenTemplate = computed(() => form.value?.templates.find(entry => entry.name === template.value) ?? null)
/** Why the pull request cannot be opened yet, null when it can. */
const blocked = computed(() => {
  if (!form.value?.canCreate) {
    return `You may not open a ${noun.value} in this repository`
  }
  if (form.value.existing) {
    return `A ${noun.value} is already open between these branches`
  }
  if (!title.value.trim()) {
    return `The ${noun.value} needs a title`
  }
  return null
})
/** Why the branches cannot be compared yet, null when they can. */
const uncomparable = computed(() => {
  if (!source.value[0] || !target.value[0]) {
    return 'Choose a source branch and a target branch'
  }
  return source.value[0] === target.value[0] ? 'The source and target branches are the same' : null
})

watch(open, shown => {
  if (!shown) {
    return
  }
  compared.value = false
  created.value = null
  error.value = null
  pristine.value = null
  source.value = props.initialSource ? [props.initialSource] : []
  target.value = []
  void read(props.initialSource ?? null, null)
}, { immediate: true })

watch(comparison, value => {
  file.value = value?.files[0]?.path ?? null
})

watch([file, changesTarget, diff], ([path, changes, read]) => {
  if (path !== null && changes && !read) {
    wsStore.forgeDiffRead(props.pullsKey, FORGE_COMPARED_BRANCHES, changes, path)
  }
})

/**
 * Reads the form for the branches chosen, then shows it filled as the forge fills it when a source branch is given;
 * an answer to an older read is left aside.
 * @param from The source branch, null before one is chosen.
 * @param into The target branch, null for the default branch.
 */
async function read (from: string | null, into: string | null): Promise<void> {
  reading += 1
  const id = reading
  form.value = null
  const answer = await forgeListsStore.readPullRequestForm(props.pullsKey, from, into)
  if (id !== reading || !open.value) {
    return
  }
  form.value = answer
  target.value = answer.target ? [answer.target] : target.value
  if (answer.error || answer.source === null) {
    return
  }
  fill(answer)
  compared.value = true
  await nextTick()
  pristine.value = JSON.stringify(input())
}

/**
 * Fills the form as the forge fills it for the branches compared.
 * @param read The form read.
 */
function fill (read: ForgePullRequestFormPayload): void {
  tab.value = 'description'
  template.value = read.defaultTemplate ?? NO_TEMPLATE
  title.value = read.title
  body.value = read.body
  draft.value = read.draft
  assignees.value = []
  reviewers.value = []
  labels.value = read.labels
  milestone.value = read.milestone === null ? [] : [read.milestone]
  removeSourceBranch.value = read.fields.removeSourceBranch ?? false
  squash.value = read.fields.squash === 'always' || read.fields.squash === 'on'
  mergeAfter.value = ''
  error.value = null
}

/**
 * Starts the description from a template, or from none.
 * @param name The name of the template, {@link NO_TEMPLATE} for none.
 */
function applyTemplate (name: string): void {
  template.value = name
  body.value = form.value?.templates.find(entry => entry.name === name)?.body ?? ''
}

/**
 * Writes what the pull request is opened with, each field taken only when the form offers it.
 * @returns What the pull request is opened with.
 */
function input (): ForgePullRequestInput {
  const offered = fields.value
  return {
    source: source.value[0] ?? '',
    target: target.value[0] ?? '',
    title: title.value.trim(),
    body: body.value,
    draft: draft.value,
    assignees: offered?.assignees ? assignees.value : [],
    reviewers: offered?.reviewers ? reviewers.value : [],
    labels: offered?.labels ? labels.value : [],
    milestone: offered?.milestone ? milestone.value[0] ?? null : null,
    removeSourceBranch: offered?.removeSourceBranch !== null && removeSourceBranch.value,
    squash: offered?.squash === 'always' || (offered?.squash !== 'never' && squash.value),
    mergeAfter: offered?.mergeAfter && mergeAfter.value ? mergeAfter.value : null,
    template: chosenTemplate.value?.name ?? null
  }
}

/**
 * Does something that leaves what the person wrote, asking first when they changed it.
 * @param then What is done.
 */
async function leave (then: () => void): Promise<void> {
  const changed = compared.value && !created.value && pristine.value !== null && JSON.stringify(input()) !== pristine.value
  if (changed && !await confirm({ title: `Discard this ${noun.value}?`, body: `What was written and chosen for the ${noun.value} is lost.`, confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) {
    return
  }
  then()
}

/**
 * Compares the branches chosen and shows the form filled for them.
 */
function compare (): void {
  if (!uncomparable.value) {
    void read(source.value[0], target.value[0])
  }
}

/**
 * Goes back to the choice of the branches.
 */
function changeBranches (): void {
  void leave(() => {
    compared.value = false
    pristine.value = null
  })
}

/**
 * Opens the pull request once the person confirms it, or sets again the fields the forge refused once it was opened,
 * telling why it refuses.
 */
async function create (): Promise<void> {
  if (creating.value || (!created.value && blocked.value)) {
    return
  }
  if (!created.value && !await confirm({
    title: `Open this ${noun.value}?`,
    body: `“${title.value.trim()}”, from ${source.value[0]} into ${target.value[0]}${draft.value ? ', as a draft' : ''}.`,
    confirmLabel: draft.value ? 'Open as draft' : `Open the ${noun.value}`,
    safe: true
  })) {
    return
  }
  if (creating.value || (!created.value && blocked.value)) {
    return
  }
  creating.value = true
  const answer = await forgeListsStore.createPullRequest(props.pullsKey, input(), created.value?.number ?? null)
  creating.value = false
  error.value = answer.error
  if (answer.pullRequest) {
    created.value = { ...answer.pullRequest, failures: answer.failures }
  }
}

/**
 * Opens a pull request, the window then closed.
 * @param pullRequest The pull request.
 * @param pullRequest.number Its number.
 * @param pullRequest.url Its address on the forge.
 */
function show (pullRequest: { number: number, url: string }): void {
  emit('open', pullRequest)
  open.value = false
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] flex-col gap-4 overflow-hidden rounded-lg border p-6 shadow-lg sm:max-w-6xl"
        :class="compared && !created && 'sm:h-[calc(100dvh-2rem)]'"
        :data-forge-key="pullsKey"
        :data-forge-provider="provider"
        :data-forge-url="baseUrl"
        @escape-key-down="event => { const handled = event.defaultPrevented; event.preventDefault(); if (!handled && !creating) leave(() => (open = false)) }"
        @interact-outside.prevent
      >
        <div
          ref="layer"
          class="contents"
        />
        <DialogTitle class="flex items-center gap-2 text-lg font-semibold">
          <template v-if="created">
            {{ provider === "gitlab" ? "Merge request" : "Pull request" }} {{ forgeItemReference(provider, "pullRequests", created.number) }} opened
          </template>
          <template v-else>
            New {{ noun }}
          </template>
        </DialogTitle>
        <DialogDescription class="sr-only">
          Opens a {{ noun }} in the repository on the forge.
        </DialogDescription>
        <div
          v-if="created"
          class="space-y-3 text-sm"
        >
          <div
            v-if="created.failures.length"
            class="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3"
          >
            <p class="font-medium">
              The forge refused to set some fields:
            </p>
            <p
              v-for="failure in created.failures"
              :key="failure"
              class="text-xs text-destructive"
            >
              {{ failure }}
            </p>
          </div>
          <p
            v-if="error"
            class="text-destructive"
          >
            {{ error }}
          </p>
          <div class="flex justify-end gap-2">
            <Button
              v-if="created.failures.length"
              variant="outline"
              class="gap-1.5"
              :disabled="creating"
              @click="create"
            >
              <LoaderCircle
                v-if="creating"
                class="size-4 animate-spin"
              />
              Try again
            </Button>
            <DialogClose as-child>
              <Button variant="ghost">
                Close
              </Button>
            </DialogClose>
            <Button @click="show(created)">
              Show the {{ noun }}
            </Button>
          </div>
        </div>
        <div
          v-else-if="!compared"
          class="space-y-4 text-sm"
        >
          <div class="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <div class="flex min-w-0 flex-col gap-1.5">
              <span class="text-xs text-muted-foreground">Source branch</span>
              <ForgeFilterMenu
                v-model="source"
                block
                :integration="pullsKey"
                field="branches"
                name="Branches"
                :label="source[0] ?? 'Choose a branch'"
              />
            </div>
            <ArrowRight class="mb-2 hidden size-4 text-muted-foreground sm:block" />
            <div class="flex min-w-0 flex-col gap-1.5">
              <span class="text-xs text-muted-foreground">Target branch</span>
              <ForgeFilterMenu
                v-model="target"
                block
                :integration="pullsKey"
                field="branches"
                name="Branches"
                :label="target[0] ?? 'Choose a branch'"
              />
            </div>
          </div>
          <p
            v-if="form?.error"
            class="text-destructive"
          >
            {{ form.error }}
          </p>
          <div class="flex items-center justify-end gap-2">
            <span
              v-if="uncomparable"
              class="mr-auto text-xs text-muted-foreground"
            >{{ uncomparable }}</span>
            <DialogClose as-child>
              <Button variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button
              class="gap-1.5"
              :disabled="uncomparable !== null || form === null"
              @click="compare"
            >
              <LoaderCircle
                v-if="form === null"
                class="size-4 animate-spin"
              />
              Compare branches and continue
            </Button>
          </div>
        </div>
        <div
          v-else-if="form"
          class="-mx-1 grid min-h-0 flex-1 gap-x-6 gap-y-4 overflow-y-auto px-1 text-sm sm:grid-cols-[minmax(0,1fr)_16rem] sm:grid-rows-[minmax(0,1fr)_auto] sm:overflow-hidden"
        >
          <div class="-m-1 flex min-h-0 min-w-0 flex-col gap-4 p-1 sm:overflow-y-auto">
            <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span class="rounded-md bg-muted px-2 py-0.5 font-mono">{{ source[0] }}</span>
              <ArrowRight class="size-3.5" />
              <span class="rounded-md bg-muted px-2 py-0.5 font-mono">{{ target[0] }}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                class="h-auto gap-1 px-1 text-xs"
                @click="changeBranches"
              >
                <ArrowLeft class="size-3" />
                Change branches
              </Button>
            </div>
            <div
              v-if="form.existing"
              class="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2"
            >
              <span>A {{ noun }} is already open between these branches:</span>
              <button
                type="button"
                class="flex items-center gap-1 font-medium hover:underline"
                @click="show(form.existing)"
              >
                {{ forgeItemReference(provider, "pullRequests", form.existing.number) }}
                <ExternalLink class="size-3.5 text-muted-foreground" />
              </button>
            </div>
            <label class="flex flex-col gap-1.5">
              <span class="text-xs text-muted-foreground">Title</span>
              <Input
                v-model="title"
                class="h-8"
              />
            </label>
            <label class="flex items-center gap-2">
              <Checkbox v-model="draft" />
              Mark as draft
            </label>
            <div
              v-if="form.templates.length"
              class="flex flex-wrap items-end gap-3"
            >
              <label class="flex min-w-48 flex-col gap-1.5">
                <span class="text-xs text-muted-foreground">Template</span>
                <Select
                  :model-value="template"
                  :options="templateOptions"
                  @update:model-value="value => applyTemplate(value ?? NO_TEMPLATE)"
                />
              </label>
              <Button
                v-if="chosenTemplate"
                type="button"
                variant="ghost"
                size="sm"
                class="h-8"
                @click="applyTemplate(template)"
              >
                Reset template
              </Button>
            </div>
            <nav
              class="flex shrink-0 gap-1 border-b"
              aria-label="Parts of the form"
            >
              <button
                v-for="entry in TABS"
                :key="entry"
                type="button"
                class="-mb-px flex items-center gap-1.5 border-b-2 px-3 py-1.5"
                :class="tab === entry ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
                :aria-current="tab === entry ? 'page' : undefined"
                @click="tab = entry"
              >
                {{ entry === "description" ? "Description" : entry === "commits" ? "Commits" : "Changes" }}
                <span
                  v-if="entry !== 'description'"
                  class="rounded-full bg-muted px-1.5 text-[11px] tabular-nums"
                >{{ entry === "commits" ? comparison?.commits.length ?? 0 : comparison?.files.length ?? 0 }}</span>
              </button>
            </nav>
            <ForgeComposer
              v-if="tab === 'description'"
              v-model="body"
              class="min-h-64 flex-1"
              fill
              :placeholder="`Describe the ${noun}`"
              :repository="{ forgeKey: pullsKey, provider, kind: 'pullRequests', baseUrl }"
            />
            <div
              v-else-if="tab === 'commits'"
              class="min-h-0 flex-1 overflow-y-auto rounded-md border"
            >
              <p
                v-if="!commits.length"
                class="px-3 py-2 text-muted-foreground"
              >
                The source branch brings no commit to the target branch.
              </p>
              <div
                v-for="commit in commits"
                :key="commit.hash"
                class="flex items-start gap-3 border-b px-3 py-2 last:border-b-0"
              >
                <div class="min-w-0 flex-1">
                  <p class="font-medium break-words">
                    {{ commit.subject }}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    <GitCommitAuthor
                      :repository="gitStore.repositoryShowing(pullsKey)?.id ?? null"
                      :commit="commit"
                    /> · {{ formatRelativeDate(new Date(commit.date).toISOString()) }}
                  </p>
                </div>
                <span class="shrink-0 font-mono text-xs text-muted-foreground">{{ shortHash(commit.hash) }}</span>
              </div>
            </div>
            <GitChangeColumns
              v-else
              v-model:file="file"
              class="min-h-0 flex-1"
              auto-save-id="devtool-forge-new-pull-request"
              :commits="null"
              :files="comparison?.files ?? []"
              :truncated="comparison?.truncated"
              :content="diff?.content ?? null"
              :diff-error="diff?.error"
            />
          </div>
          <div
            v-if="fields"
            class="-m-1 flex min-w-0 flex-col gap-3 p-1 sm:overflow-y-auto"
          >
            <div
              v-if="fields.assignees"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Assignees</span>
              <ForgeFilterMenu
                v-model="assignees"
                block
                :integration="pullsKey"
                field="users"
                name="Assignees"
                :label="assignees.length ? assignees.map(name => `@${name}`).join(', ') : 'None'"
                :multiple="fields.multipleAssignees"
              />
            </div>
            <div
              v-if="fields.reviewers"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Reviewers</span>
              <ForgeFilterMenu
                v-model="reviewers"
                block
                :integration="pullsKey"
                field="users"
                name="Reviewers"
                :label="reviewers.length ? reviewers.map(name => `@${name}`).join(', ') : 'None'"
                multiple
              />
            </div>
            <div
              v-if="fields.labels"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Labels</span>
              <ForgeFilterMenu
                v-model="labels"
                block
                :integration="pullsKey"
                field="labels"
                name="Labels"
                :label="labels.length ? labels.join(', ') : 'None'"
                multiple
              />
            </div>
            <div
              v-if="fields.milestone"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Milestone</span>
              <ForgeFilterMenu
                v-model="milestone"
                block
                :integration="pullsKey"
                field="milestones"
                name="Milestones"
                :label="milestone[0] ?? 'None'"
              />
            </div>
            <label
              v-if="fields.mergeAfter"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Merge after</span>
              <Input
                v-model="mergeAfter"
                type="datetime-local"
                class="h-8 text-xs"
              />
            </label>
            <div
              v-if="fields.removeSourceBranch !== null || fields.squash !== 'never'"
              class="flex flex-col gap-2"
            >
              <span class="text-xs text-muted-foreground">Merge options</span>
              <label
                v-if="fields.removeSourceBranch !== null"
                class="flex items-start gap-2"
              >
                <Checkbox
                  v-model="removeSourceBranch"
                  class="mt-0.5"
                />
                Delete the source branch when merged
              </label>
              <label
                v-if="fields.squash !== 'never'"
                class="flex items-start gap-2"
              >
                <Checkbox
                  :model-value="fields.squash === 'always' || squash"
                  :disabled="fields.squash === 'always'"
                  class="mt-0.5"
                  @update:model-value="checked => (squash = checked === true)"
                />
                {{ fields.squash === "always" ? "Commits are squashed when merged, as the project requires" : "Squash the commits when merged" }}
              </label>
            </div>
          </div>
          <div class="space-y-2 sm:col-span-2">
            <p
              v-if="error"
              class="text-sm text-destructive"
            >
              {{ error }}
            </p>
            <div class="flex items-center justify-end gap-2">
              <span
                v-if="blocked"
                class="mr-auto text-xs text-muted-foreground"
              >{{ blocked }}</span>
              <Button
                type="button"
                variant="ghost"
                :disabled="creating"
                @click="leave(() => (open = false))"
              >
                Cancel
              </Button>
              <Button
                type="button"
                class="gap-1.5"
                :disabled="creating || blocked !== null"
                @click="create"
              >
                <LoaderCircle
                  v-if="creating"
                  class="size-4 animate-spin"
                />
                {{ draft ? "Open as draft" : `Open the ${noun}` }}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmAsked?.title ?? ''"
      :confirm-label="confirmAsked?.confirmLabel ?? ''"
      :cancel-label="confirmAsked?.cancelLabel"
      :safe="confirmAsked?.safe"
      @confirm="confirmAccept"
    >
      {{ confirmAsked?.body }}
    </ConfirmDialog>
  </DialogRoot>
</template>

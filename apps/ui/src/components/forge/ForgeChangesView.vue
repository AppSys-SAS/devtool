<script setup lang="ts">
import { computed, inject, ref, shallowRef, watch } from 'vue'
import { LoaderCircle, X } from '@lucide/vue'
import type { ForgeChangesTarget, ForgeDiscussion } from '@appsys-sas/devtool-shared'
import { forgeChangesTargetName } from '@appsys-sas/devtool-shared'
import type { DiffAnchor, DiffCommentTarget } from '@/components/DiffEditor.vue'
import ForgeComposer, { type ForgeComposerOptions } from '@/components/forge/ForgeComposer.vue'
import ForgeReviewBar from '@/components/forge/ForgeReviewBar.vue'
import ForgeThread from '@/components/forge/ForgeThread.vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import { Button } from '@/components/ui/button'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { shortHash } from '@/lib/git'
import forgeItemsStore from '@/stores/forge-items'
import forgeListsStore from '@/stores/forge-lists'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The key of the items of the integration. */
  forgeKey: string
  /** The number of the pull request. */
  number: number
}>()

/** Which changes of the pull request are shown, null for the whole pull request. */
const target = defineModel<ForgeChangesTarget | null>('target', { default: null })
const context = inject(FORGE_ITEM_CONTEXT, null)
const file = ref<string | null>(null)
const whole = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)
/** The commits of the pull request, the newest first. */
const commits = computed(() => [...(whole.value?.commits ?? [])].reverse())
const changes = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, target.value)] ?? null)
const diff = computed(() => (file.value === null ? null : gitStore.forgeDiffs.value[`${forgeChangesKey(props.forgeKey, props.number, target.value)}\0${file.value}`] ?? null))
const detail = computed(() => forgeListsStore.itemOf(props.forgeKey, props.number)?.detail ?? null)
/** Whether the lines of the diff may be commented on: the whole pull request is shown and the person may comment. */
const commentable = computed(() => context !== null && target.value === null && detail.value?.permissions.comment === true)

/**
 * The commits of the pull request the changes shown are made of, from the oldest to the newest, null when they are
 * not a run of its commits.
 */
const chosen = computed((): { first: string, last: string } | null => {
  const shown = target.value
  if (!shown) {
    return null
  }
  const from = shown.type === 'range' ? shown.from : shown.from ?? changes.value?.base
  const to = shown.type === 'range' ? shown.to : changes.value?.head
  const first = commits.value.find(entry => entry.parents[0] === from)
  const last = commits.value.find(entry => entry.hash === to)
  return first && last ? { first: first.hash, last: last.hash } : null
})

/** What the changes shown are: a version of the pull request, or changes that are not a run of its commits. */
const described = computed(() => {
  const shown = target.value
  if (!shown || (shown.type === 'range' && chosen.value)) {
    return null
  }
  if (shown.type === 'version') {
    return shown.from ? `Version ${shown.version} compared with ${shortHash(shown.from)}` : `Version ${shown.version} of the diff`
  }
  return `Changes from ${shortHash(shown.from)} to ${shortHash(shown.to)}`
})

/** The discussions about the lines of the file chosen, as the code shown places them, those outdated left out. */
const threads = computed((): (ForgeDiscussion & { position: NonNullable<ForgeDiscussion['position']> & { line: number } })[] => {
  if (target.value !== null || file.value === null) {
    return []
  }
  const events = forgeItemsStore.timelineOf(props.forgeKey, props.number)?.events ?? []
  return events
    .flatMap(event => (event.type === 'discussion' ? [event.discussion] : event.type === 'review' ? event.discussions : []))
    .filter((discussion): discussion is ForgeDiscussion & { position: NonNullable<ForgeDiscussion['position']> & { line: number } } =>
      discussion.position !== null && discussion.position.path === file.value && !discussion.position.outdated && discussion.position.line !== null)
})

/** The lines the person is writing a comment on, in the file it was started on. */
const draft = ref<{ path: string, target: DiffCommentTarget } | null>(null)

const anchors = computed((): DiffAnchor[] => [
  ...threads.value.map(discussion => ({ key: discussion.id, side: discussion.position.side, line: discussion.position.line })),
  ...(draft.value && draft.value.path === file.value ? [{ key: 'draft', side: draft.value.target.side, line: draft.value.target.end.line }] : [])
])

/** The element of each place under a line the page shows a discussion or the comment being written in. */
const zones = shallowRef<Record<string, HTMLElement>>({})

/**
 * Sends the comment being written on lines, at once or waiting in the review of the person.
 * @param body The comment, in Markdown.
 * @param options Whether it waits in the review.
 * @returns Why the forge refused it, null once sent.
 */
function comment (body: string, options: ForgeComposerOptions): Promise<string | null> {
  const written = draft.value
  const change = changes.value?.files.find(entry => entry.path === written?.path)
  if (!context || !written) {
    return Promise.resolve('Nothing can be sent here')
  }
  return context.act({
    type: 'codeComment',
    target: { path: written.path, oldPath: change?.from ?? null, side: written.target.side, end: written.target.end, start: written.target.start },
    body,
    pending: options.pending
  })
}

/**
 * Writes the block suggesting a change of the lines commented, holding their code to edit: GitLab names how many
 * lines above the commented one it replaces, GitHub replaces the lines commented.
 * @param lines The lines commented.
 * @returns The block.
 */
function suggestionOf (lines: DiffCommentTarget): string {
  const above = lines.start ? lines.end.line - lines.start.line : 0
  const fence = context?.provider === 'gitlab' ? `\`\`\`suggestion:-${above}+0` : '```suggestion'
  return `${fence}\n${lines.code}\n\`\`\`\n`
}

/**
 * Shows the changes of the commits chosen in the column of commits: from the parent of the oldest to the newest.
 * @param commit The commit chosen first, null for the whole pull request.
 * @param through The other end of the commits chosen, null for the commit alone.
 */
function choose (commit: string | null, through: string | null): void {
  const ends = [commit, through ?? commit].map(hash => commits.value.findIndex(entry => entry.hash === hash))
  const newest = commits.value[Math.min(...ends)]
  const oldest = commits.value[Math.max(...ends)]
  const from = oldest?.parents[0]
  target.value = commit === null || !newest || !from ? null : { type: 'range', from, to: newest.hash }
}

watch([() => props.forgeKey, () => props.number], () => {
  target.value = null
  file.value = null
  draft.value = null
})
watch(() => forgeChangesTargetName(target.value), () => {
  file.value = null
  if (target.value !== null && !changes.value) {
    wsStore.forgeChangesRead(props.forgeKey, props.number, target.value)
  }
}, { immediate: true })
watch(changes, value => {
  if (value && (file.value === null || !value.files.some(entry => entry.path === file.value))) {
    file.value = value.files[0]?.path ?? null
  }
}, { immediate: true })
watch([file, () => forgeChangesTargetName(target.value), diff], ([path, , read]) => {
  if (path !== null && !read) {
    wsStore.forgeDiffRead(props.forgeKey, props.number, target.value, path)
  }
}, { immediate: true })
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    <ForgeReviewBar
      v-if="commentable && detail?.pullRequest"
      :pending="detail.pullRequest.pendingComments"
      :approvable="detail.permissions.approve"
    />
    <div
      v-if="described"
      class="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm"
    >
      <LoaderCircle
        v-if="!changes"
        class="size-3.5 shrink-0 animate-spin text-muted-foreground"
      />
      <span class="min-w-0 flex-1 truncate">{{ described }}{{ changes ? "" : ": reading the files" }}</span>
      <Button
        size="sm"
        variant="ghost"
        class="h-7 gap-1.5"
        @click="target = null"
      >
        <X class="size-3.5" />
        All changes
      </Button>
    </div>
    <GitChangeColumns
      v-model:file="file"
      class="flex-1"
      auto-save-id="devtool-git-pr-files"
      ranges
      :commit="chosen?.last ?? null"
      :through="chosen && chosen.first !== chosen.last ? chosen.first : null"
      :commits="commits"
      :files="changes?.files ?? null"
      :files-error="changes?.error"
      :truncated="changes?.truncated"
      :content="diff?.content ?? null"
      :diff-error="diff?.error"
      :anchors="anchors"
      :commentable="commentable"
      @update:commit="commit => choose(commit, null)"
      @update:through="through => choose(chosen?.last ?? null, through)"
      @zones="elements => zones = elements"
      @comment="lines => file && (draft = { path: file, target: lines })"
    />
    <template
      v-for="discussion in threads"
      :key="discussion.id"
    >
      <Teleport
        v-if="zones[discussion.id]"
        :to="zones[discussion.id]"
      >
        <ForgeThread
          :discussion="discussion"
          :base-url="context?.baseUrl ?? ''"
          :media="forgeItemsStore.timelineOf(forgeKey, number)?.media ?? {}"
          in-diff
        />
      </Teleport>
    </template>
    <Teleport
      v-if="draft && zones.draft"
      :to="zones.draft"
    >
      <div class="rounded-lg border bg-card p-2 shadow-sm">
        <p class="mb-1 text-xs text-muted-foreground">
          Comment on {{ draft.target.start ? `lines ${draft.target.start.line} to ${draft.target.end.line}` : `line ${draft.target.end.line}` }}
          {{ draft.target.side === "old" ? "of the code removed" : "" }}
        </p>
        <ForgeComposer
          submit-label="Add comment now"
          :review-label="detail?.pullRequest?.pendingComments ? 'Add to review' : 'Start a review'"
          :suggestion="draft.target.side === 'new' ? suggestionOf(draft.target) : undefined"
          placeholder="Comment on the code, in Markdown"
          cancellable
          :send="comment"
          @cancel="draft = null"
          @sent="draft = null"
        />
      </div>
    </Teleport>
  </div>
</template>

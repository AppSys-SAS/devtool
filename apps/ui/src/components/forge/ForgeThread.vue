<script setup lang="ts">
import { computed, inject, nextTick, ref, useTemplateRef, watch } from 'vue'
import { computedAsync } from '@vueuse/core'
import { ChevronDown, ChevronRight, FileCode } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import type { ForgeAction, ForgeDiscussion } from '@appsys-sas/devtool-shared'
import ForgeComposer, { type ForgeComposerOptions } from '@/components/forge/ForgeComposer.vue'
import ForgeNoteView from '@/components/forge/ForgeNoteView.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { pendingNote } from '@/lib/forge-pending'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { hoverUsername } from '@/lib/forge-hover'
import appearanceStore from '@/stores/appearance'

const props = defineProps<{
  discussion: ForgeDiscussion
  /** The address the links of the discussion are relative to. */
  baseUrl: string
  /** The address of the devtool serving each file uploaded to the forge. */
  media: Record<string, string>
  /** Whether it is shown inside the diff of its file, which already shows the file and the code. */
  inDiff?: boolean
}>()

/** The most lines of the change ending at the line commented shown above a discussion about the code. */
const EXCERPT_LINES = 20

/** The header of a hunk of a unified diff, giving the first old and new line numbers it holds. */
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

const context = inject(FORGE_ITEM_CONTEXT, null)
const composer = useTemplateRef<InstanceType<typeof ForgeComposer>>('composer')
const replying = ref(false)
/** The place the reply to the discussion is written in, the devtool keeping it there until it is sent or cancelled. */
const replySlot = computed(() => `reply:${props.discussion.id}`)

watch(() => context?.draftOf(replySlot.value) ?? null, draft => {
  if (draft !== null) {
    replying.value = true
  }
}, { immediate: true })
const resolving = ref(false)
const error = ref<string | null>(null)
/** Whether the thread is unfolded, open while it is not resolved unless the person chose otherwise. */
const unfolded = useKeptState(() => `forge-thread-open:${context?.forgeKey ?? ''}:${props.discussion.id}`, () => !props.discussion.resolved, isBoolean)

/**
 * Follows the person unfolding or folding the thread.
 * @param event The toggle of its element.
 */
function followToggle (event: Event): void {
  if (event.currentTarget instanceof HTMLDetailsElement && event.currentTarget.open !== unfolded.value) {
    unfolded.value = event.currentTarget.open
  }
}

watch(() => props.discussion.resolved, resolved => {
  unfolded.value = !resolved
})

/** Whether the thread may be resolved by opening an issue about it, as GitLab offers for merge requests. */
const issueResolvable = computed(() => context?.provider === 'gitlab' && !props.discussion.resolved)

/**
 * Replies to the discussion, resolving it, or opening it again, when asked.
 * @param body The text, in Markdown.
 * @param options Whether only the members of the project see it, whether it waits in the review, and whether the
 * discussion is resolved with it.
 * @returns Why the forge refused it, null once sent.
 */
function reply (body: string, options: ForgeComposerOptions): Promise<string | null> {
  if (!context) {
    return Promise.resolve('Nothing can be sent here')
  }
  const resolve = options.resolve ? !props.discussion.resolved : null
  return context.act({ type: 'comment', body, internal: options.internal, discussionId: props.discussion.id, thread: false, pending: options.pending, resolve })
}

/**
 * The words of the button keeping the reply in the review of the person, where the forge allows it: any thread of a
 * merge request of GitLab, a thread about the code on GitHub.
 */
const reviewLabel = computed(() => {
  const reviewable = context?.kind === 'pullRequests' && (context.provider === 'gitlab' || props.discussion.position !== null)
  if (!reviewable) {
    return undefined
  }
  return context.reviewing ? 'Add to review' : 'Start a review'
})

/** Whether its notes may be quoted: in a reply to it, or in a comment on the item when it takes no reply. */
const quotable = computed(() => context !== null && (props.discussion.canReply || context.permissions?.comment === true))

/**
 * Adds a quote of a note to the reply, opened for it, or to the comment on the item when the discussion takes no reply.
 * @param block The Markdown of the quote.
 */
async function quote (block: string): Promise<void> {
  if (!props.discussion.canReply) {
    await context?.quote(block)
    return
  }
  replying.value = true
  await nextTick()
  await composer.value?.append(block)
}

/**
 * Does something to the discussion, telling why the forge refused it.
 * @param action What is done.
 */
async function run (action: ForgeAction): Promise<void> {
  if (!context || resolving.value) {
    return
  }
  resolving.value = true
  error.value = await context.act(action)
  resolving.value = false
}

/**
 * Resolves the discussion, or opens it again.
 */
function resolve (): void {
  void run({ type: 'resolve', discussionId: props.discussion.id, resolved: !props.discussion.resolved })
}

/**
 * Opens an issue about the discussion, which resolves it.
 */
function resolveWithIssue (): void {
  void run({ type: 'resolveWithIssue', discussionId: props.discussion.id })
}

const position = computed(() => props.discussion.position)
/** The notes of the discussion, followed by the replies to it waiting in the review of the person. */
const notes = computed(() => [
  ...props.discussion.notes,
  ...(context?.pending ?? []).filter(comment => comment.discussionId === props.discussion.id).map(pendingNote)
])
const replies = computed(() => notes.value.length - 1)
/** Whether the discussion is a single comment about the item, shown as a comment rather than a thread. */
const comment = computed(() => position.value === null && !props.discussion.resolvable && notes.value.length === 1)

const lines = computed(() => {
  const at = position.value
  if (!at?.line) {
    return ''
  }
  return at.startLine ? `:${at.startLine}-${at.line}` : `:${at.line}`
})

/**
 * The last lines of the change up to the line commented: each with its mark, its code, and its number in the new
 * version, or in the old one for a line removed.
 */
const excerpt = computed(() => {
  const hunk = position.value?.diffHunk
  if (!hunk) {
    return []
  }
  let oldLine: number | null = null
  let newLine: number | null = null
  const numbered = hunk.split('\n').flatMap(line => {
    const header = HUNK_HEADER.exec(line)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[2])
      return []
    }
    const mark = line[0] === '+' || line[0] === '-' ? line[0] : ' '
    const entry = {
      mark,
      code: line.slice(1),
      number: mark === '-' ? oldLine : newLine,
      class: mark === '+' ? 'bg-emerald-500/15' : mark === '-' ? 'bg-red-500/15' : ''
    }
    oldLine = oldLine === null || mark === '+' ? oldLine : oldLine + 1
    newLine = newLine === null || mark === '-' ? newLine : newLine + 1
    return [entry]
  })
  return numbered.slice(-EXCERPT_LINES)
})

/** The code of the lines of the excerpt colored in HTML for the language of the file, null for a language unknown. */
const colored = computedAsync(async () => {
  const lines = excerpt.value
  const extension = /\.([^./]+)$/.exec(position.value?.path ?? '')?.[1] ?? ''
  if (!lines.length || !extension) {
    return null
  }
  const monaco = await import('@/lib/monaco')
  const language = monaco.languageNamed(extension)
  if (!language) {
    return null
  }
  monaco.applyEditorTheme(appearanceStore.editorTheme.value)
  const html = await monaco.editor.colorize(lines.map(line => line.code).join('\n'), language, {})
  return html.split('<br/>')
}, null)
</script>

<template>
  <article
    v-if="comment"
    class="rounded-lg border bg-card shadow-xs"
  >
    <ForgeNoteView
      :note="notes[0]"
      :base-url="baseUrl"
      :media="media"
      :replyable="context !== null && discussion.canReply"
      :quotable="quotable"
      @reply="replying = true"
      @quote="quote"
    />
    <div
      v-if="context && replying"
      class="border-t bg-muted/20 px-4 py-2"
    >
      <ForgeComposer
        ref="composer"
        :submit-label="reviewLabel ? 'Add comment now' : 'Reply'"
        placeholder="Reply"
        :internal="context.provider === 'gitlab' && context.permissions?.internal === true"
        :review-label="reviewLabel"
        :draft-slot="replySlot"
        :state-key="`${context.forgeKey}:${replySlot}`"
        cancellable
        :send="reply"
        @cancel="replying = false"
        @sent="replying = false"
      />
    </div>
  </article>
  <details
    v-else
    class="group scroll-mt-4 overflow-hidden rounded-lg border bg-card shadow-xs"
    :open="unfolded"
    :data-unresolved="discussion.resolvable && !discussion.resolved ? '' : undefined"
    @toggle="followToggle"
  >
    <summary class="flex cursor-pointer list-none items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground group-not-open:border-b-0">
      <ChevronRight class="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
      <FileCode
        v-if="position"
        class="size-3.5 shrink-0"
      />
      <code
        v-if="position"
        class="min-w-0 truncate text-[11px] text-foreground"
        :title="position.side === 'old' ? 'On the removed lines' : undefined"
      >{{ position.path }}{{ lines }}</code>
      <span
        v-else
        class="font-medium text-foreground"
      ><span :data-forge-user="hoverUsername(discussion.notes[0]?.author)">{{ discussion.notes[0]?.author?.name ?? "Someone" }}</span> started a thread</span>
      <Badge
        v-if="position?.outdated"
        variant="outline"
        class="text-[10px] text-muted-foreground"
      >
        Outdated
      </Badge>
      <Badge
        v-if="discussion.resolved"
        variant="outline"
        class="border-transparent bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-400"
        :title="discussion.resolvedBy ? `Resolved by ${discussion.resolvedBy.name}` : undefined"
        :data-forge-user="hoverUsername(discussion.resolvedBy)"
        data-forge-note="Resolved the thread"
      >
        Resolved
      </Badge>
      <span
        v-if="replies > 0"
        class="ml-auto"
      >{{ replies }} repl{{ replies > 1 ? "ies" : "y" }}</span>
    </summary>
    <div
      v-if="excerpt.length && !inDiff"
      class="border-b font-mono text-xs leading-5"
    >
      <div
        v-for="(line, index) in excerpt"
        :key="index"
        class="flex"
        :class="[line.class, index === excerpt.length - 1 && 'outline outline-1 -outline-offset-1 outline-amber-500']"
      >
        <span class="w-12 shrink-0 border-r pr-2 text-right text-muted-foreground/70 select-none">{{ line.number ?? "" }}</span>
        <span class="w-5 shrink-0 text-center text-muted-foreground select-none">{{ line.mark }}</span>
        <!-- eslint-disable vue/no-v-html -- written by the tokenizer of the editor, which escapes the code -->
        <code
          v-if="colored?.[index] !== undefined"
          class="min-w-0 flex-1 pr-3 break-all whitespace-pre-wrap"
          v-html="colored[index] || ' '"
        />
        <!-- eslint-enable vue/no-v-html -->
        <code
          v-else
          class="min-w-0 flex-1 pr-3 break-all whitespace-pre-wrap"
        >{{ line.code || " " }}</code>
      </div>
    </div>
    <div class="divide-y">
      <ForgeNoteView
        v-for="note in notes"
        :key="note.id"
        :note="note"
        :base-url="baseUrl"
        :media="media"
        :replyable="context !== null && discussion.canReply"
        :quotable="quotable"
        @reply="replying = true"
        @quote="quote"
      />
    </div>
    <div
      v-if="context && (discussion.canReply || discussion.canResolve)"
      class="flex items-center gap-2 border-t bg-muted/20 px-4 py-2"
    >
      <ForgeComposer
        v-if="replying"
        ref="composer"
        class="min-w-0 flex-1"
        :submit-label="reviewLabel ? 'Add comment now' : 'Reply'"
        placeholder="Reply"
        :internal="context.provider === 'gitlab' && context.permissions?.internal === true"
        :review-label="reviewLabel"
        :resolve-label="discussion.canResolve ? (discussion.resolved ? 'Unresolve thread' : 'Resolve thread') : undefined"
        :draft-slot="replySlot"
        :state-key="`${context.forgeKey}:${replySlot}`"
        cancellable
        :send="reply"
        @cancel="replying = false"
        @sent="replying = false"
      />
      <template v-else>
        <button
          v-if="discussion.canReply"
          type="button"
          class="h-8 flex-1 rounded-md border bg-background px-3 text-left text-sm text-muted-foreground hover:border-ring"
          @click="replying = true"
        >
          Reply…
        </button>
        <div
          v-if="discussion.canResolve"
          class="flex shrink-0"
          :class="!discussion.canReply && 'ml-auto'"
        >
          <Button
            variant="outline"
            size="sm"
            class="h-8"
            :class="issueResolvable && 'rounded-r-none'"
            :disabled="resolving"
            @click="resolve"
          >
            {{ discussion.resolved ? "Unresolve thread" : "Resolve thread" }}
          </Button>
          <DropdownMenuRoot v-if="issueResolvable">
            <DropdownMenuTrigger as-child>
              <Button
                variant="outline"
                size="icon"
                class="size-8 rounded-l-none border-l-0"
                aria-label="More ways to resolve the thread"
                :disabled="resolving"
              >
                <ChevronDown class="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="end"
                :side-offset="4"
                class="z-50 min-w-48 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
              >
                <DropdownMenuItem
                  class="cursor-default rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent"
                  @select="resolveWithIssue"
                >
                  Resolve with a new issue
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </div>
      </template>
    </div>
    <p
      v-if="error"
      class="border-t px-4 py-1.5 text-xs text-destructive"
    >
      {{ error }}
    </p>
  </details>
</template>

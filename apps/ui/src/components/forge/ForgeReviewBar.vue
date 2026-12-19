<script setup lang="ts">
import { inject, ref, watch } from 'vue'
import { ChevronDown, MessageSquareDashed, Trash2 } from '@lucide/vue'
import type { ForgePendingComment, ForgeReviewEvent } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import Hint from '@/components/Hint.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import { Button } from '@/components/ui/button'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'

const props = defineProps<{
  /** Names the pull request, the states of the screen of the bar kept for the session under it. */
  stateKey: string
  /** Whether a review of the person waits to be submitted, holding comments or not yet. */
  reviewing: boolean
  /** How many comments of the review of the person wait to be submitted. */
  pending: number
  /** The comments of the review of the person waiting to be submitted, as many as the forge gives. */
  comments: ForgePendingComment[]
  /** Whether the person may approve the pull request. */
  approvable: boolean
}>()

const emit = defineEmits<{
  /** Asks to show a comment of the review where it stands in the changes. */
  open: [comment: ForgePendingComment]
}>()

/** The ways a review ends, with their words. */
const EVENTS: { value: ForgeReviewEvent, label: string, detail: string }[] = [
  { value: 'comment', label: 'Comment', detail: 'Submit general feedback without explicit approval' },
  { value: 'approve', label: 'Approve', detail: 'Submit feedback and approve these changes' },
  { value: 'requestChanges', label: 'Request changes', detail: 'Submit feedback that must be addressed before merging' }
]

const context = inject(FORGE_ITEM_CONTEXT, null)
const finishing = ref(false)

watch(() => context?.draftOf('review') ?? null, draft => {
  if (draft !== null) {
    finishing.value = true
  }
}, { immediate: true })
const discarding = ref(false)
const event = ref<ForgeReviewEvent>('comment')
const error = ref<string | null>(null)
/** Whether the comments of the review are listed. */
const listing = useKeptState(() => `forge-review-listing:${props.stateKey}`, () => false, isBoolean)

watch(() => props.comments.length, count => {
  if (!count) {
    listing.value = false
  }
})

/**
 * Tells where a comment of the review stands.
 * @param comment The comment.
 * @returns The file and its line, the file alone, or the item.
 */
function placeOf (comment: ForgePendingComment): string {
  if (comment.path === null) {
    return comment.reply ? 'Reply to a thread' : 'On the pull request'
  }
  const place = comment.line === null ? comment.path : `${comment.path}:${comment.line}`
  return comment.reply ? `${place} · reply` : place
}

/** The comments being taken out of the review, their buttons greyed meanwhile. */
const removing = ref<ReadonlySet<string>>(new Set())

/**
 * Takes a comment out of the review, unless it is being taken out already.
 * @param comment The comment.
 */
async function removeComment (comment: ForgePendingComment): Promise<void> {
  if (!context || removing.value.has(comment.id)) {
    return
  }
  removing.value = new Set([...removing.value, comment.id])
  error.value = await context.act({ type: 'deletePending', id: comment.id })
  removing.value = new Set([...removing.value].filter(id => id !== comment.id))
}

/**
 * Submits the review with its summary.
 * @param body The summary, in Markdown.
 * @returns Why the forge refused it, null once submitted.
 */
async function submit (body: string): Promise<string | null> {
  return context ? context.act({ type: 'submitReview', event: event.value, body }) : 'Nothing can be sent here'
}

/**
 * Throws away the comments waiting in the review.
 */
async function discard (): Promise<void> {
  if (context) {
    error.value = await context.act({ type: 'discardReview' })
  }
}
</script>

<template>
  <div class="rounded-md border bg-card">
    <ConfirmDialog
      v-model:open="discarding"
      title="Discard the review?"
      confirm-label="Discard"
      @confirm="discard"
    >
      <template v-if="pending">
        The {{ pending }} pending comment{{ pending === 1 ? "" : "s" }} will be deleted.
      </template>
      <template v-else>
        Your review, which holds no comment, will be deleted.
      </template>
    </ConfirmDialog>
    <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
      <MessageSquareDashed class="size-4 text-muted-foreground" />
      <button
        v-if="comments.length"
        type="button"
        class="flex flex-1 items-center gap-1 text-left hover:underline"
        :aria-expanded="listing"
        @click="listing = !listing"
      >
        <span><strong>{{ pending }}</strong> pending comment{{ pending === 1 ? "" : "s" }} in your review</span>
        <ChevronDown
          class="size-3.5 text-muted-foreground transition-transform"
          :class="listing && 'rotate-180'"
        />
      </button>
      <span
        v-else-if="reviewing"
        class="flex-1"
      >
        <strong>{{ pending }}</strong> pending comment{{ pending === 1 ? "" : "s" }} in your review
      </span>
      <span
        v-else
        class="flex-1 text-muted-foreground"
      >
        No review started
      </span>
      <Button
        v-if="reviewing"
        size="sm"
        variant="ghost"
        class="h-7"
        @click="discarding = true"
      >
        Discard
      </Button>
      <Button
        size="sm"
        class="h-7"
        @click="finishing = !finishing"
      >
        Finish your review
      </Button>
    </div>
    <ul
      v-if="listing && comments.length"
      class="max-h-60 divide-y overflow-y-auto border-t"
      aria-label="Your pending comments"
    >
      <li
        v-for="comment in comments"
        :key="comment.id"
        class="group/pending flex items-center gap-2 px-3 py-1.5 text-sm"
      >
        <button
          type="button"
          class="min-w-0 flex-1 text-left disabled:cursor-default"
          :disabled="comment.path === null && comment.discussionId === null"
          @click="emit('open', comment)"
        >
          <span class="block truncate font-mono text-xs text-muted-foreground group-hover/pending:text-foreground">
            {{ placeOf(comment) }}
          </span>
          <span class="block truncate">{{ comment.body.trim().split("\n")[0] || "(empty)" }}</span>
        </button>
        <Hint label="Delete this pending comment">
          <Button
            size="icon"
            variant="ghost"
            class="size-6 shrink-0 hover:text-destructive"
            aria-label="Delete this pending comment"
            :disabled="removing.has(comment.id)"
            @click="removeComment(comment)"
          >
            <Trash2 class="size-3.5" />
          </Button>
        </Hint>
      </li>
    </ul>
    <div
      v-if="finishing"
      class="space-y-2 border-t px-3 py-2"
    >
      <div
        class="flex flex-wrap gap-x-4 gap-y-1 text-sm"
        role="radiogroup"
        aria-label="How the review ends"
      >
        <label
          v-for="choice in EVENTS.filter(entry => entry.value !== 'approve' || approvable)"
          :key="choice.value"
          class="flex items-center gap-1.5"
          :title="choice.detail"
        >
          <input
            v-model="event"
            type="radio"
            :value="choice.value"
          >
          {{ choice.label }}
        </label>
      </div>
      <ForgeComposer
        submit-label="Submit review"
        placeholder="Leave a summary of your review"
        draft-slot="review"
        :state-key="`${stateKey}:review`"
        cancellable
        optional
        :send="submit"
        @cancel="finishing = false"
        @sent="finishing = false"
      />
    </div>
    <p
      v-if="error"
      class="border-t px-3 py-1.5 text-xs text-destructive"
    >
      {{ error }}
    </p>
  </div>
</template>

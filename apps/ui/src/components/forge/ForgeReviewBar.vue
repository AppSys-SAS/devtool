<script setup lang="ts">
import { inject, ref, watch } from 'vue'
import { MessageSquareDashed } from '@lucide/vue'
import type { ForgeReviewEvent } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import { Button } from '@/components/ui/button'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'

defineProps<{
  /** How many comments of the review of the person wait to be submitted. */
  pending: number
  /** Whether the person may approve the pull request. */
  approvable: boolean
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
      The {{ pending }} pending comment{{ pending === 1 ? "" : "s" }} will be deleted.
    </ConfirmDialog>
    <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
      <MessageSquareDashed class="size-4 text-muted-foreground" />
      <span class="flex-1">
        <strong>{{ pending }}</strong> pending comment{{ pending === 1 ? "" : "s" }} in your review
      </span>
      <Button
        v-if="pending"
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

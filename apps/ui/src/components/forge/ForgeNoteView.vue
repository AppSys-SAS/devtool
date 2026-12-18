<script setup lang="ts">
import { inject, ref, useTemplateRef, watch } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { EllipsisVertical, Pencil, Reply, Trash2 } from '@lucide/vue'
import type { ForgeNote } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import ForgeReactionPicker from '@/components/forge/ForgeReactionPicker.vue'
import ForgeReactions from '@/components/forge/ForgeReactions.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { formatRelativeDate } from '@/lib/format'

const props = defineProps<{
  note: ForgeNote
  /** The address the links of the note are relative to. */
  baseUrl: string
  /** The address of the devtool serving each file uploaded to the forge. */
  media: Record<string, string>
  /** Whether the note offers to reply to it. */
  replyable?: boolean
  /** Whether the note offers to quote it in a reply or a comment. */
  quotable?: boolean
}>()

const emit = defineEmits<{
  /** Asks to reply to the note. */
  reply: []
  /** Asks to quote the note in a reply or a comment, with the Markdown of the quote. */
  quote: [block: string]
}>()

const context = inject(FORGE_ITEM_CONTEXT, null)
const reactions = useTemplateRef<InstanceType<typeof ForgeReactions>>('reactions')
const editing = ref(false)

watch(() => context?.draftOf(`edit:${props.note.id}`) ?? null, draft => {
  if (draft !== null && props.note.canEdit) {
    editing.value = true
  }
}, { immediate: true })
const confirming = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)

/**
 * Deletes the note, once the person confirmed it.
 */
async function remove (): Promise<void> {
  if (!context || busy.value) {
    return
  }
  busy.value = true
  error.value = await context.act(props.note.pending ? { type: 'deletePending', id: props.note.id } : { type: 'deleteNote', noteId: props.note.id })
  busy.value = false
}

/**
 * Copies the address of the note on the forge, telling why when the clipboard refuses it.
 */
async function copyLink (): Promise<void> {
  if (!props.note.url) {
    return
  }
  try {
    await navigator.clipboard.writeText(props.note.url)
    error.value = null
  } catch (failure) {
    error.value = `Could not copy the link: ${failure instanceof Error ? failure.message : String(failure)}`
  }
}

/**
 * Applies a code suggestion of the note alone, in a commit the forge writes.
 * @param id The identifier of the suggestion.
 */
async function applySuggestion (id: string): Promise<void> {
  if (!context || busy.value) {
    return
  }
  busy.value = true
  error.value = await context.act({ type: 'applySuggestions', ids: [id], message: null })
  busy.value = false
}

/**
 * Asks to reply quoting the text of the note, each of its lines marked as quoted.
 */
function quote (): void {
  emit('quote', `${props.note.body.trim().split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')}\n\n`)
}

/**
 * Writes the new text of the note.
 * @param body The text, in Markdown.
 * @returns Why the forge refused it, null once written.
 */
async function save (body: string): Promise<string | null> {
  if (!context) {
    return 'Nothing can be changed here'
  }
  return context.act(props.note.pending ? { type: 'editPending', id: props.note.id, body } : { type: 'editNote', noteId: props.note.id, body })
}
</script>

<template>
  <div class="group/note flex gap-3 px-4 py-3">
    <ConfirmDialog
      v-model:open="confirming"
      title="Delete this comment?"
      confirm-label="Delete"
      @confirm="remove"
    >
      {{ note.pending ? "It is taken out of your review." : "The forge deletes it for everyone." }}
    </ConfirmDialog>
    <GitAuthorAvatar
      v-if="note.author"
      class="mt-0.5"
      :name="note.author.name"
      :email="note.author.username"
      :url="note.author.avatarUrl"
      :size="28"
    />
    <span
      v-else
      class="size-7 shrink-0 rounded-full bg-muted"
    />
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
        <a
          :href="note.author?.url ?? undefined"
          :data-forge-user="note.author?.username"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm font-semibold text-foreground hover:underline"
        >{{ note.author?.name ?? "Someone" }}</a>
        <span v-if="note.author">@{{ note.author.username }}</span>
        <template v-if="note.createdAt">
          <span>·</span>
          <span :title="new Date(note.createdAt).toLocaleString()">{{ formatRelativeDate(note.createdAt) }}</span>
        </template>
        <span v-if="note.edited">· edited</span>
        <Badge
          v-if="note.pending"
          variant="outline"
          class="border-transparent bg-sky-500/15 text-[10px] text-sky-700 dark:text-sky-400"
          title="Only you see it until you submit your review"
        >
          Pending
        </Badge>
        <Badge
          v-if="note.internal"
          variant="outline"
          class="border-transparent bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-400"
        >
          Internal
        </Badge>
        <span class="flex-1" />
        <Badge
          v-if="note.author && note.author.username === context?.author"
          variant="outline"
          class="text-[10px] text-muted-foreground"
          title="The author of this item"
        >
          Author
        </Badge>
        <Badge
          v-if="note.role"
          variant="outline"
          class="text-[10px] text-muted-foreground"
          :title="`${note.role} of this project`"
        >
          {{ note.role }}
        </Badge>
        <div
          v-if="context"
          class="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100"
        >
          <Button
            v-if="replyable"
            size="icon"
            variant="ghost"
            class="size-6"
            title="Reply"
            aria-label="Reply"
            @click="emit('reply')"
          >
            <Reply class="size-3.5" />
          </Button>
          <ForgeReactionPicker
            v-if="note.canReact"
            :reactions="note.reactions"
            @pick="(name, add) => reactions?.react(name, add)"
          />
          <template v-if="note.canEdit">
            <Button
              size="icon"
              variant="ghost"
              class="size-6"
              title="Edit"
              aria-label="Edit"
              @click="editing = true"
            >
              <Pencil class="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-6 hover:text-destructive"
              title="Delete"
              aria-label="Delete"
              :disabled="busy"
              @click="confirming = true"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </template>
          <DropdownMenuRoot>
            <DropdownMenuTrigger as-child>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                title="More actions"
                aria-label="More actions"
              >
                <EllipsisVertical class="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="end"
                :side-offset="4"
                class="z-50 min-w-40 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
              >
                <DropdownMenuItem
                  v-if="note.url"
                  class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                  @select="copyLink"
                >
                  Copy link
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="quotable && note.body.trim()"
                  class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                  @select="quote"
                >
                  Quote reply
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="note.url"
                  as="a"
                  :href="note.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="block cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                >
                  Open on the forge
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </div>
      </div>
      <ForgeComposer
        v-if="editing"
        class="mt-2"
        submit-label="Save"
        :initial="note.body"
        :draft-slot="`edit:${note.id}`"
        cancellable
        :send="body => save(body)"
        @cancel="editing = false"
        @sent="editing = false"
      />
      <MarkdownPreview
        v-else-if="note.html.trim() || note.body.trim()"
        compact
        :source="note.body"
        :html="note.html || undefined"
        :base-url="baseUrl"
        :media="media"
        :suggestions="note.suggestions"
      />
      <ul
        v-if="context && note.suggestions.length"
        class="mt-1 space-y-1"
      >
        <li
          v-for="(suggestion, index) in note.suggestions"
          :key="suggestion.id"
          class="flex flex-wrap items-center gap-2 text-xs"
        >
          <span
            v-if="note.suggestions.length > 1"
            class="text-muted-foreground"
          >Suggestion {{ index + 1 }}</span>
          <Badge
            v-if="suggestion.applied"
            variant="outline"
            class="border-emerald-600/40 text-emerald-700 dark:text-emerald-400"
          >
            Applied
          </Badge>
          <template v-else-if="suggestion.appliable">
            <Button
              size="sm"
              variant="outline"
              class="h-7 gap-1.5"
              :disabled="busy || context.suggestionBatch.includes(suggestion.id)"
              @click="applySuggestion(suggestion.id)"
            >
              Apply suggestion
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7"
              :disabled="busy"
              @click="context.toggleSuggestion(suggestion.id)"
            >
              {{ context.suggestionBatch.includes(suggestion.id) ? "Remove from batch" : "Add suggestion to batch" }}
            </Button>
          </template>
          <span
            v-else
            class="text-muted-foreground"
          >It cannot be applied anymore.</span>
        </li>
      </ul>
      <p
        v-if="error"
        class="mt-1 text-xs text-destructive"
      >
        {{ error }}
      </p>
      <ForgeReactions
        ref="reactions"
        class="mt-1"
        :reactions="note.reactions"
        :subject-id="note.id"
        :allowed="note.canReact"
      />
    </div>
  </div>
</template>

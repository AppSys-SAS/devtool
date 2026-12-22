<script setup lang="ts">
import { computed, inject, ref, useTemplateRef, watch } from 'vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, PopoverAnchor, PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { ChevronRight, EllipsisVertical, EyeOff, LoaderCircle, Pencil, Reply, Trash2 } from '@lucide/vue'
import { FORGE_HIDE_REASONS, type ForgeHideReason, type ForgeNote } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import ForgeNewIssueDialog from '@/components/forge/ForgeNewIssueDialog.vue'
import ForgeReactionPicker from '@/components/forge/ForgeReactionPicker.vue'
import ForgeReactions from '@/components/forge/ForgeReactions.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { FORGE_ITEM_CONTEXT } from '@/lib/forge-context'
import { hoverUsername } from '@/lib/forge-hover'
import { formatRelativeDate } from '@/lib/format'
import { TASK_NOT_FOUND, toggleTask } from '@/lib/markdown-tasks'
import forgeListsStore from '@/stores/forge-lists'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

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
 * Deletes the note: at once when it waits in the review of the person, once the person confirmed it otherwise.
 */
async function remove (): Promise<void> {
  if (!context || busy.value) {
    return
  }
  busy.value = true
  error.value = await context.act(props.note.pending ? { type: 'deletePending', id: props.note.id } : { type: 'deleteNote', noteId: props.note.id })
  busy.value = false
}

/** How each reason to hide a comment is named. */
const HIDE_LABELS: Record<ForgeHideReason, string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  offTopic: 'Off-topic',
  outdated: 'Outdated',
  duplicate: 'Duplicate',
  resolved: 'Resolved',
  lowQuality: 'Low quality'
}

/** The longest title an issue opened from a comment takes from its first line. */
const ISSUE_TITLE_LENGTH = 80

/**
 * Names a state of the screen of the note, kept for the session under it.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `forge-note-${name}:${context?.forgeKey ?? ''}:${props.note.id}`
}

/**
 * Tells whether a value read back is a place in a list, or null.
 * @param value The value.
 * @returns Whether it is one.
 */
function isPlaceOrNull (value: unknown): value is number | null {
  return value === null || (Number.isInteger(value) && Number(value) >= 0)
}

/** Whether the person chose to see the note once hidden. */
const revealed = useKeptState(() => stateName('revealed'), () => false, isBoolean)
const folded = computed(() => props.note.hidden !== null && !revealed.value)

/** Whether the list of the versions of the note is open. */
const versionsOpen = useKeptState(() => stateName('versions-open'), () => false, isBoolean)
/** The version of the note shown among its versions, null for none. */
const chosen = useKeptState(() => stateName('version'), () => null, isPlaceOrNull)
const versions = computed(() => (context ? forgeListsStore.noteVersions.value[`${context.forgeKey}\0${props.note.id}`] ?? null : null))

/**
 * Opens or closes the list of the versions of the note, reading them again when it opens.
 * @param shown Whether the list opens.
 */
function readVersions (shown: boolean): void {
  versionsOpen.value = shown
  chosen.value = null
  if (shown && context) {
    forgeListsStore.readNoteVersions(context.forgeKey, props.note.id)
  }
}

watch(wsStore.ready, ready => {
  if (ready && versionsOpen.value && context) {
    forgeListsStore.readNoteVersions(context.forgeKey, props.note.id)
  }
}, { immediate: true })

/** The integration listing the issues of the repository, null when it lists none. */
const issuesKey = computed(() => (context ? gitStore.integrationBeside(context.forgeKey, 'issues', context.kind) : null))
const newIssue = ref(false)
const issueTitle = computed(() => {
  const line = props.note.body.split('\n').map(text => text.replace(/^[\s#>*-]+/, '').replace(/\*\*|__|`/g, '').trim()).find(Boolean) ?? ''
  return line.length > ISSUE_TITLE_LENGTH ? `${line.slice(0, ISSUE_TITLE_LENGTH - 1)}…` : line
})
const issueBody = computed(() => {
  const author = props.note.author ? ` by @${props.note.author.username}` : ''
  return `${quoteOf(props.note.body)}_Originally posted${author} in ${props.note.url ?? ''}_\n`
})

/**
 * Hides the note for everyone, for a reason.
 * @param reason Why it is hidden.
 */
async function hide (reason: ForgeHideReason): Promise<void> {
  if (!context || busy.value) {
    return
  }
  busy.value = true
  error.value = await context.act({ type: 'hideNote', noteId: props.note.id, reason })
  busy.value = false
}

/**
 * Shows the note hidden again for everyone.
 */
async function unhide (): Promise<void> {
  if (!context || busy.value) {
    return
  }
  busy.value = true
  error.value = await context.act({ type: 'unhideNote', noteId: props.note.id })
  busy.value = false
  revealed.value = false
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
  emit('quote', quoteOf(props.note.body))
}

/**
 * Writes a text as a quote, each of its lines marked as quoted, followed by an empty line.
 * @param text The text, in Markdown.
 * @returns The quote, in Markdown.
 */
function quoteOf (text: string): string {
  return `${text.trim().split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}

/**
 * Writes the new text of the note, refused by the forge when the note no longer holds the text it replaces.
 * @param body The text, in Markdown.
 * @param base The text it replaces.
 * @returns Why the forge refused it, null once written.
 */
async function save (body: string, base: string): Promise<string | null> {
  if (!context) {
    return 'Nothing can be changed here'
  }
  return context.act(props.note.pending ? { type: 'editPending', id: props.note.id, body, base } : { type: 'editNote', noteId: props.note.id, body, base })
}

/**
 * Checks or unchecks a task of the note.
 * @param index The place of the task among those of the note.
 * @param checked Whether the task is done.
 * @param total How many tasks the note shows.
 * @returns Whether the forge took it.
 */
async function checkTask (index: number, checked: boolean, total: number): Promise<boolean> {
  if (busy.value) {
    return false
  }
  const base = props.note.body
  const body = toggleTask(base, index, checked, total)
  if (body === null) {
    error.value = TASK_NOT_FOUND
    return false
  }
  busy.value = true
  error.value = await save(body, base)
  busy.value = false
  return error.value === null
}
</script>

<template>
  <div class="group/note flex gap-3 px-4 py-3">
    <ForgeNewIssueDialog
      v-if="issuesKey"
      v-model:open="newIssue"
      :issues-key="issuesKey"
      :provider="context?.provider ?? null"
      :base-url="baseUrl"
      :initial-title="issueTitle"
      :initial-body="issueBody"
      @open="issue => context?.openLink(issue.url)"
    />
    <GitAuthorAvatar
      v-if="note.author"
      class="mt-0.5"
      :name="note.author.name"
      :email="note.author.username"
      :url="note.author.avatarUrl"
      :size="28"
      :data-forge-user="hoverUsername(note.author)"
    />
    <span
      v-else
      class="size-7 shrink-0 rounded-full bg-muted"
    />
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
        <a
          :href="note.author?.url ?? undefined"
          :data-forge-user="hoverUsername(note.author)"
          target="_blank"
          rel="noopener noreferrer"
          class="text-sm font-semibold text-foreground hover:underline"
        >{{ note.author?.name ?? "Someone" }}</a>
        <span
          v-if="note.author"
          :data-forge-user="hoverUsername(note.author)"
        >@{{ note.author.username }}</span>
        <template v-if="note.createdAt">
          <span>·</span>
          <span :title="new Date(note.createdAt).toLocaleString()">{{ formatRelativeDate(note.createdAt) }}</span>
        </template>
        <template v-if="note.edited">
          <span>·</span>
          <PopoverRoot
            v-if="note.edited.versions && context"
            :open="versionsOpen"
            @update:open="readVersions"
          >
            <PopoverTrigger class="rounded-sm hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              edited
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
                align="start"
                :side-offset="6"
                :collision-padding="8"
                class="z-50 flex max-h-96 w-96 flex-col rounded-lg border bg-popover text-sm text-popover-foreground shadow-md"
              >
                <p class="border-b px-3 py-2 text-xs font-medium">
                  Edited {{ versions?.versions.length ? `${versions.versions.length} time${versions.versions.length === 1 ? "" : "s"}` : "" }}
                </p>
                <p
                  v-if="!versions"
                  class="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
                >
                  <LoaderCircle class="size-3.5 animate-spin" />
                  Reading the versions
                </p>
                <p
                  v-else-if="versions.error"
                  class="px-3 py-2 text-xs text-destructive"
                >
                  {{ versions.error }}
                </p>
                <div
                  v-else
                  class="flex min-h-0 flex-col overflow-y-auto"
                >
                  <template
                    v-for="(version, index) in versions.versions"
                    :key="`${version.at}:${index}`"
                  >
                    <button
                      type="button"
                      class="flex items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-accent"
                      :class="chosen === index && 'bg-accent'"
                      @click="chosen = chosen === index ? null : index"
                    >
                      <GitAuthorAvatar
                        v-if="version.editor"
                        :name="version.editor.name"
                        :email="version.editor.username"
                        :url="version.editor.avatarUrl"
                        :size="16"
                        :data-forge-key="context.forgeKey"
                        :data-forge-user="hoverUsername(version.editor)"
                      />
                      <span class="min-w-0 flex-1 truncate">
                        <span
                          class="font-medium"
                          :data-forge-key="context.forgeKey"
                          :data-forge-user="hoverUsername(version.editor)"
                        >{{ version.editor?.name ?? "Someone" }}</span>
                        {{ index === versions.versions.length - 1 && version.at === note.createdAt ? "created" : "edited" }}
                      </span>
                      <span
                        class="shrink-0 text-muted-foreground"
                        :title="new Date(version.at).toLocaleString()"
                      >{{ formatRelativeDate(version.at) }}</span>
                    </button>
                    <div
                      v-if="chosen === index"
                      class="border-y bg-muted/40 px-3 py-2"
                    >
                      <p
                        v-if="version.body === null"
                        class="text-xs text-muted-foreground italic"
                      >
                        This version was deleted.
                      </p>
                      <MarkdownPreview
                        v-else
                        compact
                        :source="version.body"
                        :base-url="baseUrl"
                        :media="media"
                      />
                    </div>
                  </template>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>
          <Hint
            v-else
            :label="`Edited${note.edited.by ? ` by ${note.edited.by.name}` : ''} ${formatRelativeDate(note.edited.at)}`"
          >
            <span tabindex="0">edited</span>
          </Hint>
        </template>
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
        <span class="flex-1" />
        <div
          v-if="context"
          class="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100"
          :class="{ 'opacity-100': confirming }"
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
          <Button
            v-if="note.canEdit"
            size="icon"
            variant="ghost"
            class="size-6"
            title="Edit"
            aria-label="Edit"
            @click="editing = true"
          >
            <Pencil class="size-3.5" />
          </Button>
          <PopoverRoot
            v-if="note.canDelete"
            v-model:open="confirming"
          >
            <PopoverAnchor as-child>
              <Button
                size="icon"
                variant="ghost"
                class="size-6 hover:text-destructive"
                title="Delete"
                aria-label="Delete"
                :disabled="busy"
                @click="note.pending ? remove() : confirming = true"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </PopoverAnchor>
            <PopoverPortal>
              <PopoverContent
                align="end"
                :side-offset="4"
                :collision-padding="8"
                class="z-50 flex items-center gap-2 rounded-md border bg-popover p-1.5 pl-3 text-sm shadow-md"
              >
                Delete for everyone?
                <Button
                  size="sm"
                  variant="ghost"
                  @click="confirming = false"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  @click="confirming = false; remove()"
                >
                  Delete
                </Button>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>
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
                  v-if="issuesKey && note.url && context?.permissions?.createIssue"
                  class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                  @select="newIssue = true"
                >
                  Reference in new issue
                </DropdownMenuItem>
                <DropdownMenuSub v-if="note.canHide">
                  <DropdownMenuSubTrigger class="flex cursor-default items-center justify-between gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent data-[state=open]:bg-accent">
                    Hide
                    <ChevronRight class="size-3.5 text-muted-foreground" />
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent
                      :side-offset="4"
                      class="z-50 min-w-36 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
                    >
                      <DropdownMenuItem
                        v-for="reason in FORGE_HIDE_REASONS"
                        :key="reason"
                        class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                        @select="hide(reason)"
                      >
                        {{ HIDE_LABELS[reason] }}
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
                <DropdownMenuItem
                  v-if="note.canUnhide"
                  class="cursor-default rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                  @select="unhide"
                >
                  Unhide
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
      <p
        v-if="folded"
        class="mt-1 flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground"
      >
        <EyeOff class="size-3.5 shrink-0" />
        <span class="min-w-0 flex-1">This comment was hidden{{ note.hidden?.reason ? ` as ${HIDE_LABELS[note.hidden.reason].toLowerCase()}` : "" }}.</span>
        <Button
          size="sm"
          variant="ghost"
          class="h-6 px-2 text-xs"
          @click="revealed = true"
        >
          Show
        </Button>
      </p>
      <ForgeComposer
        v-else-if="editing"
        class="mt-2"
        submit-label="Save"
        :initial="note.body"
        :draft-slot="`edit:${note.id}`"
        :state-key="context ? `${context.forgeKey}:edit:${note.id}` : undefined"
        cancellable
        :send="(body, { base }) => save(body, base)"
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
        :check="note.canEdit && context ? checkTask : undefined"
      />
      <ul
        v-if="context && note.suggestions.length && !folded"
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
          <template v-else-if="suggestion.appliable && context.permissions?.push">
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
            v-else-if="!suggestion.appliable"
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
        v-if="!folded"
        ref="reactions"
        class="mt-1"
        :reactions="note.reactions"
        :subject-id="note.id"
        :allowed="note.canReact"
      />
    </div>
  </div>
</template>

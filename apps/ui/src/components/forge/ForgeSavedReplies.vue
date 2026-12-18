<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { ExternalLink, LoaderCircle, MessageSquareText } from '@lucide/vue'
import type { ForgeSavedReply } from '@appsys-sas/devtool-shared'
import forgeListsStore from '@/stores/forge-lists'

const props = defineProps<{
  /** The integration whose forge keeps the saved replies. */
  forgeKey: string
  /** The name of the forge, null when it is not known. */
  provider: string | null
  /** The address of the repository on the forge, from which the page managing the saved replies is found. */
  baseUrl: string | null
}>()

const emit = defineEmits<{
  insert: [content: string]
}>()

/** Whether the list is open. */
const open = defineModel<boolean>('open', { default: false })
const search = ref('')

/** The saved replies the forge answered last. */
const answered = computed(() => forgeListsStore.optionsOf(props.forgeKey, 'savedReplies'))
const reading = computed(() => forgeListsStore.readingOptions(props.forgeKey, 'savedReplies'))

/** The page of the forge where the person manages their saved replies, null when the forge is not known. */
const manageUrl = computed(() => {
  const origin = props.baseUrl && URL.canParse(props.baseUrl) ? new URL(props.baseUrl).origin : null
  if (!origin) {
    return null
  }
  return props.provider === 'gitlab' ? `${origin}/-/user_settings/comment_templates` : `${origin}/settings/replies`
})

const read = useDebounceFn(() => forgeListsStore.readOptions(props.forgeKey, 'savedReplies', search.value.trim(), null), 200)

watch(open, shown => {
  if (shown) {
    search.value = ''
    forgeListsStore.readOptions(props.forgeKey, 'savedReplies', '', null)
  }
}, { immediate: true })

watch(search, () => {
  if (open.value) {
    void read()
  }
})

/**
 * Gives the text of a saved reply to write, then closes the list.
 * @param reply The saved reply.
 */
function choose (reply: ForgeSavedReply): void {
  open.value = false
  emit('insert', reply.content)
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="rounded-sm p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="Insert a saved reply"
        @mousedown.prevent
      >
        <MessageSquareText class="size-3.5" />
      </button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 flex max-h-(--reka-popover-content-available-height) w-80 max-w-(--reka-popover-content-available-width) flex-col rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        @close-auto-focus.prevent
      >
        <p class="px-2 pt-1 pb-1.5 text-xs font-semibold">
          Saved replies
        </p>
        <input
          v-model="search"
          class="mb-1 h-7 w-full shrink-0 rounded-sm border bg-transparent px-2 text-sm outline-none focus:border-ring"
          placeholder="Search"
          aria-label="Search the saved replies"
        >
        <p
          v-if="answered?.error"
          class="px-2 py-1.5 text-sm text-destructive"
        >
          {{ answered.error }}
        </p>
        <p
          v-else-if="!answered?.options.length"
          class="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground"
        >
          <LoaderCircle
            v-if="reading"
            class="size-3.5 animate-spin"
          />
          {{ reading ? "Searching…" : search ? "Nothing matches." : "No saved replies yet." }}
        </p>
        <div
          v-else
          class="min-h-0 overflow-y-auto"
        >
          <button
            v-for="reply in answered.options"
            :key="reply.id"
            type="button"
            class="block w-full min-w-0 rounded-sm px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            @click="choose(reply)"
          >
            <span class="flex items-center gap-2 text-sm">
              <span class="min-w-0 flex-1 truncate font-medium">{{ reply.name }}</span>
              <span
                v-if="reply.scope !== 'personal'"
                class="shrink-0 rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground"
              >{{ reply.scope === "project" ? "Project" : "Group" }}</span>
            </span>
            <span class="block truncate text-xs text-muted-foreground">{{ reply.content }}</span>
          </button>
        </div>
        <a
          v-if="manageUrl"
          :href="manageUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-1 flex items-center gap-1.5 border-t px-2 pt-1.5 pb-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ExternalLink class="size-3" />
          Manage saved replies
        </a>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

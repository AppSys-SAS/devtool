<script setup lang="ts">
import { ref, watch } from 'vue'
import { LoaderCircle } from '@lucide/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { forgeItemReference } from '@/lib/forge'
import forgeListsStore from '@/stores/forge-lists'

const props = defineProps<{
  /** The integration listing the issues of the repository. */
  issuesKey: string
  /** The name of the forge. */
  provider: string | null
  /** The title the issue starts with. */
  initialTitle: string
  /** The description the issue starts with, in Markdown. */
  initialBody: string
}>()

const emit = defineEmits<{
  /** Asks to open the issue opened, by its address on the forge. */
  open: [url: string]
}>()

const open = defineModel<boolean>('open', { required: true })

const title = ref('')
const body = ref('')
const creating = ref(false)
const error = ref<string | null>(null)
const created = ref<{ number: number, url: string } | null>(null)

watch(open, shown => {
  if (shown) {
    title.value = props.initialTitle
    body.value = props.initialBody
    error.value = null
    created.value = null
  }
}, { immediate: true })

/**
 * Opens the issue on the forge, telling why when the forge refuses it.
 */
async function create (): Promise<void> {
  if (creating.value || !title.value.trim()) {
    return
  }
  creating.value = true
  const answer = await forgeListsStore.createIssue(props.issuesKey, title.value.trim(), body.value)
  creating.value = false
  error.value = answer.error
  created.value = answer.issue
}

/**
 * Opens the issue opened, the window then closed.
 */
function show (): void {
  if (created.value) {
    emit('open', created.value.url)
    open.value = false
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg sm:max-w-xl"
        @escape-key-down="event => creating && event.preventDefault()"
        @interact-outside="event => creating && event.preventDefault()"
      >
        <DialogTitle class="text-lg font-semibold">
          {{ created ? `Issue ${forgeItemReference(provider, "issues", created.number)} opened` : "New issue" }}
        </DialogTitle>
        <DialogDescription class="text-sm text-muted-foreground">
          {{ created ? "It quotes the comment and links to it." : "The issue quotes the comment and links to it." }}
        </DialogDescription>
        <form
          v-if="!created"
          class="space-y-3 text-sm"
          @submit.prevent="create"
        >
          <label class="flex flex-col gap-1.5">
            <span class="text-xs text-muted-foreground">Title</span>
            <Input
              v-model="title"
              class="h-8"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-xs text-muted-foreground">Description</span>
            <textarea
              v-model="body"
              rows="10"
              class="min-h-32 w-full resize-y rounded-md border bg-transparent px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <p
            v-if="error"
            class="text-sm text-destructive"
          >
            {{ error }}
          </p>
          <div class="flex justify-end gap-2">
            <DialogClose as-child>
              <Button
                type="button"
                variant="ghost"
                :disabled="creating"
              >
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              class="gap-1.5"
              :disabled="creating || !title.trim()"
            >
              <LoaderCircle
                v-if="creating"
                class="size-4 animate-spin"
              />
              Open the issue
            </Button>
          </div>
        </form>
        <div
          v-else
          class="flex justify-end gap-2"
        >
          <DialogClose as-child>
            <Button variant="ghost">
              Close
            </Button>
          </DialogClose>
          <Button @click="show">
            Show the issue
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

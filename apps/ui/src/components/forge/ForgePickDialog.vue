<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, GitBranch, LoaderCircle } from '@lucide/vue'
import type { ForgeAction } from '@appsys-sas/devtool-shared'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

const props = defineProps<{
  /** Whether the changes are reverted or picked. */
  type: 'revert' | 'cherryPick'
  /** The integration the pull request belongs to, `<section>[/<project>]/<slug>`. */
  integration: string
  /** Whether the forge applies the changes onto any branch, straight or through a new pull request, as GitLab does. */
  anyBranch: boolean
  /** What the forge calls a pull request, such as `merge request`. */
  noun: string
  /** The number of the pull request, written the way of the forge, such as `!12`. */
  reference: string
  /** The title of the pull request. */
  title: string
  /** The branch the pull request was merged into, chosen first. */
  target: string
  /** Whether the forge is acting on it. */
  busy: boolean
  /** Why the forge refused the last try, null when it did not. */
  error: string | null
}>()

const emit = defineEmits<{
  /** Asks for the changes to be reverted or picked as chosen. */
  pick: [action: Extract<ForgeAction, { type: 'revert' | 'cherryPick' }>]
}>()

/** Whether the dialog shows. */
const open = defineModel<boolean>('open', { required: true })

const branch = ref('')
const newRequest = ref(true)
const requestTitle = ref('')
const draft = ref(false)
const copyDescription = ref(false)

const reverted = computed(() => props.type === 'revert')

/** The branch chosen, as the list of branches reads and writes it: choosing it again keeps it. */
const chosenBranch = computed({
  get: () => (branch.value ? [branch.value] : []),
  set: (values: string[]) => {
    branch.value = values[0] ?? branch.value
  }
})

watch(open, shown => {
  if (shown) {
    branch.value = props.target
    newRequest.value = true
    requestTitle.value = reverted.value ? `Revert "${props.title}"` : props.title
    draft.value = false
    copyDescription.value = false
  }
}, { immediate: true })

/**
 * Asks for the changes to be reverted or picked as the dialog shows them.
 */
function submit (): void {
  const throughRequest = newRequest.value || !props.anyBranch
  emit('pick', {
    type: props.type,
    branch: props.anyBranch ? branch.value : props.target,
    newRequest: throughRequest ? { title: requestTitle.value.trim(), draft: draft.value, copyDescription: copyDescription.value } : null
  })
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border p-6 shadow-lg sm:max-w-lg"
      >
        <DialogTitle class="text-lg font-semibold">
          {{ reverted ? "Revert" : "Cherry-pick" }} this {{ noun }}
        </DialogTitle>
        <DialogDescription class="text-sm text-muted-foreground">
          {{ reverted ? "Undoes" : "Applies" }} the changes of {{ reference }} {{ anyBranch ? "on the branch chosen" : `on ${target}` }}{{ anyBranch ? "" : `, through a new ${noun}` }}.
        </DialogDescription>
        <form
          class="space-y-4 text-sm"
          @submit.prevent="submit"
        >
          <div
            v-if="anyBranch"
            class="space-y-1.5"
          >
            <p class="font-medium">
              {{ reverted ? "Revert in branch" : "Pick into branch" }}
            </p>
            <ForgeFilterMenu
              v-model="chosenBranch"
              :integration="integration"
              field="branches"
              name="Branch"
              :label="branch"
            >
              <template #trigger>
                <button
                  type="button"
                  class="flex h-8 max-w-full min-w-40 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 font-mono text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
                  aria-label="Branch"
                >
                  <GitBranch class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="min-w-0 truncate">{{ branch }}</span>
                  <ChevronDown class="ml-auto size-3.5 shrink-0 opacity-50" />
                </button>
              </template>
            </ForgeFilterMenu>
          </div>
          <label
            v-if="anyBranch"
            class="flex items-center gap-2"
          >
            <Checkbox v-model="newRequest" />
            Start a new {{ noun }} with these changes
          </label>
          <div
            v-if="newRequest || !anyBranch"
            class="space-y-3"
            :class="anyBranch && 'pl-6'"
          >
            <label class="block space-y-1.5">
              <span class="font-medium">Title</span>
              <Input
                v-model="requestTitle"
                :placeholder="reverted ? `Revert &quot;${title}&quot;` : title"
              />
            </label>
            <label
              v-if="!reverted"
              class="flex items-center gap-2"
            >
              <Checkbox v-model="copyDescription" />
              Copy the description of the {{ noun }}
            </label>
            <label class="flex items-center gap-2">
              <Checkbox v-model="draft" />
              Create it as a draft
            </label>
          </div>
          <p
            v-if="error"
            class="text-destructive"
          >
            {{ error }}
          </p>
          <div class="flex justify-end gap-2">
            <DialogClose
              type="button"
              :class="buttonVariants({ variant: 'outline' })"
            >
              Cancel
            </DialogClose>
            <Button
              type="submit"
              class="gap-1.5"
              :disabled="busy || (anyBranch && !branch)"
            >
              <LoaderCircle
                v-if="busy"
                class="size-4 animate-spin"
              />
              {{ reverted ? "Revert" : "Cherry-pick" }}
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

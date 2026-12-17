<script setup lang="ts">
import { ref, watch } from 'vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { Input } from '@/components/ui/input'
import { shortHash } from '@/lib/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: string
  /** The folder of the main working tree, where tags are made. */
  checkout: string
  /** The whole hash of the commit tagged. */
  commit: string
  /** What the commit is, such as its subject. */
  subject: string
}>()

const open = defineModel<boolean>('open', { required: true })

const name = ref('')
const message = ref('')

watch(open, value => {
  if (value) {
    name.value = ''
    message.value = ''
  }
})

/**
 * Creates the tag, annotated when a message is given.
 */
function create (): void {
  if (name.value.trim()) {
    wsStore.gitRun({ repository: props.repository, checkout: props.checkout, action: 'tagCreate', name: name.value.trim(), commit: props.commit, message: message.value })
  }
}
</script>

<template>
  <ConfirmDialog
    v-model:open="open"
    title="New tag"
    confirm-label="Create"
    :disabled="!name.trim()"
    @confirm="create"
  >
    <p>
      On <span class="font-mono">{{ shortHash(commit) }}</span> {{ subject }}. With a message, the tag is annotated: it keeps who made it and when.
    </p>
    <div class="mt-3 flex flex-col gap-3 text-foreground">
      <label class="flex flex-col gap-1 text-xs text-muted-foreground">
        Name
        <Input
          v-model="name"
          class="h-8 font-mono text-sm text-foreground"
          placeholder="v1.2.0"
          aria-label="Name of the tag"
          autofocus
        />
      </label>
      <label class="flex flex-col gap-1 text-xs text-muted-foreground">
        Message (optional)
        <textarea
          v-model="message"
          class="min-h-20 rounded-md border border-input bg-card px-3 dark:bg-input/30 py-2 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          placeholder="Leave empty for a lightweight tag"
          aria-label="Message of the tag"
        />
      </label>
    </div>
  </ConfirmDialog>
</template>

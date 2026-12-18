<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import { LoaderCircle } from '@lucide/vue'
import { Button } from '@/components/ui/button'

const props = defineProps<{
  /** How many entries are read, and how many there are, null when the forge does not tell. */
  read: number
  total: number | null
  /** The words of an entry, in the plural, such as `tests`. */
  noun: string
  /** Whether a page is being read. */
  loading: boolean
  /** Whether another page follows. */
  more: boolean
  /** Why the last page could not be read, null when it was. */
  error: string | null
}>()

const emit = defineEmits<{
  /** Asks for the next page, once the end of the list shows or when the person tries again. */
  next: []
}>()

const end = useTemplateRef<HTMLElement>('end')
/** Whether the end of the list shows, or nearly. */
const shown = useElementVisibility(end, { rootMargin: '0px 0px 200px 0px' })

/**
 * Asks for the next page when the end of the list shows and nothing is being read.
 */
function check (): void {
  if (shown.value && props.more && !props.loading && !props.error) {
    emit('next')
  }
}

watch(shown, check, { immediate: true })
watch(() => props.loading, (loading, before) => {
  if (before && !loading) {
    requestAnimationFrame(() => requestAnimationFrame(check))
  }
})
</script>

<template>
  <div
    ref="end"
    class="flex items-center gap-2 border-t px-4 py-2 text-xs"
  >
    <span
      v-if="loading"
      class="flex items-center gap-2 text-muted-foreground"
    >
      <LoaderCircle class="size-3.5 animate-spin" />
      Reading the {{ noun }}
    </span>
    <span
      v-else-if="error"
      class="text-destructive"
    >{{ error }}</span>
    <span
      v-else
      class="text-muted-foreground"
    >{{ read }} of {{ total ?? read }} {{ noun }}</span>
    <Button
      v-if="error && !loading"
      size="sm"
      variant="outline"
      class="ml-auto h-7"
      @click="emit('next')"
    >
      Try again
    </Button>
  </div>
</template>

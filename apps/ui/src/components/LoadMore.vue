<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useIntersectionObserver } from '@vueuse/core'
import { LoaderCircle } from '@lucide/vue'

const props = defineProps<{
  /** Whether a page is being read. */
  loading: boolean
  /** Whether a next page exists. */
  available: boolean
  /** How many entries are shown, asking again when a page did not fill the room. */
  count: number
  /** The scrolling element the end is watched in, its parent by default. */
  root?: HTMLElement | null
  /** How far before the end the next page is asked for, as a CSS margin. */
  margin?: string
}>()

const emit = defineEmits<{
  /** The end of the entries is near and a next page may be read. */
  more: []
}>()

const end = useTemplateRef<HTMLElement>('end')
const near = ref(false)
const root = computed(() => (props.root === undefined ? end.value?.parentElement ?? null : props.root))

useIntersectionObserver(end, ([entry]) => {
  near.value = entry?.isIntersecting ?? false
}, { root, rootMargin: props.margin ?? '0px' })

watch([near, () => props.loading, () => props.available, () => props.count], () => {
  if (near.value && props.available && !props.loading) {
    emit('more')
  }
})
</script>

<template>
  <div
    ref="end"
    class="flex min-h-6 items-center justify-center"
  >
    <LoaderCircle
      v-if="loading && available"
      class="size-4 animate-spin text-muted-foreground"
      role="status"
      aria-label="Reading more"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { authorHue, authorInitials } from '@/lib/git'

const props = defineProps<{
  /** The name of the author. */
  name: string
  /** The email of the author. */
  email: string
  /** The address of the picture the forge shows, null to draw the initials. */
  url: string | null
  /** The width and height, in pixels. */
  size: number
}>()

/** Whether the picture is loaded, the initials shown until then or when it cannot be. */
const loaded = ref(false)
watch(() => props.url, () => {
  loaded.value = false
})

const initials = computed(() => authorInitials(props.name, props.email))
</script>

<template>
  <span
    class="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium text-white select-none"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.42)}px`, background: `hsl(${authorHue(email)} 50% 42%)` }"
  >
    <span aria-hidden="true">{{ initials }}</span>
    <img
      v-if="url"
      :src="url"
      :width="size"
      :height="size"
      alt=""
      :class="['absolute inset-0 size-full object-cover', loaded ? 'opacity-100' : 'opacity-0']"
      loading="lazy"
      referrerpolicy="no-referrer"
      @load="loaded = true"
      @error="loaded = false"
    >
  </span>
</template>

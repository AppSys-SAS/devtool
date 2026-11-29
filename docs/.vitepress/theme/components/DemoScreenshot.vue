<script setup lang="ts">
import { withBase } from 'vitepress'

/** A screenshot of the demo, light or dark following the theme of the documentation. */
const props = defineProps<{
  /** Name of the screenshot in public/screenshots, without its scheme nor extension. */
  name: string
  /** What the screenshot shows. */
  alt: string
}>()
</script>

<template>
  <img
    class="screenshot light-only"
    :src="withBase(`/screenshots/${props.name}-light.png`)"
    :alt="props.alt"
    loading="lazy"
  >
  <img
    class="screenshot dark-only"
    :src="withBase(`/screenshots/${props.name}-dark.png`)"
    :alt="props.alt"
    loading="lazy"
  >
</template>

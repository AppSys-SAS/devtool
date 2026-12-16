<script setup lang="ts">
import { computed } from 'vue'
import gitStore, { checkoutKey } from '@/stores/git'

const props = defineProps<{
  /** The identifier of the repository. */
  repository: string
  /** The folder of the checkout the change was asked in. */
  checkout: string
}>()

/** Why the last change asked in the checkout was refused, null when it was not. */
const refusal = computed(() => gitStore.results.value[checkoutKey(props.repository, props.checkout)] ?? null)
</script>

<template>
  <p
    v-if="refusal"
    class="shrink-0 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-xs break-words text-destructive"
    role="alert"
  >
    {{ refusal }}
  </p>
</template>

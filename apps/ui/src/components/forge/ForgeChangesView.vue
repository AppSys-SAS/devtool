<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import GitChangeColumns from '@/components/git/GitChangeColumns.vue'
import gitStore, { forgeChangesKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The key of the items of the integration. */
  forgeKey: string
  /** The number of the pull request. */
  number: number
}>()

const commit = ref<string | null>(null)
const file = ref<string | null>(null)
const whole = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)
/** The commits of the pull request, the newest first. */
const commits = computed(() => [...(whole.value?.commits ?? [])].reverse())
const changes = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, commit.value)] ?? null)
const diff = computed(() => (file.value === null ? null : gitStore.forgeDiffs.value[`${forgeChangesKey(props.forgeKey, props.number, commit.value)}\0${file.value}`] ?? null))

watch([() => props.forgeKey, () => props.number], () => {
  commit.value = null
  file.value = null
})
watch(commit, value => {
  file.value = null
  if (value !== null && !changes.value) {
    wsStore.forgeChangesRead(props.forgeKey, props.number, value)
  }
})
watch(changes, value => {
  if (value && (file.value === null || !value.files.some(entry => entry.path === file.value))) {
    file.value = value.files[0]?.path ?? null
  }
}, { immediate: true })
watch([file, commit, diff], ([path, selected, read]) => {
  if (path !== null && !read) {
    wsStore.forgeDiffRead(props.forgeKey, props.number, selected, path)
  }
}, { immediate: true })
</script>

<template>
  <GitChangeColumns
    v-model:commit="commit"
    v-model:file="file"
    class="flex-1"
    auto-save-id="devtool-git-pr-files"
    :commits="commits"
    :files="changes?.files ?? null"
    :files-error="changes?.error"
    :truncated="changes?.truncated"
    :content="diff?.content ?? null"
    :diff-error="diff?.error"
  />
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useGitAvatars } from '@/composables/useGitAvatars'
import gitStore from '@/stores/git'

const props = defineProps<{
  /** The identifier of the repository whose forge knows the author, null when unknown. */
  repository: string | null
  /** The commit, with the username of its author when its forge told it, without their email when an earlier version kept it. */
  commit: { author: string, email?: string, username?: string | null }
}>()

const { avatars, want } = useGitAvatars(() => props.repository ?? '')
/** The integration asked who the author is, null when the repository has none. */
const forgeKey = computed(() => (props.repository ? gitStore.authorsForge(props.repository) : null))
const username = computed(() => props.commit.username ?? (forgeKey.value && props.commit.email ? avatars.value[props.commit.email.toLowerCase()]?.username : null))

watch([forgeKey, () => props.commit.email, () => props.commit.author], ([key, email, name]) => {
  if (key && email && !props.commit.username) {
    want([{ email, name }])
  }
}, { immediate: true })
</script>

<!--
  Name of the author of a commit, the hover card showing the person once the forge of the repository knows them.
-->
<template>
  <span
    :data-forge-key="forgeKey"
    :data-forge-user="username"
  >{{ commit.author }}</span>
</template>

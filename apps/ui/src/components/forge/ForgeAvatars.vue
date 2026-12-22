<script setup lang="ts">
import { computed } from 'vue'
import type { ForgeReviewerState, ForgeUser } from '@appsys-sas/devtool-shared'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import { hoverUsername } from '@/lib/forge-hover'

const props = defineProps<{
  /** The people, with where their review stands for reviewers. */
  users: (ForgeUser & { state?: ForgeReviewerState })[]
  /** What the people are to the item, in the title of each avatar. */
  role: string
  /** The most avatars drawn, the others counted. */
  max?: number
}>()

/** The ring each state of a review draws around the avatar, and the words telling it. */
const STATES: Record<ForgeReviewerState, { ring: string, text: string }> = {
  approved: { ring: 'ring-emerald-500', text: 'approved' },
  changesRequested: { ring: 'ring-amber-500', text: 'requested changes' },
  commented: { ring: 'ring-sky-500', text: 'commented' },
  pending: { ring: 'ring-card', text: 'review pending' }
}

const shown = computed(() => props.users.slice(0, props.max ?? 3))
const hidden = computed(() => props.users.length - shown.value.length)
</script>

<template>
  <span
    v-if="users.length"
    class="flex items-center -space-x-1.5"
    role="list"
    :aria-label="role"
  >
    <span
      v-for="user in shown"
      :key="user.username"
      role="listitem"
      class="rounded-full ring-2"
      :class="user.state ? STATES[user.state].ring : 'ring-card'"
      :title="`${role}: ${user.name} (@${user.username})${user.state ? `, ${STATES[user.state].text}` : ''}`"
      :data-forge-user="hoverUsername(user)"
      :data-forge-note="user.state ? `${role}, ${STATES[user.state].text}` : role"
    >
      <GitAuthorAvatar
        :name="user.name"
        :email="user.username"
        :url="user.avatarUrl"
        :size="20"
      />
    </span>
    <span
      v-if="hidden > 0"
      class="relative flex size-5 items-center justify-center rounded-full bg-muted text-[10px] text-muted-foreground ring-2 ring-card"
      :title="users.slice(shown.length).map(user => user.name).join(', ')"
    >+{{ hidden }}</span>
  </span>
</template>

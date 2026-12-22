<script setup lang="ts">
import { type Component, computed } from 'vue'
import { CircleDot, CirclePlay, GitPullRequest, Link, TriangleAlert } from '@lucide/vue'
import type { CertificatePayload, HomeBlockType } from '@appsys-sas/devtool-shared'
import ForgeItemRow from '@/components/forge/ForgeItemRow.vue'
import HomeAlertRow from '@/components/home/HomeAlertRow.vue'
import HomeCommandRow from '@/components/home/HomeCommandRow.vue'
import HomeLinkButton from '@/components/home/HomeLinkButton.vue'
import HomeRefreshButton from '@/components/home/HomeRefreshButton.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { startForgeAction } from '@/lib/forge'
import { type HomeCommand, type HomeContent, type HomeGroup, type HomeItem, limitGroups } from '@/lib/home'

const { content } = defineProps<{
  content: HomeContent
}>()

const emit = defineEmits<{
  /** A certificate is to be renewed now. */
  renew: [certificate: CertificatePayload]
}>()

/** The title and icon of each type of block. */
const TYPES: Record<HomeBlockType, { title: string, icon: Component, class: string }> = {
  attention: { title: 'Needs attention', icon: TriangleAlert, class: 'text-amber-600 dark:text-amber-400' },
  running: { title: 'Running', icon: CirclePlay, class: 'text-valid' },
  links: { title: 'Links', icon: Link, class: 'text-muted-foreground' },
  pullRequests: { title: 'Pull requests', icon: GitPullRequest, class: 'text-muted-foreground' },
  issues: { title: 'Issues', icon: CircleDot, class: 'text-muted-foreground' }
}

/** Whether the rows past the limit of the block are shown too. */
const expanded = defineModel<boolean>('expanded', { required: true })

const type = computed(() => TYPES[content.type])
const total = computed(() => {
  if (content.type === 'links') {
    return null
  }
  return content.type === 'attention' ? content.rows.length : content.groups.reduce((sum, group) => sum + group.rows.length, 0)
})
const limit = computed(() => (expanded.value ? null : content.block.limit))
/** The groups of rows shown, none for a block without groups. */
const groups = computed((): (HomeGroup<HomeCommand> | HomeGroup<HomeItem>)[] => {
  if (content.type === 'attention' || content.type === 'links') {
    return []
  }
  return content.type === 'running' ? limitGroups(content.groups, limit.value) : limitGroups(content.groups, limit.value)
})
/** Whether each group is named, the only filter of a block saying no more than its title. */
const named = computed(() => !('filters' in content.block) || content.block.filters.length > 1)
/** The repositories the block reads, null for a block of another type. */
const repositories = computed(() => ('repositories' in content ? content.repositories : null))
const failed = computed(() => repositories.value?.filter(repository => repository.error !== null) ?? [])
const unread = computed(() => repositories.value?.some(repository => repository.unread) ?? false)
/** How many rows the limit of the block leaves out, whether they are shown or not. */
const beyond = computed(() => (total.value !== null && content.block.limit !== null ? Math.max(0, total.value - content.block.limit) : 0))
</script>

<template>
  <section
    class="h-full overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm"
    :aria-label="content.block.name ?? type.title"
  >
    <div class="flex h-10 items-center gap-2 px-4">
      <h2 class="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
        <component
          :is="type.icon"
          class="size-4 shrink-0"
          :class="type.class"
        />
        <span class="min-w-0 truncate">{{ content.block.name ?? type.title }}</span>
        <span
          v-if="total"
          class="text-xs font-normal text-muted-foreground tabular-nums"
        >{{ total }}</span>
      </h2>
      <HomeRefreshButton
        v-if="repositories"
        :repositories="repositories"
      />
    </div>
    <div
      v-if="content.type === 'links'"
      class="flex flex-wrap gap-2 px-4 pb-4"
    >
      <HomeLinkButton
        v-for="(link, index) in content.links"
        :key="`${index}:${link.shortcut.key}`"
        :link="link"
      />
    </div>
    <div
      v-else
      class="divide-y border-t"
    >
      <template v-if="content.type === 'attention'">
        <HomeAlertRow
          v-for="alert in content.rows.slice(0, limit ?? undefined)"
          :key="alert.key"
          :alert="alert"
          @renew="certificate => emit('renew', certificate)"
        />
      </template>
      <template v-else>
        <p
          v-for="repository in failed"
          :key="repository.url"
          class="px-4 py-2 text-xs wrap-anywhere text-amber-600 dark:text-amber-400"
          :title="repository.url"
        >
          {{ repository.name }}: {{ repository.error }}
        </p>
        <div
          v-for="group in groups"
          :key="group.key"
          class="divide-y"
        >
          <h3
            v-if="named"
            class="flex items-center gap-2 bg-muted/60 px-4 py-1.5 text-xs font-medium"
          >
            <span class="truncate">{{ group.name }}</span>
            <span class="font-normal text-muted-foreground tabular-nums">{{ content.groups.find(whole => whole.key === group.key)?.rows.length }}</span>
          </h3>
          <template
            v-for="row in group.rows"
            :key="row.key"
          >
            <HomeCommandRow
              v-if="'stream' in row"
              :command="row"
            />
            <ForgeItemRow
              v-else
              :entry="row.entry"
              :integration="row.integration"
              :forge-key="row.forgeKey"
              :to="row.route"
              :repository="row.repository"
              class="border-t-0"
              @start="(action, agent) => startForgeAction(row.place, row.entry, action, agent)"
            />
          </template>
        </div>
        <LoadingRows
          v-if="unread"
          :label="`Reading ${content.block.name ?? type.title}`"
          :rows="3"
          icon
          two-lines
          class="px-3 py-2"
        />
        <p
          v-else-if="!total && !failed.length"
          class="px-4 py-6 text-center text-sm text-muted-foreground"
        >
          Nothing here.
        </p>
      </template>
      <button
        v-if="beyond"
        type="button"
        class="w-full cursor-pointer px-4 py-2 text-left text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? 'Show less' : `${beyond} more` }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, useTemplateRef, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import { ExternalLink, RotateCw } from '@lucide/vue'
import { integrationKey } from '@appsys-sas/devtool-shared'
import ForgeItemDetail from '@/components/forge/ForgeItemDetail.vue'
import ForgeItemList from '@/components/forge/ForgeItemList.vue'
import ForgeRefreshButton from '@/components/forge/ForgeRefreshButton.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import SidebarToggle from '@/components/SidebarToggle.vue'
import { Button } from '@/components/ui/button'
import type { AgentPlace } from '@/lib/agents'
import { forgeItemRoute } from '@/lib/forge'
import { integrationTabRoute } from '@/lib/git-page'
import { integrationRoute } from '@/lib/shortcuts'
import configStore from '@/stores/config'
import embedStore from '@/stores/embeds'
import forgeItemsStore from '@/stores/forge-items'
import gitStore from '@/stores/git'

const props = defineProps<{
  integration: string
  projectSlug?: string
  directorySlug?: string
  /** The number of the pull request or issue shown, none for the list. */
  number?: string
}>()

const place = computed<(AgentPlace & { projectSlug: string }) | null>(() => {
  const section = props.projectSlug ? configStore.projects.value?.[props.projectSlug] : undefined
  if (!section) {
    return null
  }
  if (!props.directorySlug) {
    return { projectSlug: section.slug, directorySlug: null, path: section.path }
  }
  const directory = section.directories[props.directorySlug]
  return directory ? { projectSlug: section.slug, directorySlug: directory.slug, path: directory.path } : null
})
const integrations = computed(() => {
  if (!props.projectSlug) {
    return configStore.integrations.value
  }
  const section = configStore.projects.value?.[props.projectSlug]
  return (props.directorySlug ? section?.directories[props.directorySlug]?.integrations : section?.integrations) ?? []
})
const definition = computed(() => integrations.value.find(item => item.slug === props.integration) ?? null)
const forgeKey = computed(() => (definition.value && definition.value.type !== 'web' && place.value ? integrationKey(place.value.projectSlug, place.value.directorySlug, props.integration) : null))
const forgeState = computed(() => (forgeKey.value ? forgeItemsStore.get(forgeKey.value) : null))
const router = useRouter()
const route = useRoute()
/** The page of the Git page showing the pull requests or issues instead of this one, null when it shows them not. */
const gitRoute = computed(() => (forgeKey.value ? integrationTabRoute(forgeKey.value, props.number ? Number(props.number) : undefined) : null))
watch(gitRoute, shown => {
  if (shown) {
    void router.replace({ ...shown, query: route.query, hash: route.hash })
  }
}, { immediate: true })
const frameArea = useTemplateRef<HTMLElement>('frameArea')

watchEffect(onCleanup => {
  const element = frameArea.value
  const integration = definition.value
  if (!element || !integration?.embed) {
    return
  }
  embedStore.show({ url: integration.url, title: integration.name }, element)
  onCleanup(() => embedStore.hide(element))
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex items-center gap-2 border-b px-2 py-1.5">
      <SidebarToggle side="left" />
      <template v-if="definition">
        <Icon
          :icon="definition.icon"
          class="size-4 shrink-0"
        />
        <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ definition.name }}</span>
        <Button
          v-if="definition.embed"
          size="icon"
          variant="ghost"
          class="size-7"
          title="Reload"
          @click="embedStore.reload(definition.url)"
        >
          <RotateCw class="size-3.5" />
        </Button>
        <ForgeRefreshButton
          v-if="forgeKey"
          :state="forgeState"
        />
        <Button
          as-child
          size="icon"
          variant="ghost"
          class="size-7"
        >
          <a
            :href="definition.url"
            target="_blank"
            rel="noopener"
            :title="definition.provider ? `Open on ${definition.provider.label}` : 'Open in a new tab'"
          >
            <ExternalLink class="size-3.5" />
          </a>
        </Button>
      </template>
      <span
        v-else
        class="min-w-0 flex-1 truncate text-sm text-muted-foreground"
      >No integration {{ integration }}.</span>
      <SidebarToggle side="right" />
    </div>
    <LoadingRows
      v-if="forgeKey && (!gitStore.repositories.value || gitRoute)"
      class="p-4"
      label="Reading the repositories"
      two-lines
    />
    <template v-else-if="definition && forgeState && place">
      <ForgeItemDetail
        v-if="number && forgeKey"
        :integration="definition"
        :place="place"
        :state="forgeState"
        :forge-key="forgeKey"
        :list-route="integrationRoute(definition, place.projectSlug, place.directorySlug ?? undefined)"
        :number="Number(number)"
      />
      <ForgeItemList
        v-else
        :integration="definition"
        :place="place"
        :state="forgeState"
        :item-route="item => forgeItemRoute(projectSlug ?? '', directorySlug ?? null, integration, item)"
      />
    </template>
    <div
      v-else-if="definition?.embed"
      ref="frameArea"
      class="min-h-0 flex-1"
    />
    <p
      v-else-if="definition?.type === 'web'"
      class="p-6 text-sm text-muted-foreground"
    >
      {{ definition.name }} opens in its own tab.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import HomeBlockCard from '@/components/home/HomeBlockCard.vue'
import ServerSettings from '@/components/home/ServerSettings.vue'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import { homeContent, homeShown, wideBlocks } from '@/lib/home'
import configStore from '@/stores/config'

const page = useTemplateRef<HTMLElement>('page')
const settings = useTemplateRef<InstanceType<typeof ServerSettings>>('settings')

/** The blocks with something to show, in the order of the configuration. */
const contents = computed(() => configStore.home.value.flatMap(block => homeContent(block) ?? []))
const wide = computed(() => wideBlocks(contents.value.map(content => content.block)))
/** The blocks showing the rows past their limit, by slug. */
const expanded = useKeptState<string[]>(() => 'home-expanded', () => [], isStringList)

useKeptScroll(() => page.value, () => 'home')
</script>

<template>
  <div
    ref="page"
    class="h-full overflow-auto p-4 sm:p-6"
  >
    <div class="@container mx-auto max-w-6xl space-y-4">
      <div
        v-show="contents.length"
        class="grid grid-cols-1 gap-4 @3xl:grid-cols-2"
      >
        <div
          v-for="content in contents"
          :key="content.block.slug"
          :data-block="content.block.slug"
          class="min-w-0"
          :class="wide.has(content.block.slug) && '@3xl:col-span-2'"
        >
          <HomeBlockCard
            :content="content"
            :expanded="expanded.includes(content.block.slug)"
            @update:expanded="shown => expanded = shown ? [...expanded, content.block.slug] : expanded.filter(slug => slug !== content.block.slug)"
            @renew="certificate => settings?.renew(certificate)"
          />
        </div>
      </div>
      <ServerSettings
        ref="settings"
        :shown="homeShown(contents, expanded)"
      />
    </div>
  </div>
</template>

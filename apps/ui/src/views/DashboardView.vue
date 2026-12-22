<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import HomeBlockCard from '@/components/home/HomeBlockCard.vue'
import ServerSettings from '@/components/home/ServerSettings.vue'
import { useHomeLayout } from '@/composables/useHomeLayout'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import { homeContent, homeShown } from '@/lib/home'
import configStore from '@/stores/config'

const page = useTemplateRef<HTMLElement>('page')
const blocks = useTemplateRef<HTMLElement>('blocks')
const settings = useTemplateRef<InstanceType<typeof ServerSettings>>('settings')

/** The blocks with something to show, in the order of the configuration. */
const contents = computed(() => configStore.home.value.flatMap(block => homeContent(block) ?? []))
/** The blocks showing the rows past their limit, by slug. */
const expanded = useKeptState<string[]>(() => 'home-expanded', () => [], isStringList)
const { containerStyle, styleOf } = useHomeLayout(blocks, () => contents.value.map(content => content.block.slug))

useKeptScroll(() => page.value, () => 'home')
</script>

<template>
  <div
    ref="page"
    class="h-full overflow-auto p-4 sm:p-6"
  >
    <div class="mx-auto max-w-6xl space-y-4">
      <div
        v-show="contents.length"
        ref="blocks"
        class="relative flex flex-col gap-4"
        :style="containerStyle"
      >
        <div
          v-for="content in contents"
          :key="content.block.slug"
          :data-block="content.block.slug"
          :style="styleOf(content.block.slug)"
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

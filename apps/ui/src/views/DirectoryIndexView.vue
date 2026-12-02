<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { Bookmark, FolderTree, Sparkles } from '@lucide/vue'
import { RouterLink, RouterView } from 'vue-router'
import CommandItem from '@/components/CommandItem.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import SidebarFrame from '@/components/SidebarFrame.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { directoryServices } from '@/lib/services'
import bookmarkStore from '@/stores/bookmark'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'

const props = defineProps<{
  projectSlug: string
  directorySlug: string
}>()

const GROUPED_LIST = 'divide-y divide-foreground/10 overflow-hidden rounded-md border border-foreground/15 bg-muted/70 [&_.text-muted-foreground]:text-foreground/70'

const directoryDefinition = computed(() => configStore.getDirectory(props.projectSlug, props.directorySlug))
const directory = computed(() => directoryDefinition.value?.directory ?? null)
const projectName = computed(() => directoryDefinition.value?.project.name ?? props.projectSlug)
const directoryName = computed(() => directoryDefinition.value?.directory.name ?? props.directorySlug)
const directoryDescription = computed(() => directoryDefinition.value?.directory.description ?? null)
const commands = computed(() => Object.values(directory.value?.extras ?? {}).filter(extra => !extra.script))
const scripts = computed(() => Object.values(directory.value?.extras ?? {}).filter(extra => extra.script))
const services = computed(() => (directory.value ? directoryServices(directory.value) : []))

const bookmarkSlug = computed(() => `${props.projectSlug}/${props.directorySlug}`)
const isBookmarked = computed(() => bookmarkStore.slugs.value.includes(bookmarkSlug.value))

/**
 * Adds the directory to the bookmarks, or removes it.
 */
function toggleBookmark (): void {
  bookmarkStore.toggleBookmark(bookmarkSlug.value)
}
</script>

<template>
  <div class="flex h-full min-h-0">
    <RouterView
      class="min-w-0 flex-1"
      :inert="layoutStore.covers('right')"
    />
    <SidebarFrame
      side="right"
      tag="aside"
      class="w-80 flex-col border-l bg-card"
    >
      <ScrollArea class="min-h-0 flex-1 p-4">
        <header class="space-y-1.5">
          <div class="mb-2 flex items-center justify-between gap-2">
            <Badge variant="outline">
              {{ projectName }}
            </Badge>
            <Button
              size="icon"
              variant="ghost"
              class="size-8"
              @click="toggleBookmark"
            >
              <Bookmark
                class="size-4"
                :class="{ 'fill-current': isBookmarked }"
              />
            </Button>
          </div>
          <h2 class="leading-none font-semibold">
            {{ directoryName }}
          </h2>
          <p
            v-if="directoryDescription"
            class="text-sm text-muted-foreground"
          >
            {{ directoryDescription }}
          </p>
        </header>

        <section
          v-if="services.length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Services
          </h3>
          <div :class="GROUPED_LIST">
            <a
              v-for="service in services"
              :key="service.host"
              :href="service.url"
              target="_blank"
              rel="noopener"
              class="flex w-full items-start gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60"
            >
              <Icon
                :icon="service.icon"
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <span class="min-w-0 flex-1">
                <strong class="block truncate">{{ service.host }}</strong>
                <span class="block truncate text-xs text-muted-foreground">{{ service.url }}</span>
              </span>
            </a>
          </div>
        </section>

        <section
          v-if="directory && commands.length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Commands
          </h3>
          <div :class="GROUPED_LIST">
            <CommandItem
              v-for="command in commands"
              :key="`${projectSlug}/${directorySlug}/${command.slug}`"
              :project-slug="projectSlug"
              :directory="directory"
              :command="command"
            />
          </div>
        </section>

        <section
          v-if="directory && Object.keys(directory.files).length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Files
          </h3>
          <div :class="GROUPED_LIST">
            <RouterLink
              v-for="files in directory.files"
              :key="files.slug"
              :to="{ name: 'directory-files', params: { projectSlug, directorySlug, fileSpace: files.slug } }"
              class="flex w-full items-start gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60"
            >
              <component
                :is="files.type === 'agentSkills' ? Sparkles : FolderTree"
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <span class="min-w-0 flex-1">
                <strong class="block truncate">{{ files.name }}</strong>
                <span class="block truncate text-xs text-muted-foreground">{{ files.path }}</span>
              </span>
            </RouterLink>
          </div>
        </section>

        <section
          v-if="directory?.integrations.length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Integrations
          </h3>
          <div :class="GROUPED_LIST">
            <IntegrationLink
              v-for="integration in directory.integrations"
              :key="integration.slug"
              :integration="integration"
              :framed="false"
              :project-slug="projectSlug"
              :directory-slug="directorySlug"
            />
          </div>
        </section>

        <section
          v-if="directory && scripts.length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Scripts
          </h3>
          <div :class="GROUPED_LIST">
            <CommandItem
              v-for="script in scripts"
              :key="`${projectSlug}/${directorySlug}/${script.slug}`"
              :project-slug="projectSlug"
              :directory="directory"
              :command="script"
            />
          </div>
        </section>
      </ScrollArea>
    </SidebarFrame>
  </div>
</template>

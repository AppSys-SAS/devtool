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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { directoryServices } from '@/lib/services'
import bookmarkStore from '@/stores/bookmark'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'

const props = defineProps<{
  projectSlug: string
  directorySlug: string
}>()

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
      <ScrollArea class="min-h-0 flex-1 p-3">
        <Card class="gap-3">
          <CardHeader>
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
            <CardTitle>{{ directoryName }}</CardTitle>
            <CardDescription v-if="directoryDescription">
              {{ directoryDescription }}
            </CardDescription>
          </CardHeader>
        </Card>

        <Card
          v-if="services.length"
          class="mt-3 gap-3"
        >
          <CardHeader>
            <CardTitle class="text-sm">
              Services
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <a
              v-for="service in services"
              :key="service.host"
              :href="service.url"
              target="_blank"
              rel="noopener"
              class="flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60"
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
          </CardContent>
        </Card>

        <Card
          v-if="directory && commands.length"
          class="mt-3 gap-3"
        >
          <CardHeader>
            <CardTitle class="text-sm">
              Commands
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <CommandItem
              v-for="command in commands"
              :key="`${projectSlug}/${directorySlug}/${command.slug}`"
              :project-slug="projectSlug"
              :directory="directory"
              :command="command"
            />
          </CardContent>
        </Card>

        <Card
          v-if="directory && Object.keys(directory.files).length"
          class="mt-3 gap-3"
        >
          <CardHeader>
            <CardTitle class="text-sm">
              Files
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <RouterLink
              v-for="files in directory.files"
              :key="files.slug"
              :to="{ name: 'directory-files', params: { projectSlug, directorySlug, fileSpace: files.slug } }"
              class="flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60"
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
          </CardContent>
        </Card>

        <Card
          v-if="directory?.integrations.length"
          class="mt-3 gap-3"
        >
          <CardHeader>
            <CardTitle class="text-sm">
              Integrations
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <IntegrationLink
              v-for="integration in directory.integrations"
              :key="integration.slug"
              :integration="integration"
              :project-slug="projectSlug"
              :directory-slug="directorySlug"
            />
          </CardContent>
        </Card>

        <Card
          v-if="directory && scripts.length"
          class="mt-3 gap-3"
        >
          <CardHeader>
            <CardTitle class="text-sm">
              Scripts
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-1">
            <CommandItem
              v-for="script in scripts"
              :key="`${projectSlug}/${directorySlug}/${script.slug}`"
              :project-slug="projectSlug"
              :directory="directory"
              :command="script"
            />
          </CardContent>
        </Card>
      </ScrollArea>
    </SidebarFrame>
  </div>
</template>

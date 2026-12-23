<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { Bookmark, FolderTree, GitBranch, Sparkles, Undo2, Waypoints } from '@lucide/vue'
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import CommandItem from '@/components/CommandItem.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import DirectoryDependencies from '@/components/project/DirectoryDependencies.vue'
import SidebarFrame from '@/components/SidebarFrame.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useKeptState } from '@/composables/useKeptState'
import { useKnownPlace } from '@/composables/useKnownPlace'
import { GROUPED_LIST } from '@/lib/utils'
import { directoryServices, type WorktreeSharedHost, worktreeSharedHosts } from '@/lib/services'
import bookmarkStore from '@/stores/bookmark'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'
import wsStore from '@/stores/ws'

const props = defineProps<{
  projectSlug: string
  directorySlug: string
}>()

/** The tabs of the panel. */
const TABS = ['project', 'dependencies'] as const
const TAB_CLASS = '-mb-px flex items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground'

useKnownPlace()
const directoryDefinition = computed(() => configStore.getDirectory(props.projectSlug, props.directorySlug))
const directory = computed(() => directoryDefinition.value?.directory ?? null)
const route = useRoute()
/** Whether the page shown keeps the right sidebar, an integration being set to go without it. */
const sidebarKept = computed(() => directory.value?.integrations.find(integration => integration.slug === route.params.integration)?.rightSidebar !== false)
const projectName = computed(() => directoryDefinition.value?.project.name ?? props.projectSlug)
const directoryName = computed(() => directoryDefinition.value?.directory.name ?? props.directorySlug)
const directoryDescription = computed(() => directoryDefinition.value?.directory.description ?? null)
const commands = computed(() => Object.values(directory.value?.extras ?? {}).filter(extra => !extra.script))
const scripts = computed(() => Object.values(directory.value?.extras ?? {}).filter(extra => extra.script))
const services = computed(() => (directory.value ? directoryServices(directory.value) : []))
const worktree = computed(() => directoryDefinition.value?.project.worktree ?? null)
const ports = computed(() => Object.entries(directory.value?.ports ?? {}))
/** The shared hosts of the project: in a worktree, those it shares with the section itself; in the section itself, those a worktree serves. */
const sharedHosts = computed((): WorktreeSharedHost[] => {
  const project = directoryDefinition.value?.project
  if (project?.worktree) {
    return worktreeSharedHosts(project).filter(shared => shared.directory === props.directorySlug)
  }
  return Object.values(directory.value?.loadBalancer ?? {}).flatMap(rule => Object.entries(rule.servedBy).map(([host, servedBy]) => ({ section: props.projectSlug, directory: props.directorySlug, service: rule.slug, host, servedBy })))
})
/** The hosts of the services, each with the services sharing it, none for a host of its own. */
const serviceRows = computed(() => services.value.map(service => {
  const shared = sharedHosts.value.filter(candidate => candidate.host === service.host.toLowerCase())
  return { ...service, shared, servedHere: shared.length > 0 && shared.every(candidate => candidate.servedBy === worktree.value?.name) }
}))
/** Whether the worktree of the page serves some of the hosts it shares, and whether it leaves some to others. */
const servesSome = computed(() => sharedHosts.value.some(shared => shared.servedBy === worktree.value?.name))
const leavesSome = computed(() => sharedHosts.value.some(shared => shared.servedBy !== worktree.value?.name))

/** Names the project, the same in the section itself and in every worktree. */
const bookmarkSlug = computed(() => `${worktree.value?.base ?? props.projectSlug}/${props.directorySlug}`)

/** The tab opened last for the project. */
const keptTab = useKeptState<typeof TABS[number]>(() => `project-tab:${bookmarkSlug.value}`, () => 'project', (value): value is typeof TABS[number] => TABS.some(name => name === value))
/** The tab shown, the one of the project when it has no dependency. */
const tab = computed({
  get: () => (directory.value?.dependencies.length ? keptTab.value : 'project'),
  set: value => {
    keptTab.value = value
  }
})

/**
 * Has the worktree of the page serve shared hosts, or gives back those it serves.
 * @param hosts The shared hosts.
 * @param served Whether the worktree serves them.
 */
function serve (hosts: WorktreeSharedHost[], served: boolean): void {
  const name = worktree.value?.name
  if (name) {
    wsStore.worktreeServe(hosts.filter(shared => (shared.servedBy === name) !== served), served ? name : null)
  }
}

/**
 * Tells who serves a host shared by one or several services.
 * @param shared The host, once for each service sharing it.
 * @param servedHere Whether the worktree of the page serves it for every one of them.
 * @returns The text shown.
 */
function servingText (shared: WorktreeSharedHost[], servedHere: boolean): string {
  const owners = [...new Set(shared.map(candidate => candidate.servedBy))]
  return servedHere ? 'Served here' : `Served by ${owners.map(owner => (owner === null ? 'base' : `worktree ${owner}`)).join(', ')}`
}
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
      v-if="sidebarKept"
      side="right"
      tag="aside"
      class="w-80 flex-col border-l bg-card"
    >
      <ScrollArea class="min-h-0 flex-1 p-4">
        <header class="space-y-1.5">
          <div class="mb-2 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-1">
              <Badge variant="outline">
                {{ projectName }}
              </Badge>
              <Badge
                v-if="worktree"
                variant="secondary"
                class="min-w-0 shrink gap-1"
                :title="`${worktree.branch || 'detached HEAD'}, ${worktree.path}`"
              >
                <GitBranch class="size-3 shrink-0" />
                <span class="truncate">{{ worktree.name }}</span>
              </Badge>
            </div>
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

        <TabsRoot
          v-if="directory?.dependencies.length"
          v-model="tab"
          class="mt-4"
        >
          <TabsList class="flex gap-1 border-b">
            <TabsTrigger
              value="project"
              :class="TAB_CLASS"
            >
              Project
            </TabsTrigger>
            <TabsTrigger
              value="dependencies"
              :class="TAB_CLASS"
            >
              Dependencies
              <span class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{{ directory.dependencies.length }}</span>
            </TabsTrigger>
          </TabsList>
        </TabsRoot>

        <DirectoryDependencies
          v-if="directory && tab === 'dependencies'"
          :project-slug="projectSlug"
          :directory="directory"
          class="mt-6"
        />

        <div v-show="tab === 'project'">
          <section
            v-if="services.length"
            class="mt-6"
          >
            <h3 class="mb-2 text-sm font-semibold">
              Services
            </h3>
            <div :class="GROUPED_LIST">
              <div
                v-for="service in serviceRows"
                :key="service.host"
                class="flex w-full items-start gap-2 px-3 py-2 text-sm transition-colors hover:bg-accent/60"
              >
                <a
                  :href="service.url"
                  target="_blank"
                  rel="noopener"
                  class="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <Icon
                    :icon="service.icon"
                    class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  />
                  <span class="min-w-0 flex-1">
                    <strong class="block truncate">{{ service.host }}</strong>
                    <span class="block truncate text-xs text-muted-foreground">{{ service.url }}</span>
                    <span
                      v-if="service.shared.length"
                      class="flex min-w-0 items-start gap-1 text-xs text-muted-foreground"
                    >
                      <Waypoints class="mt-0.5 size-3 shrink-0" />
                      <span class="min-w-0 wrap-anywhere">{{ servingText(service.shared, service.servedHere) }}</span>
                    </span>
                  </span>
                </a>
                <Button
                  v-if="worktree && service.shared.length"
                  size="sm"
                  variant="outline"
                  class="h-6 shrink-0 px-2 text-[11px]"
                  :aria-label="service.servedHere ? `Give ${service.host} back` : `Serve ${service.host} here`"
                  @click="serve(service.shared, !service.servedHere)"
                >
                  {{ service.servedHere ? 'Give back' : 'Serve here' }}
                </Button>
              </div>
            </div>
            <div
              v-if="worktree && sharedHosts.length"
              class="mt-2 flex flex-wrap gap-2"
            >
              <Button
                v-if="leavesSome"
                size="sm"
                variant="outline"
                class="h-6 px-2 text-[11px]"
                @click="serve(sharedHosts, true)"
              >
                <Waypoints class="size-3.5" />
                Serve every shared host here
              </Button>
              <Button
                v-if="servesSome"
                size="sm"
                variant="outline"
                class="h-6 px-2 text-[11px]"
                @click="serve(sharedHosts, false)"
              >
                <Undo2 class="size-3.5" />
                Give the shared hosts back
              </Button>
            </div>
          </section>

          <section
            v-if="ports.length"
            class="mt-6"
          >
            <h3 class="mb-2 text-sm font-semibold">
              Ports
            </h3>
            <div :class="GROUPED_LIST">
              <div
                v-for="[name, port] in ports"
                :key="name"
                class="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span class="truncate">{{ name }}</span>
                <span class="font-mono text-xs text-muted-foreground">{{ port }}</span>
              </div>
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
        </div>
      </ScrollArea>
    </SidebarFrame>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import type { DirectoryDependency } from '@appsys-sas/devtool-shared'
import { Bookmark, FolderTree, GitBranch, Sparkles, Undo2, Waypoints } from '@lucide/vue'
import { RouterLink, RouterView } from 'vue-router'
import CommandItem from '@/components/CommandItem.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import SidebarFrame from '@/components/SidebarFrame.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select } from '@/components/ui/select'
import { directoryServices, type WorktreeSharedHost, worktreeSharedHosts } from '@/lib/services'
import bookmarkStore from '@/stores/bookmark'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'
import wsStore from '@/stores/ws'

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

const bookmarkSlug = computed(() => `${worktree.value?.base ?? props.projectSlug}/${props.directorySlug}`)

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

/** The value of a choice of dependency naming the section itself, never a worktree name, which is a host label. */
const SECTION_ITSELF = '@section'
const dependencies = computed(() => directory.value?.dependencies ?? [])

/**
 * Names a dependency for a person.
 * @param dependency The dependency.
 * @returns Its project and what it takes from it.
 */
function dependencyLabel (dependency: DirectoryDependency): string {
  return dependency.kind === 'dir' ? `${dependency.project} · folder` : `${dependency.project} · ${dependency.kind} ${dependency.name}`
}

/**
 * Gives where a dependency comes from by default: the copy in the worktree of the page, else the section itself.
 * @param dependency The dependency.
 * @returns The worktree, or the value naming the section itself.
 */
function defaultSource (dependency: DirectoryDependency): string {
  return worktree.value && dependency.worktrees.includes(worktree.value.name) ? worktree.value.name : SECTION_ITSELF
}

/**
 * Lists where a dependency can come from, the default marked.
 * @param dependency The dependency.
 * @returns The section itself, then each worktree holding a copy of its project.
 */
function dependencyOptions (dependency: DirectoryDependency): { label: string, value: string }[] {
  const fallback = defaultSource(dependency)
  return [{ label: 'base', value: SECTION_ITSELF }, ...dependency.worktrees.map(name => ({ label: name, value: name }))]
    .map(option => (option.value === fallback ? { ...option, label: `${option.label} (default)` } : option))
}

/**
 * Asks the server to forget the choice of a dependency, its default giving it again.
 * @param dependency The dependency.
 */
function resetDependency (dependency: DirectoryDependency): void {
  const fallback = defaultSource(dependency)
  wsStore.worktreeDepend(props.projectSlug, props.directorySlug, dependency.key, fallback === SECTION_ITSELF ? null : fallback)
}

/**
 * Asks the server to take a dependency from another copy of its project.
 * @param dependency The dependency.
 * @param value The worktree chosen, or the value naming the section itself.
 */
function chooseDependency (dependency: DirectoryDependency, value: string | undefined): void {
  if (value === undefined || value === (dependency.from ?? SECTION_ITSELF)) {
    return
  }
  wsStore.worktreeDepend(props.projectSlug, props.directorySlug, dependency.key, value === SECTION_ITSELF ? null : value)
}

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
            <div class="flex min-w-0 items-center gap-1">
              <Badge variant="outline">
                {{ projectName }}
              </Badge>
              <Badge
                v-if="worktree"
                variant="secondary"
                class="min-w-0 gap-1"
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
          v-if="dependencies.length"
          class="mt-6"
        >
          <h3 class="mb-2 text-sm font-semibold">
            Dependencies
          </h3>
          <div :class="GROUPED_LIST">
            <div
              v-for="dependency in dependencies"
              :key="dependency.key"
              :data-testid="`dependency-${dependency.key}`"
              class="flex items-center gap-2 px-3 py-2 text-sm"
            >
              <span class="min-w-0 flex-1">
                <strong class="block truncate">{{ dependencyLabel(dependency) }}</strong>
                <span class="block truncate font-mono text-xs text-muted-foreground">{{ dependency.value }}</span>
                <span
                  v-if="dependency.unavailable"
                  class="flex min-w-0 items-center gap-1 text-xs text-amber-600 dark:text-amber-400"
                >
                  <span class="truncate">{{ dependency.unavailable }} holds no copy of {{ dependency.project }}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-5 shrink-0 px-1.5 text-[11px]"
                    @click="resetDependency(dependency)"
                  >
                    Reset
                  </Button>
                </span>
              </span>
              <Select
                v-if="dependency.worktrees.length"
                class="w-32 shrink-0"
                :options="dependencyOptions(dependency)"
                :model-value="dependency.from ?? SECTION_ITSELF"
                @update:model-value="chooseDependency(dependency, $event)"
              />
              <span
                v-else
                class="shrink-0 text-xs text-muted-foreground"
              >base</span>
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
      </ScrollArea>
    </SidebarFrame>
  </div>
</template>

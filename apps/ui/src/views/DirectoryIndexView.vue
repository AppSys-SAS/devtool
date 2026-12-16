<script setup lang="ts">
import { type Component, computed } from 'vue'
import { Icon } from '@iconify/vue'
import type { DependencyKind, DirectoryDependency } from '@appsys-sas/devtool-shared'
import { Bookmark, Folder, FolderTree, GitBranch, Globe, Hash, Sparkles, Undo2, Waypoints } from '@lucide/vue'
import { RouterLink, RouterView } from 'vue-router'
import CommandItem from '@/components/CommandItem.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import SidebarFrame from '@/components/SidebarFrame.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import WorktreePicker from '@/components/WorktreePicker.vue'
import { cn } from '@/lib/utils'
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

/** The icon of what a project takes from another one. */
const DEPENDENCY_ICONS: Record<DependencyKind, Component> = { service: Globe, port: Hash, dir: Folder }
/** The values the project takes from other projects, by project, in the order they are first named. */
const dependencyGroups = computed(() => {
  const groups = new Map<string, DirectoryDependency[]>()
  for (const dependency of directory.value?.dependencies ?? []) {
    groups.set(dependency.project, [...groups.get(dependency.project) ?? [], dependency])
  }
  return [...groups].map(([project, dependencies]) => ({ project, ...namesOf(project), dependencies }))
})

/**
 * Gives the names of a project of the sections themselves and of its section, and the section showing it where the
 * page is: its copy in the worktree of the page when that worktree holds one, else the section itself.
 * @param slug The slug of the project.
 * @returns Its name, its slug when no section holds it, the name of its section and the slug of the section showing
 * it, null then.
 */
function namesOf (slug: string): { name: string, section: string | null, shownIn: string | null } {
  const owner = Object.values(configStore.projects.value ?? {}).find(project => !project.worktree && Object.hasOwn(project.directories, slug))
  if (!owner) {
    return { name: slug, section: null, shownIn: null }
  }
  const copy = worktree.value ? `${owner.slug}@${worktree.value.name}` : null
  const shownIn = copy && configStore.projects.value?.[copy]?.directories[slug] ? copy : owner.slug
  return { name: owner.directories[slug].name, section: owner.name, shownIn }
}

/**
 * Names what a dependency takes from its project.
 * @param dependency The dependency.
 * @returns `Service <name>`, `Port <name>` or `Folder`.
 */
function dependencyKind (dependency: DirectoryDependency): string {
  if (dependency.kind === 'dir') {
    return 'Folder'
  }
  return `${dependency.kind === 'service' ? 'Service' : 'Port'} ${dependency.name}`
}

/**
 * Gives where a dependency comes from by default: the copy in the worktree of the page, else the section itself.
 * @param dependency The dependency.
 * @returns The worktree, null for the section itself.
 */
function defaultSource (dependency: DirectoryDependency): string | null {
  return worktree.value && dependency.worktrees.includes(worktree.value.name) ? worktree.value.name : null
}

/**
 * Asks the server to take a dependency from a copy of its project; choosing the default forgets the choice.
 * @param dependency The dependency.
 * @param source The worktree chosen, null for the section itself.
 */
function chooseDependency (dependency: DirectoryDependency, source: string | null): void {
  if (source !== dependency.from || dependency.unavailable) {
    wsStore.worktreeDepend(props.projectSlug, props.directorySlug, dependency.key, source)
  }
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
          v-if="dependencyGroups.length"
          class="mt-6"
        >
          <h3 class="text-sm font-semibold">
            Dependencies
          </h3>
          <p class="mt-1 mb-2 text-xs text-muted-foreground">
            Values {{ directoryName }} takes from other projects, and the copy they come from.
          </p>
          <div
            v-for="group in dependencyGroups"
            :key="group.project"
            :class="cn(GROUPED_LIST, 'mt-2')"
          >
            <component
              :is="group.shownIn ? RouterLink : 'p'"
              :to="group.shownIn ? { name: 'directory', params: { projectSlug: group.shownIn, directorySlug: group.project } } : undefined"
              class="flex min-w-0 items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground"
              :class="{ 'transition-colors hover:bg-accent/60': group.shownIn }"
            >
              <span class="min-w-0 truncate">From <strong class="text-foreground">{{ group.name }}</strong></span>
              <span
                v-if="group.section"
                class="min-w-0 truncate"
              >· {{ group.section }}</span>
            </component>
            <div
              v-for="dependency in group.dependencies"
              :key="dependency.key"
              :data-testid="`dependency-${dependency.key}`"
              class="px-3 py-2 text-sm"
            >
              <div class="flex min-w-0 items-center gap-2">
                <component
                  :is="DEPENDENCY_ICONS[dependency.kind]"
                  class="size-4 shrink-0 text-muted-foreground"
                />
                <span class="min-w-0 flex-1 truncate">{{ dependencyKind(dependency) }}</span>
                <WorktreePicker
                  v-if="dependency.worktrees.length || dependency.chosen"
                  :current="dependency.from"
                  :worktrees="dependency.worktrees.map(name => ({ name }))"
                  :fallback="defaultSource(dependency)"
                  :highlighted="dependency.chosen"
                  :label="`Copy of ${group.name} giving ${dependencyKind(dependency)}: ${dependency.from ?? 'base'}`"
                  :title="`The copy of ${group.name} giving ${dependencyKind(dependency)}`"
                  @choose="source => chooseDependency(dependency, source)"
                />
                <span
                  v-else
                  class="flex shrink-0 items-center gap-1 px-1 text-[11px] font-medium text-muted-foreground"
                  title="No worktree holds a copy of the project"
                >
                  <GitBranch class="size-3" />
                  base
                </span>
              </div>
              <p class="mt-0.5 truncate pl-6 font-mono text-xs text-muted-foreground">
                {{ dependency.value }}
              </p>
              <p
                v-if="dependency.unavailable"
                class="mt-1 flex min-w-0 items-center gap-1.5 pl-6 text-xs text-amber-600 dark:text-amber-400"
              >
                <span class="min-w-0 flex-1 truncate">{{ dependency.unavailable }} holds no copy of {{ group.name }}</span>
                <Button
                  size="sm"
                  variant="outline"
                  class="h-5 shrink-0 px-1.5 text-[11px]"
                  @click="chooseDependency(dependency, defaultSource(dependency))"
                >
                  Reset
                </Button>
              </p>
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

<script setup lang="ts">
import { type Component, computed } from 'vue'
import type { DependencyKind, DependencySource, DirectoryDefinition, DirectoryDependency } from '@appsys-sas/devtool-shared'
import { Folder, GitBranch, Globe, Hash } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import DependenciesPicker from '@/components/project/DependenciesPicker.vue'
import { Button } from '@/components/ui/button'
import WorktreePicker from '@/components/WorktreePicker.vue'
import { defaultSource, defaultSources, sourcesFrom } from '@/lib/dependencies'
import { cn, GROUPED_LIST } from '@/lib/utils'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The slug of the section holding the project, the copy of a section in a worktree included. */
  projectSlug: string
  /** The project whose dependencies are shown. */
  directory: DirectoryDefinition
}>()

/** The icon of what a project takes from another one. */
const DEPENDENCY_ICONS: Record<DependencyKind, Component> = { service: Globe, port: Hash, dir: Folder }

/** The name of the worktree the project is in, null for the section itself. */
const place = computed(() => configStore.projects.value?.[props.projectSlug]?.worktree?.name ?? null)
/** The values the project takes from other projects, by project, in the order they are first named. */
const groups = computed(() => {
  const byProject = new Map<string, DirectoryDependency[]>()
  for (const dependency of props.directory.dependencies) {
    byProject.set(dependency.project, [...byProject.get(dependency.project) ?? [], dependency])
  }
  return [...byProject].map(([project, dependencies]) => ({ project, ...namesOf(project), dependencies }))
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
  const copy = place.value === null ? null : `${owner.slug}@${place.value}`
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
 * Asks the server to change where dependencies come from, in one change.
 * @param sources The dependencies to change and where each comes from, nothing being asked for none.
 */
function choose (sources: DependencySource[]): void {
  if (sources.length) {
    wsStore.worktreeDepend(props.projectSlug, props.directory.slug, sources)
  }
}
</script>

<template>
  <section>
    <div class="flex min-w-0 items-center gap-2">
      <h3 class="min-w-0 flex-1 truncate text-sm font-semibold">
        Dependencies
      </h3>
      <DependenciesPicker
        :dependencies="directory.dependencies"
        :place="place"
        title="The copy giving every dependency"
        @choose="choose"
      />
    </div>
    <p class="mt-1 mb-2 text-xs text-muted-foreground">
      Values {{ directory.name }} takes from other projects, and the copy they come from.
    </p>
    <div
      v-for="group in groups"
      :key="group.project"
      :class="cn(GROUPED_LIST, 'mt-2')"
    >
      <div class="flex min-w-0 items-center">
        <component
          :is="group.shownIn ? RouterLink : 'p'"
          :to="group.shownIn ? { name: 'directory', params: { projectSlug: group.shownIn, directorySlug: group.project } } : undefined"
          class="flex min-w-0 flex-1 items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground"
          :class="{ 'transition-colors hover:bg-accent/60': group.shownIn }"
        >
          <span class="min-w-0 truncate">From <strong class="text-foreground">{{ group.name }}</strong></span>
          <span
            v-if="group.section"
            class="min-w-0 shrink-[9999] truncate"
          >· {{ group.section }}</span>
        </component>
        <DependenciesPicker
          v-if="group.dependencies.length > 1"
          :dependencies="group.dependencies"
          :place="place"
          :title="`The copy of ${group.name} giving every value`"
          class="mr-3"
          @choose="choose"
        />
      </div>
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
            :fallback="defaultSource(dependency, place)"
            :highlighted="dependency.chosen"
            :label="`Copy of ${group.name} giving ${dependencyKind(dependency)}: ${dependency.from ?? 'base'}`"
            :title="`The copy of ${group.name} giving ${dependencyKind(dependency)}`"
            @choose="worktree => choose(sourcesFrom([dependency], worktree))"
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
            @click="choose(defaultSources([dependency], place))"
          >
            Reset
          </Button>
        </p>
      </div>
    </div>
  </section>
</template>

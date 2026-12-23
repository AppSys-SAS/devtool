<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { Icon } from '@iconify/vue'
import { ArrowDownUp, Bookmark, Bot, ChevronsDownUp, ChevronsUpDown, Download, FileCog, FolderDot, FolderTree, FolderX, GitBranch, House, Layers, Play, RefreshCw, RotateCcw, Square, Trash2, Waypoints, Wrench } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import AuthSession from '@/components/AuthSession.vue'
import PaletteMenu from '@/components/PaletteMenu.vue'
import SidebarStreamItem from '@/components/SidebarStreamItem.vue'
import SidebarWorktreeMenu from '@/components/SidebarWorktreeMenu.vue'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import type { CommandArg, DirectoryDefaultAction, DirectoryDefinition, ProjectDefinition, ProjectRestore } from '@appsys-sas/devtool-shared'
import ShortcutLine from '@/components/ShortcutLine.vue'
import { useArrowKeys } from '@/composables/useArrowKeys'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { defaultShortcut, directoryShortcuts, integrationShortcuts, type SidebarShortcut } from '@/lib/shortcuts'
import { closeSection, iconFromMeta, startSection, stopSection } from '@/lib/directory-commands'
import { hoverButtonsClass } from '@/lib/utils'
import bookmarkStore from '@/stores/bookmark'
import bootstrapStore from '@/stores/bootstrap'
import commandRunsStore from '@/stores/command-runs'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'
import mcpStore from '@/stores/mcp'
import worktreesStore, { copySlug } from '@/stores/worktrees'
import wsStore from '@/stores/ws'
import type { CommandStream } from '@/types'

interface SidebarDirectory {
  slug: string
  /** The section the directory shown belongs to: the section itself, or its copy in the worktree shown. */
  projectSlug: string
  /** The repository whose worktrees hold copies of the directory, null when none does. */
  repository: string | null
  /** The worktree shown for its repository when it holds no copy of the directory, null otherwise. */
  absentFrom: string | null
  /** While the directory itself is shown, its copies in worktrees running a command, none once their commands are listed. */
  runningCopies: string[]
  /** The hosts of its services served by a worktree, with the worktree. */
  servedBy: { host: string, worktree: string }[]
  name: string
  args: CommandArg[] | null
  /** What the directory does by default, `command` telling whether it is its main command. */
  defaultAction: { shortcut: SidebarShortcut, trigger: DirectoryDefaultAction['trigger'], command: boolean } | null
  /** Shortcuts shown as icons in the row of the directory. */
  icons: SidebarShortcut[]
  /** Shortcuts shown as rows under the row of the directory. */
  lines: SidebarShortcut[]
  env: Record<string, string>
  extras: Record<string, { name: string, args: CommandArg[], killSignal: string | null, startWithSection: boolean, meta?: unknown }>
  killSignal: string | null
  notifications: boolean
  /** The main command of the directory shown, null when none was started there or when its row cannot show it. */
  stream: CommandStream | null
  /** The commands listed under its row: its others, and the main ones of its other copies. */
  streams: CommandStream[]
  /** Whether the folder of the directory is missing on this machine. */
  missing: boolean
  restore: ProjectRestore | null
  meta?: unknown
}

/** A row under the header of a project: one of its own shortcuts, or one of its directories. */
type SidebarContent = { key: string, line: SidebarShortcut, directory?: undefined } | { key: string, line?: undefined, directory: SidebarDirectory }

interface SidebarProject {
  slug: string
  name: string
  missing: boolean
  restore: ProjectRestore | null
  directories: SidebarDirectory[]
  /** Shortcuts shown as icons in the header of the project. */
  icons: SidebarShortcut[]
  /** Its shortcuts shown as rows and its directories, in the order shown. */
  content: SidebarContent[]
  streams: CommandStream[]
  /** Whether a command of the section starts with it. */
  startable: boolean
  /** Whether a command of the section runs. */
  running: boolean
  /** Whether the section holds a terminal that does not run. */
  closable: boolean
  /** The repositories whose worktrees hold copies of its directories. */
  repositories: string[]
  /** The sections whose directories are shown: the section itself and its copies in the worktrees shown. */
  owners: string[]
  /** Whether it may fold. */
  collapsible: boolean
  meta?: unknown
}

const route = useRoute()
const router = useRouter()
const mcpWaiting = computed(() => mcpStore.state.value?.pending.length ?? 0)
/** Whether only the bookmarked terminals are listed, as chosen, on at first when some terminals are bookmarked. */
const bookmarkedOnly = useKeptState(() => 'sidebar:bookmarked-only', () => bookmarkStore.slugs.value.length > 0, isBoolean)
/** Whether each project lists the terminals of every worktree, whichever worktree its section shows, as chosen. */
const everyWorktree = useLocalStorage('devtool-sidebar-every-worktree', false)
/** Whether the worktrees are offered, some exist, and the terminals of every worktree are listed. */
const everyWorktreeShown = computed(() => everyWorktree.value && configStore.sidebar.value.worktrees && worktreesStore.byRepository.value.size > 0)
const appVersion = window.devtool?.version ?? '0.0.0'
/** The style of the links to the pages, tighter in a sidebar too narrow to hold all of them on their row. */
const PAGE_LINK = 'h-8 gap-2 @max-2xs/links:gap-1 @max-2xs/links:text-xs @max-2xs/links:has-[>svg]:px-1.5'

/**
 * Gives the style marking the button of a page while the page, or something in it, is shown.
 * @param name The name of the route of the page.
 * @returns The classes, null while another page is shown.
 */
function shownMark (name: string): string | null {
  return route.name === name ? 'bg-accent text-accent-foreground' : null
}

watch(
  () => bookmarkStore.slugs.value.length,
  (length, before) => {
    if (before === 0 && length > 0) {
      bookmarkedOnly.value = true
    }
  }
)

const allStreams = computed(() => configStore.commandStreams.value)
const sidebarSettings = computed(() => configStore.sidebar.value)
const rootIcons = computed(() => integrationShortcuts(configStore.integrations.value, sidebarSettings.value.icons))
const rootLines = computed(() => integrationShortcuts(configStore.integrations.value, sidebarSettings.value.lines))

/**
 * Tells whether a command of a section itself shows in the sidebar: one running in a worktree holding copies of the
 * section shows only while that worktree is shown, any other only while the sections themselves are shown.
 * @param stream The command.
 * @param copies The copies of the section in worktrees.
 * @param copyShown Whether the sidebar shows the copy of the project or section the command belongs to.
 * @returns Whether it shows.
 */
function inShownFolder (stream: CommandStream, copies: ProjectDefinition[], copyShown: boolean): boolean {
  if (!configStore.sidebar.value.worktrees) {
    return true
  }
  const holder = copies.map(copy => copy.worktree).find(worktree => worktree && (stream.cwd === worktree.path || stream.cwd.startsWith(`${worktree.path}/`)))
  return holder ? worktreesStore.shown(holder.repository) === holder.name : !copyShown
}

const sidebarData = computed(() => {
  const projects: SidebarProject[] = []
  const global: CommandStream[] = []
  const usedStreamSlugs = new Set<string>()
  const configProjects = configStore.projects.value

  if (configProjects) {
    for (const project of configStore.sidebar.value.sections.flatMap(slug => configProjects[slug] ?? [])) {
      const projectSlug = project.slug
      const copies = Object.values(configProjects).filter(candidate => candidate.worktree?.base === projectSlug)
      const variants = new Set([projectSlug, ...copies.map(copy => copy.slug)])
      const directories: SidebarDirectory[] = []

      for (const [directorySlug, baseDirectory] of Object.entries(project.directories)) {
        const shown = baseDirectory.repository && configStore.sidebar.value.worktrees ? worktreesStore.shown(baseDirectory.repository) : null
        const copy = shown ? configProjects[copySlug(projectSlug, shown)]?.directories[directorySlug] : undefined
        const ownerSlug = copy ? copySlug(projectSlug, shown!) : projectSlug
        const directory = copy ?? baseDirectory
        const absent = shown !== null && !copy
        const directoryItem: SidebarDirectory = {
          slug: directorySlug,
          projectSlug: ownerSlug,
          repository: baseDirectory.repository,
          absentFrom: absent ? shown : null,
          runningCopies: shown || everyWorktreeShown.value ? [] : copies.filter(candidate => candidate.directories[directorySlug] && allStreams.value.some(stream => stream.projectSlug === candidate.slug && stream.directorySlug === directorySlug && stream.status === 'RUNNING')).map(candidate => candidate.worktree!.name),
          servedBy: Object.values(baseDirectory.loadBalancer).flatMap(rule => Object.entries(rule.servedBy).map(([host, worktree]) => ({ host, worktree }))),
          name: directory.name || directorySlug,
          args: directory.args,
          defaultAction: absent ? null : readDefaultAction(ownerSlug, directory),
          icons: absent ? [] : directoryShortcuts(ownerSlug, directory, directory.icons),
          lines: absent ? [] : directoryShortcuts(ownerSlug, directory, directory.lines),
          env: directory.env,
          killSignal: directory.killSignal,
          extras: directory.extras,
          notifications: directory.notifications,
          stream: null,
          streams: [],
          missing: directory.missing,
          restore: directory.restore,
          meta: directory.meta
        }

        const lineStreams = new Set(directoryItem.lines.map(line => line.command?.stream()?.slug))
        for (const stream of allStreams.value) {
          if (stream.projectSlug !== null && variants.has(stream.projectSlug) && stream.directorySlug === directorySlug) {
            usedStreamSlugs.add(stream.slug)
            if (!everyWorktreeShown.value && (stream.projectSlug === projectSlug ? !inShownFolder(stream, copies, ownerSlug !== projectSlug) : stream.projectSlug !== ownerSlug)) {
              continue
            }
            if (stream.primary && stream.projectSlug === ownerSlug && !absent && !directory.missing) {
              directoryItem.stream = stream
            } else if (!lineStreams.has(stream.slug)) {
              directoryItem.streams.push(stream)
            }
          }
        }

        directories.push(directoryItem)
      }

      const sectionStreams = allStreams.value.filter(stream => stream.projectSlug !== null && variants.has(stream.projectSlug) && stream.directorySlug === null)
      const owners = [...new Set([...directories.filter(directory => !directory.absentFrom).map(directory => directory.projectSlug), ...sectionStreams.map(stream => stream.projectSlug!)])]
      const ownStreams = allStreams.value.filter(stream => stream.projectSlug !== null && owners.includes(stream.projectSlug))
      const projectItem: SidebarProject = {
        slug: projectSlug,
        name: project.name || projectSlug,
        missing: project.missing,
        restore: project.restore,
        directories,
        icons: integrationShortcuts(project.integrations, project.icons, projectSlug),
        content: projectContent(project.content, integrationShortcuts(project.integrations, project.lines, projectSlug), directories),
        streams: [],
        startable: directories.some(directory => !directory.absentFrom && Object.values(directory.extras).some(command => command.startWithSection)),
        running: ownStreams.some(stream => stream.status === 'RUNNING'),
        closable: ownStreams.some(stream => stream.status !== 'RUNNING'),
        repositories: [...new Set(directories.flatMap(directory => (directory.repository ? [directory.repository] : [])))],
        owners,
        collapsible: project.collapsible,
        meta: project.meta
      }

      for (const stream of allStreams.value) {
        if (stream.projectSlug !== null && variants.has(stream.projectSlug) && stream.directorySlug === null) {
          usedStreamSlugs.add(stream.slug)
          if (everyWorktreeShown.value || stream.projectSlug !== projectSlug || inShownFolder(stream, copies, false)) {
            projectItem.streams.push(stream)
          }
        }
      }

      projects.push(projectItem)
    }
  }

  for (const stream of allStreams.value) {
    if (!usedStreamSlugs.has(stream.slug)) {
      global.push(stream)
    }
  }

  return {
    globalStreams: global,
    allProjects: projects
  }
})

const globalStreams = computed(() => sidebarData.value.globalStreams)
const allProjects = computed(() => sidebarData.value.allProjects)

const projects = computed(() => {
  if (!bookmarkedOnly.value) {
    return allProjects.value
  }

  const bookmarks = new Set(bookmarkStore.slugs.value)
  const filtered: SidebarProject[] = []

  for (const project of allProjects.value) {
    const directories = project.directories.filter(directory => {
      const slug = `${project.slug}/${directory.slug}`
      return Boolean(directory.stream) || directory.streams.length > 0 || directory.lines.some(line => line.command?.stream()) || bookmarks.has(slug)
    })
    const content = project.content.filter(item => item.line !== undefined || directories.includes(item.directory))

    if (content.length > 0 || project.streams.length > 0) {
      filtered.push({
        ...project,
        directories,
        content
      })
    }
  }

  return filtered
})

/**
 * Lists the rows under the header of a project in the order the server gives.
 * @param order Its shortcuts and directories in order, a shortcut by `<type>:<slug>`, a directory by its slug.
 * @param lines Its shortcuts shown as rows.
 * @param directories Its directories.
 * @returns The rows, without the keys naming nothing.
 */
function projectContent (order: string[], lines: SidebarShortcut[], directories: SidebarDirectory[]): SidebarContent[] {
  return order.flatMap((key): SidebarContent[] => {
    const line = lines.find(shortcut => shortcut.key === key)
    if (line) {
      return [{ key: `line/${key}`, line }]
    }
    const directory = directories.find(item => item.slug === key)
    return directory ? [{ key: `directory/${key}`, directory }] : []
  })
}

function streamUpdate (streamSlug: string, action: 'start' | 'stop' | 'restart' | 'close'): void {
  wsStore.updateCommandStream(streamSlug, action)
}

/**
 * Starts the commands that start with a section among the directories it shows, each in the section itself or in
 * its copy in the worktree shown.
 * @param project The section as the sidebar shows it.
 */
function startProject (project: SidebarProject): void {
  for (const owner of project.owners) {
    const definition = configStore.projects.value?.[owner]
    if (definition) {
      const shown = new Set(project.directories.filter(directory => directory.projectSlug === owner && !directory.absentFrom).map(directory => directory.slug))
      startSection({ ...definition, directories: Object.fromEntries(Object.entries(definition.directories).filter(([slug]) => shown.has(slug))) })
    }
  }
}

/**
 * Stops the running commands of the sections a section shows the directories of.
 * @param project The section as the sidebar shows it.
 */
function stopProject (project: SidebarProject): void {
  project.owners.forEach(stopSection)
}

/**
 * Closes the stopped terminals of the sections a section shows the directories of.
 * @param project The section as the sidebar shows it.
 */
function closeProject (project: SidebarProject): void {
  project.owners.forEach(closeSection)
}

/** The section of the page open, itself even when the page shows its copy in a worktree. */
const routedSection = computed(() => {
  const slug = route.params.projectSlug
  return typeof slug === 'string' ? configStore.projects.value?.[slug]?.worktree?.base ?? slug : null
})

/**
 * Gives the slug of the page of a section: its only owner when it has one, else its own.
 * @param project The section.
 * @returns The slug.
 */
function projectPageSlug (project: SidebarProject): string {
  return project.owners.length === 1 ? project.owners[0] : project.slug
}

/** A page the up and down arrows move between: the page of a section or of one of its directories. */
type SidebarPage = { project: SidebarProject, directory?: undefined } | { project?: undefined, directory: SidebarDirectory }

/** The pages of the sections and of their directories shown, in the order they are shown. */
const pages = computed(() => projects.value.flatMap((project): SidebarPage[] => [
  ...(project.missing ? [] : [{ project }]),
  ...(isFolded(project) ? [] : project.content.flatMap(({ directory }) => (directory && !directory.absentFrom && !directory.missing ? [{ directory }] : [])))
]))
const pageList = useTemplateRef<HTMLElement>('pageList')
const moveWithArrows = useArrowKeys(pages, {
  container: pageList,
  chosen: page => (page.directory
    ? route.params.projectSlug === page.directory.projectSlug && route.params.directorySlug === page.directory.slug
    : route.params.projectSlug === projectPageSlug(page.project) && route.params.directorySlug === undefined),
  choosable: () => true,
  choose: page => {
    void router.push(page.directory
      ? { name: 'directory', params: { projectSlug: page.directory.projectSlug, directorySlug: page.directory.slug } }
      : { name: 'project', params: { projectSlug: projectPageSlug(page.project) } })
  }
})

/**
 * Tells whether a section shows folded: folded by the user, unless it may not fold or holds the page open.
 * @param project The section.
 * @returns True when its rows are hidden.
 */
function isFolded (project: SidebarProject): boolean {
  return project.collapsible && layoutStore.collapsedSections.value[project.slug] === true && routedSection.value !== project.slug
}

/**
 * Folds or unfolds a section, remembered across reloads.
 * @param slug The slug of the section.
 */
function toggleFolded (slug: string): void {
  const collapsed = { ...layoutStore.collapsedSections.value }
  if (collapsed[slug]) {
    delete collapsed[slug]
  } else {
    collapsed[slug] = true
  }
  layoutStore.collapsedSections.value = collapsed
}

/**
 * Folds or unfolds every section that may fold.
 * @param fold Whether they fold.
 */
function foldAll (fold: boolean): void {
  layoutStore.collapsedSections.value = fold ? Object.fromEntries(allProjects.value.filter(project => project.collapsible).map(project => [project.slug, true])) : {}
}

const foldable = computed(() => allProjects.value.some(project => project.collapsible))

const everyFolded = computed(() => allProjects.value.filter(project => project.collapsible).every(project => layoutStore.collapsedSections.value[project.slug] === true))

watch(
  () => configStore.projects.value,
  projects => {
    const collapsed = layoutStore.collapsedSections.value
    if (projects && Object.keys(collapsed).some(slug => !(slug in projects))) {
      layoutStore.collapsedSections.value = Object.fromEntries(Object.entries(collapsed).filter(([slug]) => slug in projects))
    }
  }
)

/**
 * Brings back the missing folder of a project or of one of its directories in the background, its
 * questions in a dialog, then reloads the configuration so it shows.
 * @param projectSlug The project.
 * @param directorySlug The missing directory, null for the missing project itself.
 * @param name The name of what is missing.
 * @param restore The command bringing the folder back.
 */
function restoreFolder (projectSlug: string, directorySlug: string | null, name: string, restore: ProjectRestore): void {
  commandRunsStore.start({
    projectSlug,
    directorySlug,
    args: restore.args,
    env: {},
    killSignal: null,
    notifications: true,
    name: `${restore.name} ${name}`,
    restore: true,
    onFinished: () => wsStore.reconfigure()
  })
}

/**
 * Gives what a directory of the sidebar does by default.
 * @param projectSlug The project of the directory.
 * @param directory The directory.
 * @returns Its default action, null when it declares none.
 */
function readDefaultAction (projectSlug: string, directory: DirectoryDefinition): SidebarDirectory['defaultAction'] {
  const shortcut = defaultShortcut(projectSlug, directory)
  if (!shortcut || !directory.defaultAction) {
    return null
  }
  return { shortcut, trigger: directory.defaultAction.trigger, command: directory.defaultAction.shortcut.type === 'command' }
}

/**
 * Runs the default action of a directory on a click on its row, when it is triggered from the row: a main
 * command starts while the row opens the directory, showing its terminal; any other action takes the place
 * of opening the directory. A main command already running only opens the directory.
 * @param event The click, its buttons keeping their own action.
 * @param directory The directory.
 */
function runDefaultActionFromRow (event: MouseEvent, directory: SidebarDirectory): void {
  const action = directory.defaultAction
  if (!action || action.trigger === 'icon' || (event.target as Element).closest('button') || (action.command && directory.stream?.status === 'RUNNING')) {
    return
  }
  if (!action.command) {
    event.preventDefault()
  }
  action.shortcut.open()
}

/**
 * Compares the arguments of a command with those a stream runs.
 * @param left The arguments of the command, an input never matching.
 * @param right The arguments of the stream.
 * @returns True when both hold the same arguments.
 */
function areArgsEqual (left: CommandArg[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false
    }
  }

  return true
}

/**
 * Tells whether a command listed under a directory is the directory itself running in another place: its main command
 * in the section itself or in a worktree, while the sidebar shows another one.
 * @param directory The directory.
 * @param stream The command.
 * @returns Whether it is.
 */
function runsElsewhere (directory: SidebarDirectory, stream: CommandStream): boolean {
  return stream.primary && (directory.absentFrom !== null || stream.projectSlug !== directory.projectSlug)
}

/**
 * Gives the icon of a command listed under a directory: that of the directory for the directory running elsewhere, else
 * that of the command of the configuration it runs.
 * @param directory The directory.
 * @param stream The command.
 * @returns The name of the icon.
 */
function resolveStreamIcon (directory: SidebarDirectory, stream: CommandStream): string {
  if (runsElsewhere(directory, stream)) {
    return iconFromMeta(directory.meta, 'lucide:folder-tree')
  }
  const extras = Object.values(directory.extras)
  for (const extra of extras) {
    if (extra.name === stream.name && areArgsEqual(extra.args, stream.args)) {
      return iconFromMeta(extra.meta)
    }
  }

  for (const extra of extras) {
    if (areArgsEqual(extra.args, stream.args)) {
      return iconFromMeta(extra.meta)
    }
  }

  for (const extra of extras) {
    if (extra.name === stream.name) {
      return iconFromMeta(extra.meta)
    }
  }

  return iconFromMeta(directory.meta)
}
</script>

<template>
  <aside class="flex h-full min-h-0 flex-col bg-card">
    <ScrollArea class="min-h-0 flex-1">
      <div
        ref="pageList"
        class="flex flex-col gap-4 px-3 py-3 outline-none"
        tabindex="-1"
        @keydown="moveWithArrows"
      >
        <RouterLink
          v-if="configStore.warnings.value.length"
          :to="{ name: 'dashboard' }"
          class="rounded-md border border-destructive/50 bg-destructive/10 px-2 py-1.5 text-sm font-medium text-destructive"
        >
          {{ configStore.warnings.value.length }} config warning{{ configStore.warnings.value.length > 1 ? "s" : "" }}
        </RouterLink>

        <div class="@container/links space-y-1">
          <div
            v-if="sidebarSettings.environment || sidebarSettings.configs || sidebarSettings.git"
            class="flex items-center justify-around rounded-md p-1"
          >
            <Button
              v-if="sidebarSettings.environment"
              as-child
              size="sm"
              variant="ghost"
              :class="[PAGE_LINK, shownMark('environment')]"
            >
              <RouterLink
                :to="{ name: 'environment' }"
                title="Environment"
                aria-label="Environment"
              >
                <ArrowDownUp class="size-4" />
                Env
              </RouterLink>
            </Button>
            <Button
              v-if="sidebarSettings.configs"
              as-child
              size="sm"
              variant="ghost"
              :class="[PAGE_LINK, shownMark('configs')]"
            >
              <RouterLink :to="{ name: 'configs' }">
                <FileCog class="size-4" />
                Configs
              </RouterLink>
            </Button>
            <Button
              v-if="sidebarSettings.git"
              as-child
              size="sm"
              variant="ghost"
              :class="[PAGE_LINK, shownMark('git')]"
            >
              <RouterLink :to="{ name: 'git' }">
                <GitBranch class="size-4" />
                Git
              </RouterLink>
            </Button>
          </div>

          <div
            v-if="rootIcons.length"
            class="grid grid-cols-[repeat(auto-fit,minmax(1.75rem,1fr))] justify-items-center gap-y-1 px-1 py-1"
          >
            <ShortcutLine
              v-for="shortcut in rootIcons"
              :key="shortcut.key"
              :shortcut="shortcut"
              compact
            />
          </div>

          <div
            v-if="rootLines.length"
            class="space-y-1 px-1"
          >
            <ShortcutLine
              v-for="shortcut in rootLines"
              :key="shortcut.key"
              :shortcut="shortcut"
            />
          </div>
        </div>

        <p
          v-if="bookmarkedOnly && bookmarkStore.slugs.value.length === 0"
          class="text-xs text-muted-foreground"
        >
          Set bookmarks from directory sidebars.
        </p>

        <div
          v-for="stream in globalStreams"
          :key="`global/${stream.slug}`"
          class="space-y-1"
        >
          <SidebarStreamItem
            :stream="stream"
            :label="stream.name"
            icon="ph:terminal"
            :route="{ name: 'stream', params: { streamSlug: stream.slug } }"
            @start="streamUpdate($event, 'start')"
            @stop="streamUpdate($event, 'stop')"
            @restart="streamUpdate($event, 'restart')"
            @close="streamUpdate($event, 'close')"
          />
        </div>

        <div
          v-for="project in projects"
          :key="`project/${project.slug}`"
          class="space-y-2"
        >
          <div
            v-if="project.missing"
            class="flex items-center gap-2 rounded-md px-2 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground/60"
            title="Missing on this machine"
          >
            <FolderX class="size-3.5" />
            <span class="min-w-0 flex-1 truncate">{{ project.name }}</span>
            <Button
              v-if="project.restore"
              size="sm"
              variant="outline"
              class="h-6 gap-1 px-2 text-[11px] normal-case tracking-normal"
              @click="restoreFolder(project.slug, null, project.name, project.restore)"
            >
              <Download class="size-3" />
              {{ project.restore.name }}
            </Button>
          </div>
          <RouterLink
            v-else
            :to="{ name: 'project', params: { projectSlug: projectPageSlug(project) } }"
            data-arrow-row
            class="group flex items-center gap-2 rounded-md px-2 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-accent/50"
          >
            <button
              v-if="project.collapsible"
              type="button"
              class="-m-0.5 flex shrink-0 items-center justify-center rounded p-0.5 hover:bg-accent hover:text-foreground"
              :title="isFolded(project) ? 'Unfold the section' : 'Fold the section'"
              :aria-label="`${isFolded(project) ? 'Unfold' : 'Fold'} ${project.name}`"
              :aria-expanded="!isFolded(project)"
              @click.prevent.stop="toggleFolded(project.slug)"
            >
              <FolderDot
                v-if="isFolded(project)"
                class="size-3.5"
              />
              <FolderTree
                v-else
                class="size-3.5"
              />
            </button>
            <FolderTree
              v-else
              class="size-3.5 shrink-0"
            />
            <span class="min-w-0 flex-1 truncate">{{ project.name }}</span>
            <span
              v-if="isFolded(project) && project.running"
              class="size-2 shrink-0 rounded-full bg-valid"
              title="A command of the section runs"
            />
            <div :class="hoverButtonsClass()">
              <Button
                v-if="project.startable"
                size="icon"
                variant="ghost"
                class="size-5"
                title="Start the section"
                @click.prevent.stop="startProject(project)"
              >
                <Play class="size-3" />
              </Button>
              <Button
                v-if="project.running"
                size="icon"
                variant="ghost"
                class="size-5"
                title="Stop the section"
                @click.prevent.stop="stopProject(project)"
              >
                <Square class="size-3" />
              </Button>
              <Button
                v-if="project.closable"
                size="icon"
                variant="ghost"
                class="size-5"
                title="Close the stopped terminals of the section"
                :aria-label="`Close the stopped terminals of ${project.name}`"
                @click.prevent.stop="closeProject(project)"
              >
                <Trash2 class="size-3" />
              </Button>
            </div>
            <template v-if="sidebarSettings.worktrees">
              <SidebarWorktreeMenu
                v-for="repository in project.repositories"
                :key="repository"
                :section="project.slug"
                :repository="repository"
              />
            </template>
            <ShortcutLine
              v-for="shortcut in project.icons"
              :key="shortcut.key"
              :shortcut="shortcut"
              compact
            />
          </RouterLink>

          <div
            v-if="!isFolded(project)"
            class="space-y-1 pl-2"
          >
            <SidebarStreamItem
              v-for="stream in project.streams"
              :key="`project/${project.slug}/stream/${stream.slug}`"
              :stream="stream"
              :label="stream.name"
              :route="{ name: 'project-stream', params: { projectSlug: stream.projectSlug!, streamSlug: stream.slug } }"
              @start="streamUpdate($event, 'start')"
              @stop="streamUpdate($event, 'stop')"
              @restart="streamUpdate($event, 'restart')"
              @close="streamUpdate($event, 'close')"
            />

            <template
              v-for="{ key, line, directory } in project.content"
              :key="`project/${project.slug}/${key}`"
            >
              <ShortcutLine
                v-if="line"
                :shortcut="line"
              />
              <div
                v-else-if="directory"
                class="space-y-1"
              >
                <div
                  v-if="directory.absentFrom"
                  class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground/60"
                  :title="`Not in the worktree ${directory.absentFrom}`"
                >
                  <FolderX class="size-3.5 shrink-0" />
                  <span class="min-w-0 flex-1 truncate">{{ directory.name }}</span>
                  <GitBranch class="size-3 shrink-0" />
                </div>
                <div
                  v-else-if="directory.missing"
                  class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground/60"
                  title="Missing on this machine"
                >
                  <FolderX class="size-3.5 shrink-0" />
                  <span class="min-w-0 flex-1 truncate">{{ directory.name }}</span>
                  <Button
                    v-if="directory.restore"
                    size="sm"
                    variant="outline"
                    class="h-6 gap-1 px-2 text-[11px]"
                    @click="restoreFolder(project.slug, directory.slug, directory.name, directory.restore)"
                  >
                    <Download class="size-3" />
                    {{ directory.restore.name }}
                  </Button>
                </div>
                <RouterLink
                  v-else
                  :to="{ name: 'directory', params: { projectSlug: directory.projectSlug, directorySlug: directory.slug } }"
                  data-arrow-row
                  class="group relative flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm transition-colors hover:bg-accent/60"
                  :class="{
                    'bg-accent/60': directory.stream?.status === 'RUNNING',
                    'border-destructive/40': directory.stream?.status === 'ERROR',
                    'border-valid/40': directory.stream?.status === 'STOPPED',
                    'border-transparent': directory.stream?.status !== 'ERROR' && directory.stream?.status !== 'STOPPED'
                  }"
                  @click.capture="runDefaultActionFromRow($event, directory)"
                >
                  <span
                    v-if="directory.stream?.unread"
                    class="pointer-events-none absolute -right-0.5 -top-0.5 z-10"
                  >
                    <span class="relative flex size-3">
                      <span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
                      <span class="relative inline-flex size-3 rounded-full bg-sky-500" />
                    </span>
                  </span>
                  <Icon
                    :icon="iconFromMeta(directory.meta, 'lucide:folder-tree')"
                    class="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span class="min-w-0 flex-1 truncate">{{ directory.name }}</span>
                  <div :class="hoverButtonsClass()">
                    <Button
                      v-if="directory.stream && directory.stream.status !== 'RUNNING'"
                      size="icon"
                      variant="ghost"
                      class="size-6"
                      title="Close"
                      :aria-label="`Close the terminal of ${directory.name}`"
                      @click.prevent.stop="streamUpdate(directory.stream.slug, 'close')"
                    >
                      <Trash2 class="size-3.5" />
                    </Button>
                    <Button
                      v-if="directory.defaultAction && directory.defaultAction.trigger !== 'row' && !(directory.defaultAction.command && directory.stream?.status === 'RUNNING')"
                      size="icon"
                      variant="ghost"
                      class="size-6"
                      :title="directory.defaultAction.shortcut.name"
                      @click.prevent.stop="directory.defaultAction.shortcut.open()"
                    >
                      <Icon
                        :icon="directory.defaultAction.shortcut.icon"
                        class="size-3.5"
                      />
                    </Button>
                    <Button
                      v-if="directory.stream && directory.stream.status === 'RUNNING'"
                      size="icon"
                      variant="ghost"
                      class="size-6"
                      @click.prevent.stop="streamUpdate(directory.stream.slug, 'stop')"
                    >
                      <Square class="size-3.5" />
                    </Button>
                    <Button
                      v-if="directory.stream && directory.stream.status === 'RUNNING'"
                      size="icon"
                      variant="ghost"
                      class="size-6"
                      @click.prevent.stop="streamUpdate(directory.stream.slug, 'restart')"
                    >
                      <RotateCcw class="size-3.5" />
                    </Button>
                  </div>
                  <span
                    v-if="directory.servedBy.length"
                    class="flex shrink-0 text-primary"
                    :title="directory.servedBy.map(served => `${served.host} served by ${served.worktree}`).join('\n')"
                    :aria-label="directory.servedBy.map(served => `${served.host} served by ${served.worktree}`).join(', ')"
                  >
                    <Waypoints class="size-3.5" />
                  </span>
                  <DropdownMenuRoot v-if="directory.runningCopies.length && directory.repository">
                    <DropdownMenuTrigger as-child>
                      <button
                        type="button"
                        class="-my-1 flex h-5 shrink-0 items-center gap-0.5 rounded px-1 text-[11px] text-valid hover:bg-accent"
                        :title="`Runs in ${directory.runningCopies.join(', ')}`"
                        :aria-label="`Runs in the worktrees ${directory.runningCopies.join(', ')}`"
                        @click.prevent.stop
                      >
                        <GitBranch class="size-3" />
                        {{ directory.runningCopies.length }}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuContent
                        align="end"
                        :side-offset="4"
                        class="z-50 min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
                      >
                        <DropdownMenuItem
                          v-for="name in directory.runningCopies"
                          :key="name"
                          class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                          @select="worktreesStore.choose(directory.repository, name)"
                        >
                          <GitBranch class="size-3.5" />
                          {{ name }}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenuPortal>
                  </DropdownMenuRoot>
                  <ShortcutLine
                    v-for="shortcut in directory.icons"
                    :key="shortcut.key"
                    :shortcut="shortcut"
                    compact
                  />
                </RouterLink>

                <div
                  v-if="directory.lines.length"
                  class="space-y-1 pl-2"
                >
                  <ShortcutLine
                    v-for="shortcut in directory.lines"
                    :key="shortcut.key"
                    :shortcut="shortcut"
                    nested
                  />
                </div>

                <div class="space-y-1 pl-2">
                  <SidebarStreamItem
                    v-for="stream in directory.streams"
                    :key="`project/${project.slug}/directory/${directory.slug}/stream/${stream.slug}`"
                    :stream="stream"
                    :label="runsElsewhere(directory, stream) ? directory.name : stream.name"
                    :icon="resolveStreamIcon(directory, stream)"
                    :placed="runsElsewhere(directory, stream)"
                    nested
                    :route="{
                      name: 'directory-stream',
                      params: { projectSlug: stream.projectSlug!, directorySlug: directory.slug, streamSlug: stream.slug }
                    }"
                    @start="streamUpdate($event, 'start')"
                    @stop="streamUpdate($event, 'stop')"
                    @restart="streamUpdate($event, 'restart')"
                    @close="streamUpdate($event, 'close')"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </ScrollArea>
    <Separator />
    <AuthSession v-if="sidebarSettings.login" />
    <div class="flex items-center justify-between px-3 pt-2">
      <Button
        as-child
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        :class="shownMark('dashboard')"
      >
        <RouterLink
          :to="{ name: 'dashboard' }"
          title="Home"
          aria-label="Home"
        >
          <House class="size-3.5" />
        </RouterLink>
      </Button>
      <Button
        v-if="configStore.mcp.value?.enabled"
        as-child
        size="icon"
        variant="ghost"
        class="relative size-8 shrink-0"
        :class="shownMark('agents')"
      >
        <RouterLink
          :to="{ name: 'agents', query: mcpWaiting ? { tab: 'waiting' } : {} }"
          :title="mcpWaiting ? `Agents: ${mcpWaiting} waiting` : 'Agents'"
        >
          <Bot class="size-3.5" />
          <span
            v-if="mcpWaiting"
            class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-semibold text-white"
          >{{ mcpWaiting }}</span>
        </RouterLink>
      </Button>
      <Separator
        orientation="vertical"
        class="data-[orientation=vertical]:h-4"
      />
      <Button
        v-if="foldable && projects.length"
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        :title="everyFolded ? 'Unfold every section' : 'Fold every section'"
        :aria-label="everyFolded ? 'Unfold every section' : 'Fold every section'"
        @click="foldAll(!everyFolded)"
      >
        <ChevronsUpDown
          v-if="everyFolded"
          class="size-3.5"
        />
        <ChevronsDownUp
          v-else
          class="size-3.5"
        />
      </Button>
      <Button
        v-if="sidebarSettings.worktrees && worktreesStore.byRepository.value.size"
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        :title="everyWorktree ? 'Show the terminals of the worktree shown only' : 'Show the terminals of every worktree'"
        :aria-pressed="everyWorktree"
        @click="everyWorktree = !everyWorktree"
      >
        <Layers
          class="size-3.5"
          :class="{ 'fill-current': everyWorktree }"
        />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        title="Bookmarks only"
        @click="bookmarkedOnly = !bookmarkedOnly"
      >
        <Bookmark
          class="size-3.5"
          :class="{ 'fill-current': bookmarkedOnly }"
        />
      </Button>
      <Button
        v-if="bootstrapStore.todo.value.length"
        size="icon"
        variant="ghost"
        class="relative size-8 shrink-0"
        :title="`Setup: ${bootstrapStore.todo.value.length} to finish`"
        :aria-label="`Setup: ${bootstrapStore.todo.value.length} to finish`"
        @click="bootstrapStore.propose()"
      >
        <Wrench class="size-3.5" />
        <span class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-semibold text-white">{{ bootstrapStore.todo.value.length }}</span>
      </Button>
      <Button
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        title="Read the configuration files again"
        aria-label="Read the configuration files again"
        @click="wsStore.reconfigure()"
      >
        <RefreshCw class="size-3.5" />
      </Button>
      <PaletteMenu />
    </div>
    <p
      class="truncate px-3 pt-0.5 pb-1.5 text-center text-[11px] text-muted-foreground"
      :title="`${configStore.displayName.value} ${appVersion}`"
    >
      {{ configStore.displayName.value }} · {{ appVersion }}
    </p>
  </aside>
</template>

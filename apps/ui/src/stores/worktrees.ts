import { computed, effectScope, ref, watch } from 'vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import { useStorage } from '@vueuse/core'
import type { DirectoryDefinition, ProjectDefinition, WorktreeDefinition, WorktreeFilesPayload, WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
import router from '@/router'
import configStore from './config'

/** A git worktree holding copies of sections, as the sidebar offers it. */
export interface WorktreeEntry {
  name: string
  branch: string
  path: string
  repository: string
  /** Whether a command of one of its copies runs. */
  running: boolean
}

/**
 * Gives the slug of the copy of a section in a worktree.
 * @param section The slug of the section itself.
 * @param worktree The name of the worktree.
 * @returns The slug of the copy.
 */
export function copySlug (section: string, worktree: string): string {
  return `${section}@${worktree}`
}

/**
 * Gives the worktree a section is a copy in.
 * @param projectSlug The slug of the section or of its copy, null outside any section.
 * @returns The worktree, null for a section itself or an unknown one.
 */
export function worktreeOf (projectSlug: string | null): WorktreeDefinition | null {
  return projectSlug ? configStore.projects.value?.[projectSlug]?.worktree ?? null : null
}

/**
 * Gives the worktree holding copies of sections whose folder holds a folder.
 * @param folder The folder, such as the one a command runs in.
 * @returns The worktree, null when none holds the folder.
 */
export function worktreeAt (folder: string): WorktreeDefinition | null {
  return Object.values(configStore.projects.value ?? {}).find(project => project.worktree && (folder === project.worktree.path || folder.startsWith(`${project.worktree.path}/`)))?.worktree ?? null
}

/**
 * Which worktree of each repository the sidebar shows: the one of the page open when it shows a copy of a
 * section, else the one chosen last, remembered across reloads, else the folders of the sections themselves.
 */
class WorktreesStore {
  /** The worktree chosen last for each repository, by repository. */
  private readonly _chosen = useStorage<Record<string, string>>('devtool-worktrees', {}, undefined, { mergeDefaults: true })

  /** The page open last in each worktree of each repository, by repository then worktree, `''` for the sections themselves. */
  private readonly _pages = useStorage<Record<string, Record<string, string>>>('devtool-worktree-pages', {}, undefined, { mergeDefaults: true })

  /** Whether the pages opened are followed, so that each is remembered once. */
  private _following = false

  /**
   * Starts remembering each page of a section, of a project or of a terminal opened as the last one of its worktree,
   * once the configuration and the terminal it names are known; starting again does nothing.
   */
  follow (): void {
    if (this._following) {
      return
    }
    this._following = true
    let remembered: string | null = null
    effectScope(true).run(() => {
      watch([() => router.currentRoute.value, () => configStore.projects.value, () => configStore.commandStreams.value.length], ([route]) => {
        if (route.fullPath !== remembered && this.remember(route)) {
          remembered = route.fullPath
        }
      }, { immediate: true })
    })
  }

  /**
   * Gives the worktree a page belongs to and the repositories it is a worktree of: the worktree of the copy of a
   * section it shows, or the one holding the folder of a terminal of a section itself or of no section, else the
   * sections themselves.
   * @param route The page.
   * @returns The worktree, null for the sections themselves, with its repositories; null for a page of no section and
   * no worktree.
   */
  private placeOf (route: RouteLocationNormalizedLoaded): { worktree: string | null, repositories: string[] } | null {
    const projects = configStore.projects.value ?? {}
    const { projectSlug, directorySlug, streamSlug } = route.params
    const project = typeof projectSlug === 'string' && Object.hasOwn(projects, projectSlug) ? projects[projectSlug] : undefined
    if (project?.worktree) {
      return { worktree: project.worktree.name, repositories: [project.worktree.repository] }
    }
    const stream = typeof streamSlug === 'string' ? configStore.commandStreams.value.find(entry => entry.slug === streamSlug) : undefined
    if (typeof streamSlug === 'string' && !stream) {
      return null
    }
    const holder = stream ? worktreeAt(stream.cwd) : null
    if (holder) {
      return { worktree: holder.name, repositories: [holder.repository] }
    }
    if (!project) {
      return null
    }
    const directory = typeof directorySlug === 'string' ? project.directories[directorySlug] as DirectoryDefinition | undefined : undefined
    const repositories = directory?.repository ? [directory.repository] : Object.values(project.directories).flatMap(entry => (entry.repository ? [entry.repository] : []))
    return { worktree: null, repositories: [...new Set(repositories)] }
  }

  /**
   * Remembers a page as the last one opened in its worktree, for each repository it is a worktree of; a page of the
   * sections themselves counts for the worktree the sidebar shows, the one it is opened from.
   * @param route The page.
   * @returns Whether the worktree of the page could be told, the page then remembered; false while the configuration
   * or the terminal it shows is not known yet, or for a page of no section and no worktree.
   */
  private remember (route: RouteLocationNormalizedLoaded): boolean {
    const place = this.placeOf(route)
    if (!place) {
      return false
    }
    const changed = place.repositories.map(repository => ({ repository, key: place.worktree ?? this.shown(repository) ?? '' }))
      .filter(({ repository, key }) => this._pages.value[repository]?.[key] !== route.fullPath)
    if (changed.length) {
      const pages = { ...this._pages.value }
      for (const { repository, key } of changed) {
        pages[repository] = { ...pages[repository], [key]: route.fullPath }
      }
      this._pages.value = pages
    }
    return true
  }

  /**
   * Gives the page opened last in a worktree of a repository, or, once it shows nothing anymore, the page of its
   * project, else of its section.
   * @param repository The repository.
   * @param worktree The name of the worktree, null for the sections themselves.
   * @returns The address of the page, null when none is remembered or neither it nor its section exists anymore.
   */
  private lastPage (repository: string, worktree: string | null): string | null {
    const address = this._pages.value[repository]?.[worktree ?? '']
    if (!address) {
      return null
    }
    const { params, matched } = router.resolve(address)
    const { projectSlug, directorySlug, streamSlug } = params
    const project = typeof projectSlug === 'string' ? configStore.projects.value?.[projectSlug] : undefined
    if (!matched.length || (typeof projectSlug === 'string' && !project)) {
      return null
    }
    const directory = typeof directorySlug === 'string' && project && Object.hasOwn(project.directories, directorySlug) ? directorySlug : null
    const streamGone = typeof streamSlug === 'string' && !configStore.commandStreams.value.some(stream => stream.slug === streamSlug)
    if ((typeof directorySlug !== 'string' || directory) && !streamGone) {
      return address
    }
    if (!project) {
      return null
    }
    return router.resolve(directory ? { name: 'directory', params: { projectSlug: project.slug, directorySlug: directory } } : { name: 'project', params: { projectSlug: project.slug } }).fullPath
  }

  /** The local files of each worktree, as the server listed or copied them last, by copy of a section in it. */
  files = ref<Record<string, WorktreeFilesPayload>>({})

  /** What removing each worktree would lose and stop, or what removing it did, by copy of a section in it. */
  removals = ref<Record<string, WorktreeRemovalPayload>>({})

  /** The worktrees of each repository, by repository, sorted by name. */
  readonly byRepository = computed(() => {
    const worktrees = new Map<string, Map<string, WorktreeEntry>>()
    const copies = Object.values(configStore.projects.value ?? {}).filter((project): project is ProjectDefinition & { worktree: WorktreeDefinition } => project.worktree !== null)
    for (const { slug, worktree } of copies) {
      const entries = worktrees.get(worktree.repository) ?? new Map<string, WorktreeEntry>()
      const running = configStore.commandStreams.value.some(stream => stream.projectSlug === slug && stream.status === 'RUNNING')
      const known = entries.get(worktree.name)
      entries.set(worktree.name, { name: worktree.name, branch: worktree.branch, path: worktree.path, repository: worktree.repository, running: running || (known?.running ?? false) })
      worktrees.set(worktree.repository, entries)
    }
    return new Map([...worktrees].map(([repository, entries]) => [repository, [...entries.values()].sort((a, b) => a.name.localeCompare(b.name))]))
  })

  /**
   * The worktree of the page open: the one the copy of a section it shows is in, or, for a command of a section
   * itself, the one holding the folder the command runs in; null for none.
   */
  private readonly _routed = computed(() => {
    const { projectSlug, streamSlug } = router.currentRoute.value.params
    const project = typeof projectSlug === 'string' ? configStore.projects.value?.[projectSlug] : undefined
    if (project?.worktree) {
      return project.worktree
    }
    const stream = typeof streamSlug === 'string' ? configStore.commandStreams.value.find(entry => entry.slug === streamSlug) : undefined
    return stream ? worktreeAt(stream.cwd) : null
  })

  /**
   * Gives the worktree of a repository the sidebar shows.
   * @param repository The repository.
   * @returns The name of the worktree, null for the folders of the sections themselves.
   */
  shown (repository: string): string | null {
    const routed = this._routed.value
    if (routed?.repository === repository) {
      return routed.name
    }
    const chosen = this._chosen.value[repository] as string | undefined
    return chosen && this.byRepository.value.get(repository)?.some(entry => entry.name === chosen) ? chosen : null
  }

  /**
   * Shows a worktree of a repository. When the page open belongs to the repository, opens the page opened last in
   * that worktree while it still shows something, else the same page of the
   * project in the worktree (its files or command when it has them, else the project, else the section), or the
   * section itself when the worktree holds no copy of it, so the page never keeps showing another worktree; a command
   * of a section itself run in a worktree stays open only for that worktree.
   * @param repository The repository.
   * @param worktree The name of the worktree, null for the folders of the sections themselves.
   */
  choose (repository: string, worktree: string | null): void {
    const chosen = { ...this._chosen.value }
    if (worktree) {
      chosen[repository] = worktree
    } else {
      delete chosen[repository]
    }
    this._chosen.value = chosen

    const projects = configStore.projects.value ?? {}
    const { name, params, fullPath } = router.currentRoute.value
    const last = this.placeOf(router.currentRoute.value)?.repositories.includes(repository) ? this.lastPage(repository, worktree) : null
    if (last) {
      if (last !== fullPath) {
        void router.push(last)
      }
      return
    }
    if (typeof params.projectSlug !== 'string' || !Object.hasOwn(projects, params.projectSlug)) {
      return
    }
    const base = projects[params.projectSlug].worktree?.base ?? params.projectSlug
    if (!Object.values(projects[base]?.directories ?? {}).some(directory => directory.repository === repository)) {
      return
    }
    const target = worktree ? copySlug(base, worktree) : base
    const stream = typeof params.streamSlug === 'string' && !projects[params.projectSlug].worktree ? configStore.commandStreams.value.find(entry => entry.slug === params.streamSlug) : undefined
    const holder = stream ? worktreeAt(stream.cwd) : null
    if (holder?.repository === repository) {
      if (holder.name !== worktree) {
        const shown = Object.hasOwn(projects, target) ? target : base
        const directory = typeof params.directorySlug === 'string' ? projects[shown].directories[params.directorySlug] as DirectoryDefinition | undefined : undefined
        void router.push(directory ? { name: 'directory', params: { projectSlug: shown, directorySlug: directory.slug } } : { name: 'project', params: { projectSlug: shown } })
      }
      return
    }
    if (!Object.hasOwn(projects, target)) {
      if (name !== 'project' || params.projectSlug !== base) {
        void router.push({ name: 'project', params: { projectSlug: base } })
      }
      return
    }
    if (target === params.projectSlug) {
      return
    }
    const directory = typeof params.directorySlug === 'string' ? projects[target].directories[params.directorySlug] as DirectoryDefinition | undefined : undefined
    if (!directory) {
      void router.push({ name: 'project', params: { projectSlug: target } })
      return
    }
    const kept = (name === 'directory-files' && typeof params.fileSpace === 'string' && Object.hasOwn(directory.files, params.fileSpace))
      || (name === 'directory-command' && typeof params.commandSlug === 'string' && Object.hasOwn(directory.extras, params.commandSlug))
    void router.push(kept ? { name, params: { ...params, projectSlug: target } } : { name: 'directory', params: { projectSlug: target, directorySlug: directory.slug } })
  }

  /**
   * Takes the local files of a worktree the server listed or copied.
   * @param payload The files.
   */
  loadFiles (payload: WorktreeFilesPayload): void {
    this.files.value = { ...this.files.value, [payload.section]: payload }
  }

  /**
   * Takes what removing a worktree would lose and stop, or what removing it did, as the server told it.
   * @param payload The removal.
   */
  loadRemoval (payload: WorktreeRemovalPayload): void {
    this.removals.value = { ...this.removals.value, [payload.section]: payload }
  }

  /**
   * Forgets what the server told last about the local files and the removal of a worktree, before asking again.
   * @param section The copy of a section in the worktree.
   */
  forget (section: string): void {
    const { [section]: _files, ...files } = this.files.value
    const { [section]: _removal, ...removals } = this.removals.value
    this.files.value = files
    this.removals.value = removals
  }
}

export default new WorktreesStore()

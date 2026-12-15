import { computed, ref } from 'vue'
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
 * Which worktree of each repository the sidebar shows: the one of the page open when it shows a copy of a
 * section, else the one chosen last, remembered across reloads, else the folders of the sections themselves.
 */
class WorktreesStore {
  /** The worktree chosen last for each repository, by repository. */
  private readonly _chosen = useStorage<Record<string, string>>('devtool-worktrees', {}, undefined, { mergeDefaults: true })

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

  /** The worktree of the page open, null when it shows no copy of a section. */
  private readonly _routed = computed(() => {
    const slug = router.currentRoute.value.params.projectSlug
    return typeof slug === 'string' ? configStore.projects.value?.[slug]?.worktree ?? null : null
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
   * Shows a worktree of a repository. When the page open belongs to the repository, opens the same page of the
   * project in the worktree (its files or command when it has them, else the project, else the section), or the
   * section itself when the worktree holds no copy of it, so the page never keeps showing another worktree.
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
    const { name, params } = router.currentRoute.value
    if (typeof params.projectSlug !== 'string' || !Object.hasOwn(projects, params.projectSlug)) {
      return
    }
    const base = projects[params.projectSlug].worktree?.base ?? params.projectSlug
    if (!Object.values(projects[base]?.directories ?? {}).some(directory => directory.repository === repository)) {
      return
    }
    const target = worktree ? copySlug(base, worktree) : base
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

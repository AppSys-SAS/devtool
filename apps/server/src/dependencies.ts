import type { DirectoryDependency } from '@appsys-sas/devtool-shared'
import { type DependencyLookup, type DependencyName, dependencyKey, type VariableOwner, type VariableView } from './config-variables.js'
import type { DependencyChoice } from './worktree-state.js'

/** A git worktree and the copies of projects it holds. */
export interface WorktreeProjects {
  /** The repository of the worktree, its folder shared by every worktree. */
  repository: string
  /** The folder of the worktree. */
  path: string
  /** The name of the worktree. */
  name: string
  /** What the variables of each project holding a copy in the worktree stand for there, by slug. */
  projects: Record<string, VariableOwner>
}

/** What the variables of a project take from other projects, as they are replaced. */
export interface DependencyReader {
  /** Picks the copy of a project a variable takes its value from, and keeps what it takes. */
  lookup: DependencyLookup
  /**
   * Lists what the variables replaced so far took from other projects.
   * @returns The dependencies, in the order they were first named.
   */
  list: () => DirectoryDependency[]
}

/**
 * Gives a value of a project a variable takes, as the dependencies list it.
 * @param project The project.
 * @param dependency What the variable takes.
 * @returns The folder, the port or the first host of the service, null when the project has none.
 */
function dependencyValue (project: VariableOwner, dependency: DependencyName): string | null {
  if (dependency.kind === 'dir') {
    return project.dir
  }
  if (dependency.kind === 'port') {
    return Object.hasOwn(project.ports, dependency.name!) ? String(project.ports[dependency.name!]) : null
  }
  return Object.hasOwn(project.hosts, dependency.name!) ? project.hosts[dependency.name!][0] ?? '' : null
}

/**
 * Where the values the projects take from each other come from: by default the copy of the project named in the
 * same worktree, or the project in the sections themselves when the worktree holds no copy of it, unless another
 * copy was chosen for that value of that project, in that place.
 */
export class ProjectDependencies {
  private readonly _base: VariableView
  private readonly _worktrees: WorktreeProjects[]
  private readonly _choices: DependencyChoice[]

  /**
   * @param base What the variables stand for in the folders of the sections themselves.
   * @param worktrees The worktrees and the copies of projects they hold.
   * @param choices The copies chosen.
   */
  constructor (base: VariableView, worktrees: WorktreeProjects[], choices: DependencyChoice[]) {
    this._base = base
    this._worktrees = worktrees
    this._choices = choices
  }

  /**
   * Starts reading what the variables of a project take from other projects.
   * @param section The slug of the section itself holding the project.
   * @param project The slug of the project.
   * @param owner The worktree of the copy of the project, null for the project in the sections themselves.
   * @param view What the variables stand for where the project is.
   * @returns The reader.
   */
  of (section: string, project: string, owner: WorktreeProjects | null, view: VariableView): DependencyReader {
    const taken = new Map<string, { dependency: DirectoryDependency, source: VariableOwner }>()
    const lookup: DependencyLookup = named => {
      const fallback = Object.hasOwn(view.projects, named.project) ? view.projects[named.project] : undefined
      if (named.project === project || !fallback || dependencyValue(fallback, named) === null) {
        return undefined
      }
      const key = dependencyKey(named)
      const known = taken.get(key)
      if (known) {
        return known.source
      }
      const holders = this._worktrees.filter(worktree => Object.hasOwn(worktree.projects, named.project))
      const sameOwner = (candidate: DependencyChoice): boolean => (candidate.owner === null ? owner === null : owner?.repository === candidate.owner.repository && owner.path === candidate.owner.worktree)
      const choice = this._choices.find(candidate => candidate.section === section && candidate.project === project && candidate.dependency === key && sameOwner(candidate))
      const chosen = choice?.source ? holders.find(worktree => worktree.repository === choice.source!.repository && worktree.path === choice.source!.worktree) : null
      let from: WorktreeProjects | null = owner && Object.hasOwn(owner.projects, named.project) ? owner : null
      let unavailable: string | null = null
      if (choice && chosen !== undefined) {
        from = chosen
      } else if (choice?.source) {
        unavailable = this._worktrees.find(worktree => worktree.repository === choice.source!.repository && worktree.path === choice.source!.worktree)?.name ?? choice.source.worktree
      }
      const source = from ? from.projects[named.project] : this._base.projects[named.project]
      taken.set(key, {
        source,
        dependency: {
          key,
          project: named.project,
          kind: named.kind,
          name: named.name,
          value: dependencyValue(source, named) ?? '',
          from: from?.name ?? null,
          chosen: Boolean(choice) && unavailable === null,
          worktrees: holders.map(worktree => worktree.name),
          unavailable
        }
      })
      return source
    }
    return { lookup, list: () => [...taken.values()].map(({ dependency }) => dependency) }
  }
}

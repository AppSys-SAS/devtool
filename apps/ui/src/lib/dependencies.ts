import type { DependencySource, DirectoryDependency } from '@appsys-sas/devtool-shared'

/**
 * Gives where a dependency comes from by default: the copy in the worktree of the project taking it, else the section
 * itself.
 * @param dependency The dependency.
 * @param place The worktree of the project taking it, null for the project in the section itself.
 * @returns The worktree, null for the section itself.
 */
export function defaultSource (dependency: DirectoryDependency, place: string | null): string | null {
  return place !== null && dependency.worktrees.includes(place) ? place : null
}

/**
 * Asks for dependencies to come from a worktree, those it cannot give left as they are. Those it gives already are
 * asked for too, as an earlier change still being applied may take them away from it.
 * @param dependencies The dependencies.
 * @param worktree The worktree, null for the sections themselves, which can give every one.
 * @returns The dependencies to change, with the worktree.
 */
export function sourcesFrom (dependencies: DirectoryDependency[], worktree: string | null): DependencySource[] {
  return dependencies
    .filter(dependency => worktree === null || dependency.worktrees.includes(worktree))
    .map(dependency => ({ dependency: dependency.key, worktree }))
}

/**
 * Lists what changes for dependencies to go back to their default, those no choice was made for left as they are.
 * @param dependencies The dependencies.
 * @param place The worktree of the project taking them, null for the project in the section itself.
 * @returns The dependencies to change, each with its default.
 */
export function defaultSources (dependencies: DirectoryDependency[], place: string | null): DependencySource[] {
  return dependencies
    .filter(dependency => dependency.chosen || dependency.unavailable !== null)
    .map(dependency => ({ dependency: dependency.key, worktree: defaultSource(dependency, place) }))
}

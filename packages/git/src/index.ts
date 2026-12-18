import type { GitForge } from './forge/forge.js'
import { github } from './forge/github/github.js'
import { gitlab } from './forge/gitlab/gitlab.js'
import type { ForgeRepository } from './repository.js'

export * from './branches.js'
export * from './conflicts.js'
export * from './forge/forge.js'
export * from './history.js'
export * from './media.js'
export { keptRefsVersion, onTagsRead } from './ref-cache.js'
export * from './repository.js'
export * from './stash.js'
export { GIT_ACTION_OUTPUT_CHARS, GIT_ACTION_TIMEOUT_MS, GIT_TIMEOUT_MS, type GitActionOutcome, isGitRefusal, MAX_OUTPUT_BYTES, runGitAction } from './run.js'
export * from './status.js'
export * from './worktrees.js'

/** The forges whose pull requests the devtool reads, in the order they are guessed from a host. */
export const FORGES: GitForge[] = [github, gitlab]

/**
 * Finds the forge of a repository.
 * @param name The name the configuration gives, null to guess it from the host.
 * @param repository The repository.
 * @returns The forge, null when the name is unknown or the host matches none.
 */
export function findForge (name: string | null, repository: ForgeRepository): GitForge | null {
  return FORGES.find(forge => (name === null ? forge.matches(repository.host) : forge.name === name)) ?? null
}

import type { GitCheckoutPayload } from '@appsys-sas/devtool-shared'
import configStore from '@/stores/config'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

/**
 * Gives the section, and the project in it, a terminal of a checkout belongs to: the first section or project of the
 * configuration leading to the repository, taken in the copy of that section a worktree holds when the copy has it.
 * @param repository The identifier of the repository.
 * @param checkout The checkout.
 * @returns The section and the project, null for the project when the terminal belongs to the section, or null when
 * no section of the configuration leads to the repository.
 */
function terminalPlace (repository: string, checkout: GitCheckoutPayload): { section: string, project: string | null } | null {
  const projects = configStore.projects.value ?? {}
  const owner = gitStore.repositories.value?.find(entry => entry.id === repository)?.owners[0]
  const base = owner ? projects[owner.section] : undefined
  if (!owner || !base) {
    return null
  }
  const has = (slug: string): boolean => owner.project === null || owner.project in (projects[slug]?.directories ?? {})
  const copy = checkout.main ? undefined : checkout.sections.find(slug => projects[slug]?.worktree?.base === owner.section && has(slug))
  const section = copy ?? owner.section
  return { section, project: has(section) ? owner.project : null }
}

/**
 * Opens a terminal of the devtool at the root of a checkout, its main working tree or a worktree, and shows it among
 * the terminals of the section or project the checkout belongs to, else among those of no project; its shell is
 * stopped by SIGHUP, as a terminal closed, an interactive shell ignoring SIGTERM.
 * @param repository The identifier of the repository.
 * @param checkout The checkout.
 */
export function openCheckoutTerminal (repository: string, checkout: GitCheckoutPayload): void {
  const shown = gitStore.repositories.value?.find(entry => entry.id === repository)
  const place = terminalPlace(repository, checkout)
  const folder = checkout.path.split(/[\\/]/).filter(Boolean).pop() ?? checkout.path
  const name = `Terminal · ${checkout.main && shown ? shown.name : folder}`
  wsStore.newCommandStream(place?.section ?? null, place?.project ?? null, false, [], {}, 'SIGHUP', false, name, { redirect: true, cwd: checkout.path })
}

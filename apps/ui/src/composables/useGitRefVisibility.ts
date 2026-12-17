import { computed, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue'
import { createGlobalState, useLocalStorage } from '@vueuse/core'
import { Eye, EyeOff, Focus } from '@lucide/vue'
import type { GitRefNames } from '@appsys-sas/devtool-shared'
import { isGitRefName, NO_REF_NAMES } from '@appsys-sas/devtool-shared'
import type { ContextMenuEntry } from '@/components/ContextMenu.vue'

/** A kind of reference a history may hide or show alone. */
export type GitRefKind = keyof GitRefNames

/** The references a history hides, and those it shows alone. */
export interface GitRefVisibility {
  hidden: GitRefNames
  solo: GitRefNames
  /** Whether the references shown alone show only the commits the default branch does not hold. */
  own: boolean
}

/** What a history shows of the references of a repository, and how to change it. */
export interface GitRefVisibilityState {
  visibility: ComputedRef<GitRefVisibility>
  /** How many references or groups are hidden. */
  hiddenCount: ComputedRef<number>
  /** How many references are shown alone. */
  soloCount: ComputedRef<number>
  isHidden: (kind: GitRefKind, name: string) => boolean
  /** Whether a reference is hidden by a pattern hiding its whole group, which only showing the group shows again. */
  isHiddenByGroup: (kind: GitRefKind, name: string) => boolean
  isSolo: (kind: GitRefKind, name: string) => boolean
  setHidden: (kind: GitRefKind, name: string, hidden: boolean) => void
  setSolo: (kind: GitRefKind, name: string, solo: boolean) => void
  showAll: () => void
  leaveSolo: () => void
  setOwn: (own: boolean) => void
}

/** The visibility of the references of every repository, by repository, kept in the browser. */
const useVisibilities = createGlobalState(() => useLocalStorage<Record<string, GitRefVisibility>>('devtool-git-ref-visibility', {}))

/**
 * Gives names of references as kept, any name git could not take left out.
 * @param value The names kept.
 * @param patterns Whether patterns hiding a whole group are kept.
 * @returns The names.
 */
function readNames (value: unknown, patterns: boolean): GitRefNames {
  const names = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const list = (kind: GitRefKind): string[] => {
    const entry = names[kind]
    return Array.isArray(entry) ? entry.filter((name): name is string => isGitRefName(kind, name, patterns)) : []
  }
  return { local: list('local'), remote: list('remote'), tag: list('tag') }
}

/**
 * Gives the visibilities kept, by repository, none when what is kept is not an object.
 * @param value What is kept.
 * @returns The visibilities.
 */
function readVisibilities (value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/**
 * Gives names of references with one added or taken out.
 * @param names The names.
 * @param kind The kind of the reference.
 * @param name Its name.
 * @param present Whether it is added.
 * @returns The names.
 */
function withName (names: GitRefNames, kind: GitRefKind, name: string, present: boolean): GitRefNames {
  const others = names[kind].filter(entry => entry !== name)
  return { ...names, [kind]: present ? [...others, name] : others }
}

/**
 * Gives the patterns hiding a whole group a reference belongs to, as git matches them: every reference of its kind,
 * and for a branch of a remote every branch under each of its folders, a remote named with slashes included.
 * @param kind The kind of the reference.
 * @param name Its name.
 * @returns The patterns.
 */
function groupPatterns (kind: GitRefKind, name: string): string[] {
  if (kind !== 'remote') {
    return ['*']
  }
  const parts = name.split('/')
  return ['*', ...parts.slice(1).map((_, index) => `${parts.slice(0, index + 1).join('/')}/*`)]
}

/**
 * Gives the entries of the menu of a reference hiding it from the history, or showing it alone, and back.
 * @param state The visibility of the references of its repository.
 * @param kind The kind of the reference.
 * @param name Its name.
 * @returns The entries, followed by a separator.
 */
export function refVisibilityEntries (state: GitRefVisibilityState, kind: GitRefKind, name: string): ContextMenuEntry[] {
  const hidden = state.isHidden(kind, name)
  const solo = state.isSolo(kind, name)
  return [
    {
      label: hidden ? 'Show in the history' : 'Hide in the history',
      icon: hidden ? Eye : EyeOff,
      disabled: hidden && state.isHiddenByGroup(kind, name),
      run: () => state.setHidden(kind, name, !hidden)
    },
    { label: solo ? 'Stop showing it alone' : 'Show it alone in the history', icon: Focus, run: () => state.setSolo(kind, name, !solo) },
    'separator'
  ]
}

/**
 * Gives the references the history of a repository hides or shows alone, kept in the browser and shared by every page
 * of the repository.
 * @param repository The identifier of the repository.
 * @returns The visibility and how to change it.
 */
export function useGitRefVisibility (repository: MaybeRefOrGetter<string>): GitRefVisibilityState {
  const all = useVisibilities()
  const count = (names: GitRefNames): number => names.local.length + names.remote.length + names.tag.length
  const visibility = computed<GitRefVisibility>(() => {
    const kept = readVisibilities(all.value)[toValue(repository)] as Partial<GitRefVisibility> | undefined
    const solo = readNames(kept?.solo, false)
    return { hidden: readNames(kept?.hidden, true), solo, own: kept?.own === true && count(solo) > 0 }
  })

  /**
   * Keeps the visibility of the repository changed, the own commits only asked while references are shown alone,
   * none kept once it hides and shows alone nothing.
   * @param change Gives the visibility changed from the current one.
   */
  function update (change: (current: GitRefVisibility) => GitRefVisibility): void {
    const changed = change(visibility.value)
    const next = { ...changed, own: changed.own && count(changed.solo) > 0 }
    const id = toValue(repository)
    const others = Object.fromEntries(Object.entries(readVisibilities(all.value)).filter(([key]) => key !== id)) as Record<string, GitRefVisibility>
    all.value = count(next.hidden) + count(next.solo) ? { ...others, [id]: next } : others
  }

  /**
   * Tells whether a reference is hidden by a pattern hiding its whole group.
   * @param kind The kind of the reference.
   * @param name Its name.
   * @returns Whether it is.
   */
  function isHiddenByGroup (kind: GitRefKind, name: string): boolean {
    return groupPatterns(kind, name).some(pattern => visibility.value.hidden[kind].includes(pattern))
  }

  return {
    visibility,
    hiddenCount: computed(() => count(visibility.value.hidden)),
    soloCount: computed(() => count(visibility.value.solo)),
    isHidden: (kind, name) => visibility.value.hidden[kind].includes(name) || isHiddenByGroup(kind, name),
    isHiddenByGroup,
    isSolo: (kind, name) => visibility.value.solo[kind].includes(name),
    setHidden: (kind, name, hidden) => update(current => ({ ...current, hidden: withName(current.hidden, kind, name, hidden) })),
    setSolo: (kind, name, solo) => update(current => ({ ...current, solo: withName(current.solo, kind, name, solo) })),
    showAll: () => update(current => ({ ...current, hidden: NO_REF_NAMES })),
    leaveSolo: () => update(current => ({ ...current, solo: NO_REF_NAMES })),
    setOwn: own => update(current => ({ ...current, own }))
  }
}

import { DEFAULT_FORGE_FILTERS } from './forge-items.js'
import type { ForgeFilter, ForgeKind } from './types.js'

/** What a block of the home page shows. */
export type HomeBlockType = 'attention' | 'running' | 'links' | ForgeKind

/** A section, or a project, a block of the home page shows or leaves out. */
export interface HomePlace {
  type: 'section' | 'project'
  slug: string
}

/** What a button of a block of links opens or runs: an integration of the configuration, or a command of a project. */
export type HomeLink = { type: 'integration', slug: string } | { type: 'command', projectSlug: string, directorySlug: string, slug: string }

/** A block of the home page. */
export type HomeBlock = {
  slug: string
  /** Its title, null for the one of its type. */
  name: string | null
  /** Whether it takes the width of the page, or half of it beside another such block. */
  size: 'full' | 'half'
  /** How many rows it shows before the others are asked for, null for every row. */
  limit: number | null
  /** The only sections and projects it shows, null for all of them. */
  only: HomePlace[] | null
  /** The sections and projects it leaves out, those of `only` included. */
  ignore: HomePlace[]
} & (
  | { type: 'attention' | 'running' }
  /** The buttons, null for every integration of the configuration. */
  | { type: 'links', links: HomeLink[] | null }
  /** What the items shown match, each one shown once under the first filter keeping it. */
  | { type: ForgeKind, filters: ForgeFilter[] }
)

/** The filters of a block of each kind declaring none, by slug among the default filters of the integrations. */
const DEFAULT_FILTER_SLUGS: Record<ForgeKind, readonly string[]> = {
  pullRequests: ['review-requested', 'mine'],
  issues: ['assigned', 'mine']
}

/**
 * Gives the filters of a block of pull requests or issues declaring none: what waits for the person, and what they wrote.
 * @param kind What the block shows.
 * @returns The filters.
 */
export function defaultHomeFilters (kind: ForgeKind): ForgeFilter[] {
  return DEFAULT_FILTER_SLUGS[kind].flatMap(slug => DEFAULT_FORGE_FILTERS[kind].filter(filter => filter.slug === slug))
}

/**
 * Gives the blocks of the home page of a configuration declaring none.
 * @returns The blocks, in order.
 */
export function defaultHome (): HomeBlock[] {
  const common = { name: null, limit: null, only: null, ignore: [] }
  return [
    { ...common, slug: 'attention', type: 'attention', size: 'half' },
    { ...common, slug: 'running', type: 'running', size: 'half' },
    { ...common, slug: 'links', type: 'links', size: 'full', links: null },
    { ...common, slug: 'pull-requests', type: 'pullRequests', size: 'full', filters: defaultHomeFilters('pullRequests') }
  ]
}

/**
 * Tells whether a block shows what belongs to a place of the configuration.
 * @param block The block.
 * @param section The slug of the section itself, even for a copy of it in a worktree, null outside any section.
 * @param project The slug of the project, null outside any project.
 * @returns Whether it is one of `only`, when given, and none of `ignore`.
 */
export function homeBlockShows (block: Pick<HomeBlock, 'only' | 'ignore'>, section: string | null, project: string | null): boolean {
  const holds = (place: HomePlace): boolean => place.slug === (place.type === 'section' ? section : project)
  return !block.ignore.some(holds) && (block.only === null || block.only.some(holds))
}

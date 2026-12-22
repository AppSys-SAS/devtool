import { computed } from 'vue'
import { shortcutKey, SORT_MODES, sortKeys, type SortMode } from '@appsys-sas/devtool-shared'
import { isStringList, isTextOrNull, useKeptState } from '@/composables/useKeptState'
import { iconFromMeta } from '@/lib/directory-commands'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

/** Something of the sidebar that can be ordered. */
export interface SidebarOrderItem {
  key: string
  name: string
  /** Iconify name of its icon. */
  icon: string
}

/** A list of the sidebar: the sections, or the rows and projects of one section. */
export interface SidebarOrderList {
  /** The section whose content it is, null for the sections themselves. */
  section: string | null
  /** The items in the order of the configuration. */
  items: SidebarOrderItem[]
  sort: SortMode
  /** The keys in the order chosen by hand. */
  order: string[]
}

/** How a list is ordered. */
interface Ordering {
  sort: SortMode
  order: string[]
}

/** The changes waiting to be written, with the file chosen for all of them. */
interface SidebarOrderDraft {
  file: 'local' | 'declared'
  /** How each list changed is ordered, by the section whose content it is, null for the sections themselves. */
  lists: ({ section: string | null } & Ordering)[]
}

/**
 * Tells whether a value read back is the changes waiting to be written.
 * @param value The value.
 * @returns Whether it is them.
 */
function isSidebarOrderDraft (value: unknown): value is SidebarOrderDraft {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { file, lists } = value as Record<string, unknown>
  return (file === 'local' || file === 'declared')
    && Array.isArray(lists)
    && lists.every((list: Record<string, unknown> | null) => list !== null && isTextOrNull(list.section) && SORT_MODES.includes(list.sort as SortMode) && isStringList(list.order))
}

/**
 * Edits how the sidebar is ordered: the changes wait, shown at once and kept through a reload of the page, until they
 * are written to the file chosen once for the whole edit.
 * @returns The lists, their items in the order shown, and the edit.
 */
export function useSidebarOrderEdit () {
  const draft = useKeptState<SidebarOrderDraft>(() => 'sidebar-order', () => ({ file: 'declared', lists: [] }), isSidebarOrderDraft)
  const file = computed({
    get: () => draft.value.file,
    set: value => {
      draft.value = { ...draft.value, file: value }
    }
  })
  /** How many lists have a change waiting. */
  const changed = computed(() => draft.value.lists.length)

  const sections = computed<SidebarOrderList>(() => ({
    section: null,
    items: Object.values(configStore.projects.value ?? {}).map(project => ({ key: project.slug, name: project.name, icon: iconFromMeta(project.meta, 'lucide:folder-tree') })),
    sort: configStore.sidebar.value.sort,
    order: configStore.sidebar.value.order
  }))

  const contents = computed<Record<string, SidebarOrderList>>(() =>
    Object.fromEntries(
      Object.values(configStore.projects.value ?? {}).map(project => [
        project.slug,
        {
          section: project.slug,
          items: [
            ...project.lines.flatMap(line => {
              const integration = project.integrations.find(item => item.slug === line.slug)
              return integration ? [{ key: shortcutKey(line), name: integration.name, icon: integration.icon }] : []
            }),
            ...Object.values(project.directories).map(directory => ({ key: directory.slug, name: directory.name, icon: iconFromMeta(directory.meta, 'lucide:folder-tree') }))
          ],
          sort: project.sort,
          order: project.order
        }
      ])
    )
  )

  /**
   * Gives how a list is ordered, its waiting change first.
   * @param list The list.
   * @returns Its mode and the keys in the order chosen by hand.
   */
  function ordering (list: SidebarOrderList): Ordering {
    return draft.value.lists.find(change => change.section === list.section) ?? list
  }

  /**
   * Gives the items of a list in the order shown.
   * @param list The list.
   * @returns The items, in order.
   */
  function shown (list: SidebarOrderList): SidebarOrderItem[] {
    const { sort, order } = ordering(list)
    return sortKeys(list.items, sort, order).flatMap(key => list.items.find(item => item.key === key) ?? [])
  }

  /**
   * Changes how a list is ordered, a list put in order by hand keeping the order shown.
   * @param list The list.
   * @param sort The new mode.
   */
  function setSort (list: SidebarOrderList, sort: SortMode): void {
    stage(list, { sort, order: sort === 'manual' ? shown(list).map(item => item.key) : [] })
  }

  /**
   * Puts a list in an order chosen by hand.
   * @param list The list.
   * @param keys The keys of its items, in the new order.
   */
  function move (list: SidebarOrderList, keys: string[]): void {
    stage(list, { sort: 'manual', order: keys })
  }

  /**
   * Keeps the change of a list until the edit ends.
   * @param list The list.
   * @param next Its new mode and order.
   */
  function stage (list: SidebarOrderList, next: Ordering): void {
    draft.value = { ...draft.value, lists: [...draft.value.lists.filter(change => change.section !== list.section), { section: list.section, ...next }] }
  }

  /**
   * Starts the edit from what the configuration holds, writing to the personal override when there is one.
   */
  function start (): void {
    draft.value = { file: configStore.mcp.value?.localFile ? 'local' : 'declared', lists: [] }
  }

  /**
   * Writes the changes waiting to the file chosen.
   */
  function save (): void {
    const { file: target, lists } = draft.value
    if (lists.length) {
      wsStore.sidebarSetOrder(lists.map(({ section, sort, order }) => ({ section, sort, order: sort === 'manual' ? order : null, file: target })))
    }
  }

  return { file, changed, sections, contents, ordering, shown, setSort, move, start, save }
}

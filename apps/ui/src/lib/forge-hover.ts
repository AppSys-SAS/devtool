import type { ForgeKind, ForgeUser } from '@appsys-sas/devtool-shared'
import { forgeLink } from '@/lib/forge'
import gitStore from '@/stores/git'

/** What the hover card shows of a place of the page: a person, or a pull request or an issue. */
export type ForgeHover = {
  /** The element the card is placed against. */
  element: HTMLElement | SVGElement
  /** The integration whose forge knows the person or the item. */
  key: string
  /** What the element tells of the person or the item besides who or what it is, null for nothing. */
  note: string | null
} & (
  | { type: 'user', username: string }
  | { type: 'item', kind: ForgeKind, number: number, provider: string | null }
)

/** The address of the page of a robot or of a team on GitHub, which are no persons the forge can tell of. */
const NO_PERSON_PAGE = /\/(?:apps|github-apps|teams)\/[^/]+$/

/**
 * Gives the username an element carries as `data-forge-user` for the hover card to show the person.
 * @param user The person, as the forge gives it.
 * @returns The username, undefined for a robot, a team or an author without an account, whose card would show nobody.
 */
export function hoverUsername (user: ForgeUser | null | undefined): string | undefined {
  return user?.url && !NO_PERSON_PAGE.test(user.url) ? user.username : undefined
}

/**
 * Gives the username a link the forge wrote for a mention leads to.
 * @param link The link.
 * @returns The username, null for a link that mentions no person.
 */
function mentioned (link: HTMLAnchorElement): string | null {
  return link.matches('[data-reference-type="user"], [data-hovercard-type="user"]') && !NO_PERSON_PAGE.test(link.pathname) ? link.pathname.split('/').filter(Boolean).at(-1) ?? null : null
}

/**
 * Tells what the hover card shows for an element: the person it names by `data-forge-user` or mentions, or the item its
 * link or its `data-forge-link` leads to. The integration comes from the closest element carrying `data-forge-key`,
 * whose `data-forge-kind`, `data-forge-provider` and `data-forge-url` tell what it lists, its forge and the address of
 * its repository, without which its links show nothing.
 * @param node The element under the pointer.
 * @returns What the card shows, null for nothing.
 */
export function forgeHover (node: Element): ForgeHover | null {
  const element = node.closest<HTMLElement | SVGElement>('[data-forge-user], [data-forge-link], a')
  const scope = element?.closest<HTMLElement | SVGElement>('[data-forge-key]')?.dataset
  if (!element || !scope?.forgeKey) {
    return null
  }
  const note = element.dataset.forgeNote ?? null
  const link = element instanceof HTMLAnchorElement ? element : null
  const username = element.dataset.forgeUser ?? (link && mentioned(link))
  if (username) {
    return { type: 'user', element, key: scope.forgeKey, note, username }
  }
  const found = scope.forgeUrl ? forgeLink(element.dataset.forgeLink ?? link?.href ?? '', scope.forgeUrl) : null
  const key = found?.type === 'item' ? gitStore.integrationBeside(scope.forgeKey, found.kind, scope.forgeKind as ForgeKind) : null
  return found?.type === 'item' && key ? { type: 'item', element, key, note, kind: found.kind, number: found.number, provider: scope.forgeProvider ?? null } : null
}

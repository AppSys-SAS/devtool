import type { ForgeTarget, ForgeUser } from '@appsys-sas/devtool-shared'
import { forgeTarget, forgeTargetReference } from '@/lib/forge'
import gitStore from '@/stores/git'

/** What the hover card shows of a place of the page: a person, or a pull request, an issue or a commit. */
export type ForgeHover = {
  /** The element the card is placed against. */
  element: HTMLElement | SVGElement
  /** The integration whose forge is asked. */
  key: string
  /** What the element tells besides who or what it is about, null for nothing. */
  note: string | null
} & (
  | { type: 'user', username: string }
  | { type: 'target', target: ForgeTarget, reference: string }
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
 * Tells what the hover card shows for an element: the person it names by `data-forge-user` or mentions, or the pull
 * request, the issue or the commit its link or its `data-forge-link` leads to, in any repository of a forge an
 * integration reads. The closest element carrying `data-forge-key` gives the integration the place belongs to, and its
 * `data-forge-provider` and `data-forge-url` the forge and the address of its repository, without which its links show
 * nothing.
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
  const found = scope.forgeUrl ? forgeTarget(element.dataset.forgeLink ?? link?.href ?? '') : null
  if (!scope.forgeUrl || !found) {
    return null
  }
  const reader = gitStore.integrationReading(found.repositoryUrl, found.target.kind, { key: scope.forgeKey, provider: scope.forgeProvider ?? null, url: scope.forgeUrl })
  if (!reader) {
    return null
  }
  const own = new URL(scope.forgeUrl)
  const from = new URL(found.repositoryUrl).origin === own.origin ? own.pathname.replace(/^\/|\/+$/g, '') : ''
  return { type: 'target', element, key: reader.key, note, target: found.target, reference: forgeTargetReference(reader.provider, found.target, from) }
}

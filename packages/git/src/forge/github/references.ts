import type { ForgeKind, ForgeReference } from '@appsys-sas/devtool-shared'
import { ForgeError, numbersStartingWith, REFERENCE_NUMBERS, REFERENCE_PAGE, referencePage } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGithub } from './api.js'

/** An issue or a pull request of GitHub a text may refer to, as the queries of this file read it. */
interface GithubReferenceNode {
  __typename: string
  number: number
  title: string
  state: string
  merged?: boolean
}

/** What the queries of this file read of an issue or a pull request. */
const REFERENCE_FIELDS = '__typename ... on Issue { number title state } ... on PullRequest { number title state merged }'

/**
 * Reads an issue or a pull request of GitHub as a reference, none for what is neither or of a kind not asked for.
 * @param node The item as GitHub gives it, null when GitHub holds none.
 * @param kinds The kinds of items read.
 * @returns The reference, none when left out.
 */
function referenceOf (node: GithubReferenceNode | null, kinds: ForgeKind[]): ForgeReference[] {
  const kind: ForgeKind | null = node?.__typename === 'PullRequest' ? 'pullRequests' : node?.__typename === 'Issue' ? 'issues' : null
  if (!node || !kind || !kinds.includes(kind)) {
    return []
  }
  return [{ kind, number: node.number, title: node.title, state: node.merged || node.state === 'MERGED' ? 'merged' : node.state === 'CLOSED' ? 'closed' : 'open' }]
}

/**
 * Reads the issues and pull requests of a repository of GitHub whose number starts with some digits, the last first, a
 * run of numbers at a time, the issues and pull requests sharing their numbers.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param digits The digits the numbers start with.
 * @param start Where the run of numbers stands, null for the first page.
 * @returns The items of the page and where the next page starts.
 */
async function byNumber (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], digits: string, start: Record<string, unknown> | null): Promise<{ options: ForgeReference[], next: string | null }> {
  let last = start?.last
  const offset = start === null ? 0 : start.offset
  if (start === null) {
    const lasts = await queryGithub<{ repository: { issues: { nodes: { number: number }[] }, pullRequests: { nodes: { number: number }[] } } | null }>(
      repository,
      token,
      'query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { issues(last: 1) { nodes { number } } pullRequests(last: 1) { nodes { number } } } }'
    )
    last = Math.max(0, lasts.repository?.issues.nodes[0]?.number ?? 0, lasts.repository?.pullRequests.nodes[0]?.number ?? 0)
  }
  if (typeof last !== 'number' || typeof offset !== 'number') {
    throw new ForgeError(400, 'Not the start of a page of references')
  }
  const numbers = numbersStartingWith(digits, last, offset, REFERENCE_NUMBERS)
  if (!numbers.length) {
    return { options: [], next: null }
  }
  const found = await queryGithub<{ repository: Record<string, GithubReferenceNode | null> | null }>(
    repository,
    token,
    `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map(number => `n${number}: issueOrPullRequest(number: ${number}) { ${REFERENCE_FIELDS} }`).join(' ')} } }`,
    {},
    true
  )
  const options = numbers.flatMap(number => referenceOf(found.repository?.[`n${number}`] ?? null, kinds))
  const following = offset + numbers.length
  return { options, next: numbersStartingWith(digits, last, following, 1).length ? JSON.stringify({ last, offset: following }) : null }
}

/**
 * Reads the issues and pull requests of a repository of GitHub whose title holds some words, or the last updated ones,
 * a page at a time.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param words The words, empty for any.
 * @param start Where the search stands, null for the first page.
 * @returns The items of the page and where the next page starts.
 */
async function byTitle (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], words: string, start: Record<string, unknown> | null): Promise<{ options: ForgeReference[], next: string | null }> {
  const after = start === null ? null : start.after
  if (after !== null && typeof after !== 'string') {
    throw new ForgeError(400, 'Not the start of a page of references')
  }
  const kind = kinds.length === 1 ? (kinds[0] === 'pullRequests' ? 'is:pr' : 'is:issue') : ''
  const search = [`repo:${repository.path}`, kind, words ? `in:title ${words}` : '', 'sort:updated-desc'].filter(Boolean).join(' ')
  const found = await queryGithub<{ search: { nodes: GithubReferenceNode[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } }>(
    repository,
    token,
    `query ($search: String!, $after: String) { search(type: ISSUE, query: $search, first: ${REFERENCE_PAGE}, after: $after) { nodes { ${REFERENCE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
    { search, after }
  )
  return {
    options: found.search.nodes.flatMap(node => referenceOf(node, kinds)),
    next: found.search.pageInfo.hasNextPage ? JSON.stringify({ after: found.search.pageInfo.endCursor }) : null
  }
}

/**
 * Reads a page of the issues and pull requests of a repository of GitHub a text may refer to: those whose number starts
 * with the digits searched, the last first, or those whose title holds the words searched.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param search The digits or the words searched, empty for the last items.
 * @param after Where the page starts, as the page before it gave it, null for the first page.
 * @returns The items of the page, and where the next page starts, null after the last.
 * @throws {ForgeError} When the start of the page is not one a page gave, or when GitHub refuses or fails.
 */
export async function readGithubReferences (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], search: string, after: string | null): Promise<{ options: ForgeReference[], next: string | null }> {
  const start = referencePage(after)
  const words = search.trim()
  return /^\d+$/.test(words) ? byNumber(repository, token, kinds, words, start) : byTitle(repository, token, kinds, words, start)
}

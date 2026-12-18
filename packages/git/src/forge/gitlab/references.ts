import type { ForgeItemState, ForgeKind, ForgeReference } from '@appsys-sas/devtool-shared'
import { ForgeError, numbersStartingWith, REFERENCE_NUMBERS, REFERENCE_PAGE, referencePage } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { queryGitlab } from './items.js'

/** The list of GitLab holding each kind of item. */
const LISTS: Record<ForgeKind, string> = { pullRequests: 'mergeRequests', issues: 'issues' }

/** An item of GitLab a text may refer to, as the queries of this file read it. */
interface GitlabReferenceNode {
  iid: string
  title: string
  state: string
}

/** A page of items of GitLab a text may refer to, by kind of item. */
type GitlabReferencePages = Partial<Record<ForgeKind, { nodes: GitlabReferenceNode[], pageInfo?: { hasNextPage: boolean, endCursor: string | null } } | null>>

/**
 * Reads an item of GitLab as a reference.
 * @param kind What it is.
 * @param node The item as GitLab gives it.
 * @returns The reference.
 */
function referenceOf (kind: ForgeKind, node: GitlabReferenceNode): ForgeReference {
  const state: ForgeItemState = node.state === 'merged' ? 'merged' : node.state === 'closed' ? 'closed' : 'open'
  return { kind, number: Number(node.iid), title: node.title, state }
}

/**
 * Reads the items of a project of GitLab whose number starts with some digits, the last first, a run of numbers at a
 * time for each kind of item.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param digits The digits the numbers start with.
 * @param start Where each kind of item stands in its run of numbers, null for the first page.
 * @returns The items of the page and where the next page starts.
 */
async function byNumber (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], digits: string, start: Record<string, unknown> | null): Promise<{ options: ForgeReference[], next: string | null }> {
  let runs: Partial<Record<ForgeKind, { last: number, offset: number }>>
  if (start === null) {
    const lasts = await queryGitlab<{ project: GitlabReferencePages | null }>(repository, token, () => `query ($path: ID!) { project(fullPath: $path) {
      ${kinds.map(kind => `${kind}: ${LISTS[kind]}(sort: CREATED_DESC, first: 1) { nodes { iid title state } }`).join(' ')}
    } }`, { path: repository.path })
    runs = Object.fromEntries(kinds.map(kind => [kind, { last: Number(lasts.project?.[kind]?.nodes[0]?.iid ?? 0), offset: 0 }]))
  } else {
    runs = Object.fromEntries(kinds.flatMap(kind => {
      const run = start[kind] as { last?: unknown, offset?: unknown } | undefined
      if (run === undefined) {
        return []
      }
      if (typeof run.last !== 'number' || typeof run.offset !== 'number') {
        throw new ForgeError(400, 'Not the start of a page of references')
      }
      return [[kind, { last: run.last, offset: run.offset }]]
    }))
  }
  const numbers = Object.fromEntries((Object.entries(runs) as [ForgeKind, { last: number, offset: number }][])
    .map(([kind, run]) => [kind, numbersStartingWith(digits, run.last, run.offset, REFERENCE_NUMBERS)]))
  const asked = (Object.keys(numbers) as ForgeKind[]).filter(kind => numbers[kind].length)
  if (!asked.length) {
    return { options: [], next: null }
  }
  const found = await queryGitlab<{ project: GitlabReferencePages | null }>(repository, token, () => `query ($path: ID!, ${asked.map(kind => `$${kind}: [String!]`).join(', ')}) { project(fullPath: $path) {
    ${asked.map(kind => `${kind}: ${LISTS[kind]}(iids: $${kind}, first: ${REFERENCE_NUMBERS}) { nodes { iid title state } }`).join(' ')}
  } }`, { path: repository.path, ...Object.fromEntries(asked.map(kind => [kind, numbers[kind].map(String)])) })
  const options = asked.flatMap(kind => (found.project?.[kind]?.nodes ?? []).map(node => referenceOf(kind, node)).sort((first, second) => second.number - first.number))
  const next = Object.fromEntries(asked.flatMap(kind => {
    const run = runs[kind]
    const offset = (run?.offset ?? 0) + numbers[kind].length
    return run && numbersStartingWith(digits, run.last, offset, 1).length ? [[kind, { last: run.last, offset }]] : []
  }))
  return { options, next: Object.keys(next).length ? JSON.stringify(next) : null }
}

/**
 * Reads the items of a project of GitLab whose title holds some words, or the last updated items, a page at a time for
 * each kind of item.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param words The words, empty for any.
 * @param start Where the list of each kind of item stands, null for the first page.
 * @returns The items of the page and where the next page starts.
 */
async function byTitle (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], words: string, start: Record<string, unknown> | null): Promise<{ options: ForgeReference[], next: string | null }> {
  const asked = start === null ? kinds : kinds.filter(kind => kind in start)
  const after = Object.fromEntries(asked.map(kind => {
    const cursor = start?.[kind] ?? null
    if (cursor !== null && typeof cursor !== 'string') {
      throw new ForgeError(400, 'Not the start of a page of references')
    }
    return [kind, cursor]
  }))
  if (!asked.length) {
    return { options: [], next: null }
  }
  const found = await queryGitlab<{ project: GitlabReferencePages | null }>(repository, token, () => `query ($path: ID!, $search: String, $in: [IssuableSearchableField!], ${asked.map(kind => `$${kind}: String`).join(', ')}) { project(fullPath: $path) {
    ${asked.map(kind => `${kind}: ${LISTS[kind]}(search: $search, in: $in, sort: UPDATED_DESC, first: ${REFERENCE_PAGE}, after: $${kind}) { nodes { iid title state } pageInfo { hasNextPage endCursor } }`).join(' ')}
  } }`, { path: repository.path, search: words || null, in: words ? ['TITLE'] : null, ...after })
  const options = asked.flatMap(kind => (found.project?.[kind]?.nodes ?? []).map(node => referenceOf(kind, node)))
  const next = Object.fromEntries(asked.flatMap(kind => {
    const page = found.project?.[kind]?.pageInfo
    return page?.hasNextPage ? [[kind, page.endCursor]] : []
  }))
  return { options, next: Object.keys(next).length ? JSON.stringify(next) : null }
}

/**
 * Reads a page of the merge requests and issues of a project of GitLab a text may refer to: those whose number starts
 * with the digits searched, the last first, or those whose title holds the words searched.
 * @param repository The repository.
 * @param token The access token.
 * @param kinds The kinds of items read.
 * @param search The digits or the words searched, empty for the last items.
 * @param after Where the page starts, as the page before it gave it, null for the first page.
 * @returns The items of the page, and where the next page starts, null after the last.
 * @throws {ForgeError} When the start of the page is not one a page gave, or when GitLab refuses or fails.
 */
export async function readGitlabReferences (repository: ForgeRepository, token: string | null, kinds: ForgeKind[], search: string, after: string | null): Promise<{ options: ForgeReference[], next: string | null }> {
  const start = referencePage(after)
  const words = search.trim()
  return /^\d+$/.test(words) ? byNumber(repository, token, kinds, words, start) : byTitle(repository, token, kinds, words, start)
}

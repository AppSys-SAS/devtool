import { afterEach, describe, expect, it, vi } from 'vitest'
import { numbersStartingWith } from '../../src/forge/forge.js'
import { readGitlabReferences } from '../../src/forge/gitlab/references.js'
import { readGithubReferences } from '../../src/forge/github/references.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/api', webUrl: 'https://github.com/acme/api' }

/** A GraphQL call made to a forge: its query and its variables. */
interface GraphqlCall {
  query: string
  variables: Record<string, unknown>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Answers each GraphQL call with the data given for it, and keeps the calls made.
 * @param answer Gives the data of the answer to a call.
 * @returns The calls made, in order.
 */
function answerGraphql (answer: (call: GraphqlCall) => unknown): GraphqlCall[] {
  const calls: GraphqlCall[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const call = JSON.parse(init.body as string) as GraphqlCall
    calls.push(call)
    return Response.json({ data: answer(call) })
  }))
  return calls
}

describe('numbersStartingWith', () => {
  it('gives the numbers starting with the digits, the biggest first, from the longest down to the digits alone', () => {
    expect(numbersStartingWith('34', 3460, 0, 100)).toEqual([...Array.from({ length: 61 }, (_, index) => 3460 - index), ...Array.from({ length: 10 }, (_, index) => 349 - index), 34])
    expect(numbersStartingWith('4', 61, 0, 100)).toEqual([49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 4])
  })

  it('skips the numbers already given and gives no more than asked', () => {
    expect(numbersStartingWith('4', 61, 8, 2)).toEqual([41, 40])
    expect(numbersStartingWith('4', 61, 10, 5)).toEqual([4])
    expect(numbersStartingWith('4', 61, 11, 5)).toEqual([])
  })

  it('gives nothing for digits no number starts with', () => {
    expect(numbersStartingWith('07', 900, 0, 10)).toEqual([])
    expect(numbersStartingWith('9', 0, 0, 10)).toEqual([])
    expect(numbersStartingWith('70', 61, 0, 10)).toEqual([])
  })
})

describe('readGitlabReferences', () => {
  it('reads the merge requests whose number starts with the digits, the last first, then the next run of numbers', async () => {
    const calls = answerGraphql(({ query, variables }) => (query.includes('CREATED_DESC')
      ? { project: { pullRequests: { nodes: [{ iid: '52', title: 'Last', state: 'opened' }] } } }
      : { project: { pullRequests: { nodes: (variables.pullRequests as string[]).filter(iid => Number(iid) % 2 === 0).map(iid => ({ iid, title: `MR ${iid}`, state: iid === '50' ? 'merged' : 'opened' })) } } }))

    const page = await readGitlabReferences(GITLAB, 'token', ['pullRequests'], '5', null)

    expect(calls[1].variables.pullRequests).toEqual(['52', '51', '50', '5'])
    expect(page.options).toEqual([
      { kind: 'pullRequests', number: 52, title: 'MR 52', state: 'open' },
      { kind: 'pullRequests', number: 50, title: 'MR 50', state: 'merged' }
    ])
    expect(page.next).toBeNull()
  })

  it('reads the items whose title holds the words, a page of each kind asked at a time', async () => {
    const calls = answerGraphql(({ variables }) => ({
      project: {
        issues: { nodes: [{ iid: '7', title: 'Login fails', state: 'closed' }], pageInfo: { hasNextPage: variables.issues === null, endCursor: 'cursor-2' } }
      }
    }))

    const first = await readGitlabReferences(GITLAB, 'token', ['issues'], 'login', null)
    const second = await readGitlabReferences(GITLAB, 'token', ['issues'], 'login', first.next)
    await readGitlabReferences(GITLAB, 'token', ['issues'], ' ', null)

    expect(calls.map(call => [call.variables.search, call.variables.in, call.variables.issues])).toEqual([['login', ['TITLE'], null], ['login', ['TITLE'], 'cursor-2'], [null, null, null]])
    expect(first).toEqual({ options: [{ kind: 'issues', number: 7, title: 'Login fails', state: 'closed' }], next: JSON.stringify({ issues: 'cursor-2' }) })
    expect(second.next).toBeNull()
  })

  it('refuses a start no page gave', async () => {
    answerGraphql(() => ({}))

    await expect(readGitlabReferences(GITLAB, 'token', ['issues'], '5', '{"issues":{"last":"x"}}')).rejects.toThrow('Not the start of a page of references')
    await expect(readGitlabReferences(GITLAB, 'token', ['issues'], 'login', 'not json')).rejects.toThrow('Not the start of a page of references')
  })
})

describe('readGithubReferences', () => {
  it('reads the issues and pull requests whose number starts with the digits, those of the kinds asked only', async () => {
    const calls = answerGraphql(({ query }) => (query.includes('last: 1')
      ? { repository: { issues: { nodes: [{ number: 12 }] }, pullRequests: { nodes: [{ number: 21 }] } } }
      : { repository: { n21: { __typename: 'PullRequest', number: 21, title: 'Add login', state: 'MERGED', merged: true }, n20: { __typename: 'Issue', number: 20, title: 'Bug', state: 'OPEN' }, n2: null } }))

    const page = await readGithubReferences(GITHUB, 'token', ['pullRequests'], '2', null)

    expect(calls[1].query).toContain('n21: issueOrPullRequest(number: 21)')
    expect(calls[1].query).toContain('n2: issueOrPullRequest(number: 2)')
    expect(page).toEqual({ options: [{ kind: 'pullRequests', number: 21, title: 'Add login', state: 'merged' }], next: null })
  })

  it('searches the titles of the kind asked, a page at a time', async () => {
    const calls = answerGraphql(({ variables }) => ({
      search: { nodes: [{ __typename: 'Issue', number: 3, title: 'Login', state: 'CLOSED' }], pageInfo: { hasNextPage: variables.after === null, endCursor: 'c2' } }
    }))

    const first = await readGithubReferences(GITHUB, 'token', ['issues'], 'log in', null)
    await readGithubReferences(GITHUB, 'token', ['issues'], 'log in', first.next)

    expect(calls.map(call => [call.variables.search, call.variables.after])).toEqual([
      ['repo:acme/api is:issue in:title log in sort:updated-desc', null],
      ['repo:acme/api is:issue in:title log in sort:updated-desc', 'c2']
    ])
    expect(first.options).toEqual([{ kind: 'issues', number: 3, title: 'Login', state: 'closed' }])
  })
})

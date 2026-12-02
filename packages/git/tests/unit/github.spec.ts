import { afterEach, describe, expect, it, vi } from 'vitest'
import { github } from '../../src/github.js'
import type { ForgeRepository } from '../../src/repository.js'

const REPOSITORY: ForgeRepository = { host: 'github.com', path: 'example/api', webUrl: 'https://github.com/example/api' }

/**
 * Builds a pull request as GitHub gives it.
 * @param number Its number.
 * @param updatedAt Its last change.
 * @param assignees The logins of the people it is assigned to.
 * @returns The pull request.
 */
function pullRequest (number: number, updatedAt: string, assignees: string[] = []): Record<string, unknown> {
  return {
    number,
    title: `#${number}`,
    url: `https://github.com/example/api/pull/${number}`,
    body: '',
    updatedAt,
    author: { login: 'ada' },
    labels: { nodes: [] },
    assignees: { nodes: assignees.map(login => ({ login })) },
    isDraft: false,
    headRefName: 'feature',
    baseRefName: 'main',
    reviewDecision: null,
    reviewRequests: { nodes: [] },
    commits: { nodes: [] }
  }
}

/**
 * Answers every query with one answer and keeps the queries sent.
 * @param repository The repository the answer holds.
 * @returns The queries sent, in order.
 */
function answerQueries (repository: Record<string, unknown>): string[] {
  const queries: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    queries.push((JSON.parse(init.body as string) as { query: string }).query)
    return new Response(JSON.stringify({ data: { viewer: { login: 'grace' }, repository } }), { status: 200 })
  }))
  return queries
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the pull requests and issues of a GitHub repository', () => {
  it('reads the open pull requests alone in one query', async () => {
    const queries = answerQueries({ open: { nodes: [pullRequest(1, '2026-12-01T10:00:00Z', ['grace'])] } })

    const { items } = await github.pullRequests(REPOSITORY, 'token', ['open'])

    expect(items).toMatchObject([{ number: 1, state: 'open', assignees: ['grace'], assigned: true }])
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain('open: pullRequests(states: OPEN, first: 50')
    expect(queries[0]).not.toMatch(/MERGED|CLOSED/)
  })

  it('reads each state asked for in the same query, the last changed first, each pull request once', async () => {
    const queries = answerQueries({
      open: { nodes: [pullRequest(3, '2026-12-01T12:00:00Z'), pullRequest(1, '2026-12-01T09:00:00Z')] },
      merged: { nodes: [pullRequest(2, '2026-12-01T10:00:00Z'), pullRequest(1, '2026-12-01T09:30:00Z')] },
      closed: { nodes: [] }
    })

    const { items } = await github.pullRequests(REPOSITORY, 'token', ['open', 'merged', 'closed'])

    expect(items.map(item => [item.number, item.state])).toEqual([[3, 'open'], [2, 'merged'], [1, 'merged']])
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain('merged: pullRequests(states: MERGED, first: 50')
    expect(queries[0]).toContain('closed: pullRequests(states: CLOSED, first: 50')
  })

  it('reads the closed issues under their own name', async () => {
    const issue = { ...pullRequest(4, '2026-12-01T12:00:00Z'), comments: { totalCount: 3 } }
    const queries = answerQueries({ open: { nodes: [] }, closed: { nodes: [issue] } })

    const { items } = await github.issues(REPOSITORY, 'token', ['open', 'closed'])

    expect(items).toMatchObject([{ number: 4, state: 'closed', comments: 3, assigned: false }])
    expect(queries[0]).toContain('closed: issues(states: CLOSED, first: 50')
  })
})

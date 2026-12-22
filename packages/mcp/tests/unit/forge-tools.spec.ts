import type { ForgeItemsPayload, ForgeItemState, IntegrationDefinition, McpLevel, McpRules, PullRequestPayload } from '@appsys-sas/devtool-shared'
import { describe, expect, it, vi } from 'vitest'
import type { McpPermission } from '../../src/approvals.js'
import { environmentTools } from '../../src/environment.js'
import type { McpHost } from '../../src/host.js'
import type { McpCall } from '../../src/tool.js'

/**
 * Builds the rules of an integration reading at one level.
 * @param level The level of reading its items.
 * @returns The rules.
 */
function rulesAt (level: McpLevel): McpRules {
  return { read: { level, from: 'test' } } as McpRules
}

/**
 * Builds an integration listing pull requests.
 * @param slug Its slug.
 * @param level The level of reading its items.
 * @returns The integration.
 */
function pulls (slug: string, level: McpLevel): IntegrationDefinition {
  return {
    slug,
    name: `Pulls ${slug}`,
    type: 'pullRequests',
    icon: 'lucide:git-pull-request',
    url: `https://github.com/example/${slug}`,
    embed: false,
    rightSidebar: true,
    provider: { name: 'github', label: 'GitHub' },
    filters: [],
    agentActions: [],
    badge: true,
    refresh: 5,
    mcp: rulesAt(level),
    mcpTarget: { path: ['sections', 'main', 'integrations', slug, 'mcp'], declaredIn: null }
  }
}

/**
 * Lists the pull requests of a section holding integrations.
 * @param integrations The integrations of the section.
 * @param states The items of the integrations, as last read.
 * @returns The integrations listed, the numbers of their pull requests and the permissions asked.
 */
async function listPullRequests (integrations: IntegrationDefinition[], states: ForgeItemsPayload[] = []): Promise<{ listed: string[], numbers: number[][], asked: McpPermission[] }> {
  const host = {
    config: { projects: { main: { slug: 'main', integrations, directories: {} } } },
    forgeItems: { state: () => states }
  } as unknown as McpHost
  const asked: McpPermission[] = []
  const call: McpCall = {
    session: 'session',
    client: 'test',
    authorize: vi.fn(async (permission: McpPermission) => {
      asked.push(permission)
      return { decision: 'allow' as const, inputs: null }
    }),
    describe: () => undefined
  } as unknown as McpCall
  const tool = environmentTools(host).find(candidate => candidate.name === 'list_pull_requests')
  const result = (await tool?.run({}, call)) as { integration: string, pullRequests: PullRequestPayload[] }[]
  return { listed: result.map(item => item.integration), numbers: result.map(item => item.pullRequests.map(pullRequest => pullRequest.number)), asked }
}

describe('list_pull_requests', () => {
  it('lists the integrations agents may read, without asking', async () => {
    expect(await listPullRequests([pulls('api', 'allow'), pulls('web', 'allow')])).toEqual({ listed: ['api', 'web'], numbers: [[], []], asked: [] })
  })

  it('leaves out the integrations kept from agents', async () => {
    expect((await listPullRequests([pulls('api', 'allow'), pulls('web', 'deny')])).listed).toEqual(['api'])
  })

  it('asks once for all the integrations whose rule asks', async () => {
    const { listed, asked } = await listPullRequests([pulls('api', 'ask'), pulls('web', 'ask'), pulls('ops', 'allow')])

    expect(listed).toEqual(['api', 'web', 'ops'])
    expect(asked).toEqual([expect.objectContaining({ action: 'read', title: 'See the pull requests of Pulls api, Pulls web', grantKey: 'read:pullRequests' })])
  })

  it('lists the open pull requests only, those of other states read for the filters left out', async () => {
    const read = (number: number, state: ForgeItemState): PullRequestPayload => ({
      number,
      title: `#${number}`,
      url: `https://github.com/example/api/pull/${number}`,
      author: { username: 'ada', name: 'Ada', avatarUrl: null, url: null },
      body: '',
      labels: [],
      createdAt: '2026-11-30T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
      state,
      milestone: null,
      comments: 0,
      mine: false,
      assignees: [],
      assigned: false,
      branch: 'feature',
      base: 'main',
      draft: false,
      checks: null,
      review: null,
      reviewRequested: false,
      reviewers: [],
      approvals: { given: 0, required: null }
    })
    const states: ForgeItemsPayload[] = [{ key: 'main/api', kind: 'pullRequests', counts: {}, home: {}, homeError: null, viewer: 'ada', updatedAt: null, loading: false, error: null, items: [read(1, 'open'), read(2, 'merged'), read(3, 'closed'), read(4, 'open')] }]

    expect((await listPullRequests([pulls('api', 'allow')], states)).numbers).toEqual([[1, 4]])
  })
})

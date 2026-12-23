import type { GitRepositoryPayload, IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { branchPipelinesRoute, integrationTabRoute, repositoryTabs } from '@/lib/git-page'
import { integrationRoute } from '@/lib/shortcuts'
import gitStore from '@/stores/git'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

const pulls = { slug: 'pulls', type: 'pullRequests' } as IntegrationDefinition
const issues = { slug: 'issues', type: 'issues' } as IntegrationDefinition

/**
 * Builds the repository `shop`, whose project `web` lists its pull requests and issues.
 * @param fields What differs.
 * @returns The repository.
 */
function shop (fields: Partial<GitRepositoryPayload> = {}): GitRepositoryPayload {
  const place = { projectSlug: 'acme', directorySlug: 'web', path: '/shop' }
  return {
    id: 'shop',
    limited: false,
    listed: true,
    missing: false,
    error: null,
    integrations: [{ key: 'acme/web/pulls', integration: pulls, place }, { key: 'acme/web/issues', integration: issues, place }],
    ...fields
  } as GitRepositoryPayload
}

afterEach(() => {
  gitStore.repositories.value = null
})

describe('the integration reading what a link leads to', () => {
  it('is one of its repository and of its kind, else the one of the page on the same forge, else any on that forge', () => {
    const place = { projectSlug: 'acme', directorySlug: null, path: '/' }
    const listed = (repository: string, forge = 'https://gitlab.example.dev'): GitRepositoryPayload['integrations'] => (['pullRequests', 'issues'] as const)
      .map(type => ({ key: `${repository}/${type}`, integration: { type, url: `${forge}/acme/${repository}`, provider: { name: 'gitlab', label: 'GitLab' } } as IntegrationDefinition, place }))
    gitStore.repositories.value = [shop({ integrations: listed('first') }), shop({ integrations: listed('blog') }), shop({ integrations: listed('tools', 'https://forge.example.dev') })]
    const asking = { key: 'blog/pullRequests', provider: 'gitlab', url: 'https://gitlab.example.dev/acme/blog' }
    const reading = (url: string, kind: 'pullRequests' | 'issues' | 'commits'): string | undefined => gitStore.integrationReading(url, kind, asking)?.key

    expect(reading('https://gitlab.example.dev/acme/blog', 'issues')).toBe('blog/issues')
    expect(reading('https://gitlab.example.dev/acme/blog', 'commits')).toBe('blog/pullRequests')
    expect(reading('https://gitlab.example.dev/acme/first', 'issues')).toBe('first/issues')
    expect(reading('https://gitlab.example.dev/other/unknown', 'issues')).toBe('blog/pullRequests')
    expect(reading('https://forge.example.dev/acme/unknown', 'issues')).toBe('tools/pullRequests')
    expect(reading('https://elsewhere.example.dev/acme/blog', 'issues')).toBeUndefined()
  })
})

describe('the tabs of a repository', () => {
  it('are those of git and of its integrations, those of git left out once it is limited', () => {
    expect(repositoryTabs(shop()).map(tab => tab.name)).toEqual(['checkouts', 'stash', 'tree', 'branches', 'pulls', 'issues', 'pipelines'])
    expect(repositoryTabs(shop({ integrations: [] })).map(tab => tab.name)).toEqual(['checkouts', 'stash', 'tree', 'branches'])
    expect(repositoryTabs(shop({ limited: true })).map(tab => tab.name)).toEqual(['pulls', 'issues', 'pipelines'])
  })

  it('lead from a branch to its pipelines', () => {
    expect(branchPipelinesRoute('shop', 'feat/cart')).toEqual({ name: 'git', params: { repository: 'shop', tab: 'pipelines' }, query: { branch: 'feat/cart' } })
  })
})

describe('the page of an integration', () => {
  it('is the tab of its repository, limited or not, on the item asked for', () => {
    gitStore.repositories.value = [shop({ limited: true, listed: false })]
    expect(integrationTabRoute('acme/web/issues', 4)).toEqual({ name: 'git', params: { repository: 'shop', tab: 'issues', number: '4' } })
    expect(integrationRoute(pulls, 'acme', 'web')).toEqual({ name: 'git', params: { repository: 'shop', tab: 'pulls' } })
  })

  it('is its own while no repository shows it: not read yet, another integration, missing or in error', () => {
    const own = { name: 'directory-integration', params: { projectSlug: 'acme', directorySlug: 'web', integration: 'pulls' } }
    for (const repositories of [null, [shop({ integrations: [] })], [shop({ missing: true })], [shop({ error: 'not a repository' })]]) {
      gitStore.repositories.value = repositories
      expect(integrationRoute(pulls, 'acme', 'web')).toEqual(own)
    }
  })
})

describe('the repository git may read for an integration', () => {
  it('is the one showing it, none when git is off for it', () => {
    gitStore.repositories.value = [shop()]
    expect(gitStore.repositoryWithGit('acme/web/pulls')?.id).toBe('shop')
    gitStore.repositories.value = [shop({ limited: true })]
    expect(gitStore.repositoryWithGit('acme/web/pulls')).toBeNull()
    expect(gitStore.repositoryShowing('acme/web/pulls')?.id).toBe('shop')
  })
})

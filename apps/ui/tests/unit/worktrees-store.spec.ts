import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectDefinition, WorktreeRemovalPayload } from '@appsys-sas/devtool-shared'
import router from '@/router'
import configStore from '@/stores/config'
import worktreesStore from '@/stores/worktrees'

vi.mock('@/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router')
  const page = { render: () => null }
  return {
    default: createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'dashboard', component: page },
        { path: '/p/:projectSlug', name: 'project', component: page },
        { path: '/p/:projectSlug/d/:directorySlug', name: 'directory', component: page },
        { path: '/p/:projectSlug/d/:directorySlug/c/:commandSlug', name: 'directory-command', component: page }
      ]
    })
  }
})

const REPOSITORY = '/work/shop/.git'

/**
 * Builds a section holding the project `storefront` of the repository.
 * @param slug - The slug of the section.
 * @param worktree - The worktree it is the copy of the section in, null for the section itself.
 * @returns The section.
 */
function section (slug: string, worktree: string | null): ProjectDefinition {
  return {
    slug,
    worktree: worktree ? { name: worktree, branch: worktree, path: `/work/shop/.worktrees/${worktree}`, repository: REPOSITORY, base: 'shop', source: '/work/shop', copy: [] } : null,
    directories: { storefront: { slug: 'storefront', repository: REPOSITORY, files: {}, extras: { serve: {} } } }
  } as unknown as ProjectDefinition
}

beforeEach(async () => {
  configStore.projects.value = { 'shop': section('shop', null), 'shop@old': section('shop@old', 'old') }
  await router.push('/')
})

describe('choosing a worktree', () => {
  it('opens the section itself when the worktree chosen holds no copy of it, from its own page or from another copy', async () => {
    await router.push('/p/shop/d/storefront')
    worktreesStore.choose(REPOSITORY, 'feature')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/p/shop'))

    await router.push('/p/shop@old/d/storefront/c/serve')
    worktreesStore.choose(REPOSITORY, 'feature')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/p/shop'))
  })

  it('keeps what the server tells about each worktree apart, a late answer for one never replacing another', () => {
    const removal = (section: string): WorktreeRemovalPayload => ({ section, path: `/work/${section}`, branch: '', changes: [], ignored: 0, fingerprint: section, running: [], removable: true, removed: false, error: null })
    worktreesStore.loadRemoval(removal('shop@b'))
    worktreesStore.loadRemoval(removal('shop@a'))
    expect(worktreesStore.removals.value['shop@b'].fingerprint).toBe('shop@b')
    worktreesStore.forget('shop@a')
    expect(Object.keys(worktreesStore.removals.value)).toEqual(['shop@b'])
  })

  it('keeps the page of the project in the worktree holding a copy of the section', async () => {
    await router.push('/p/shop/d/storefront/c/serve')
    worktreesStore.choose(REPOSITORY, 'old')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/p/shop@old/d/storefront/c/serve'))
  })
})

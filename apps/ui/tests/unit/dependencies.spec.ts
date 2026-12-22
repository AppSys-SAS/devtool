import { describe, expect, it } from 'vitest'
import type { DirectoryDependency } from '@appsys-sas/devtool-shared'
import { defaultSources, sourcesFrom } from '@/lib/dependencies'

/**
 * Builds a dependency on the folder of a project.
 * @param project The project.
 * @param settings What differs from a dependency given by the section itself, in no worktree.
 * @returns The dependency.
 */
function dependencyOn (project: string, settings: Partial<DirectoryDependency> = {}): DirectoryDependency {
  return { key: `${project}:dir`, project, kind: 'dir', name: null, value: `/work/${project}`, from: null, chosen: false, worktrees: [], unavailable: null, ...settings }
}

describe('dependencies changed at once', () => {
  it('asks for those a worktree can give, given by it already or not, as an earlier change may still be applied', () => {
    const dependencies = [
      dependencyOn('api', { worktrees: ['feature'] }),
      dependencyOn('docs', { worktrees: ['other'] }),
      dependencyOn('cart', { worktrees: ['feature'], from: 'feature', chosen: true })
    ]
    expect(sourcesFrom(dependencies, 'feature')).toEqual([{ dependency: 'api:dir', worktree: 'feature' }, { dependency: 'cart:dir', worktree: 'feature' }])
    expect(sourcesFrom(dependencies, null).map(({ dependency }) => dependency)).toEqual(['api:dir', 'docs:dir', 'cart:dir'])
  })

  it('brings back those a choice was made for, each to its own default', () => {
    const dependencies = [
      dependencyOn('api', { worktrees: ['feature'], from: 'feature' }),
      dependencyOn('docs', { worktrees: ['feature', 'other'], from: 'other', chosen: true }),
      dependencyOn('cart', { worktrees: ['other'], from: 'other', chosen: true }),
      dependencyOn('mail', { chosen: true }),
      dependencyOn('shop', { unavailable: 'gone' })
    ]
    expect(defaultSources(dependencies, 'feature')).toEqual([
      { dependency: 'docs:dir', worktree: 'feature' },
      { dependency: 'cart:dir', worktree: null },
      { dependency: 'mail:dir', worktree: null },
      { dependency: 'shop:dir', worktree: null }
    ])
  })
})

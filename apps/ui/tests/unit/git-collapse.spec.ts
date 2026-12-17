import { describe, expect, it } from 'vitest'
import { collapseLinearBranches, foldCommits } from '@/lib/git-collapse'
import { type LaneCommit, layoutLanes } from '@/lib/git-lanes'

/**
 * Builds a commit of the graph.
 * @param hash Its hash.
 * @param parents Its parents, the first one first.
 * @returns The commit.
 */
function commit (hash: string, ...parents: string[]): LaneCommit {
  return { hash, parents }
}

/**
 * Builds a linear history, the newest first.
 * @param hashes The commits, the newest first, the last one a root.
 * @returns The commits.
 */
function line (...hashes: string[]): LaneCommit[] {
  return hashes.map((hash, index) => commit(hash, ...(index < hashes.length - 1 ? [hashes[index + 1]] : [])))
}

describe('collapseLinearBranches', () => {
  it('folds a linear history between a branch tip and the root, keeping both', () => {
    const commits = line('tip', 'a', 'b', 'c', 'root')
    expect(collapseLinearBranches(commits, new Set(['tip']))).toEqual([{ up: 'tip', down: 'root', middle: ['a', 'b', 'c'] }])
  })

  it('never hides a branch tip, nor a fork point a branch outside the part starts from, which bound the parts folded', () => {
    const commits = [
      commit('other', 'fork'),
      commit('merge', 'm1', 's1'),
      commit('s1', 's2'),
      commit('s2', 'fork'),
      commit('m1', 'm2'),
      commit('m2', 'fork'),
      commit('fork', 'f1'),
      commit('f1', 'f2'),
      commit('f2', 'pinned'),
      commit('pinned', 'p1'),
      commit('p1', 'root'),
      commit('root')
    ]
    const fragments = collapseLinearBranches(commits, new Set(['other', 'merge', 'pinned']))
    const hidden = new Set(fragments.flatMap(fragment => fragment.middle))
    for (const kept of ['other', 'merge', 'fork', 'pinned', 'root']) {
      expect(hidden.has(kept)).toBe(false)
    }
    expect(fragments).toContainEqual({ up: 'merge', down: 'fork', middle: expect.arrayContaining(['s1', 's2', 'm1', 'm2']) as string[] })
    expect(fragments).toContainEqual({ up: 'fork', down: 'pinned', middle: ['f1', 'f2'] })
    expect(fragments).toContainEqual({ up: 'pinned', down: 'root', middle: ['p1'] })
  })

  it('leaves the lines of a merge apart when they join more commits below than a step holds, each line folded alone', () => {
    const side = Array.from({ length: 11 }, (_, index) => commit(`s${index}`, index === 10 ? 'fork' : `s${index + 1}`))
    const commits = [commit('merge', 'm0', 's0'), ...side, commit('m0', 'fork'), commit('fork')]
    expect(collapseLinearBranches(commits, new Set(['merge']))).toEqual([{ up: 's0', down: 'fork', middle: side.slice(1).map(entry => entry.hash) }])
  })

  it('folds only the commits it is given, a line going on below its last one folded as far as it is listed', () => {
    const history = line('tip', 'a', 'b', 'c', 'd', 'root')
    expect(collapseLinearBranches(history.slice(0, 3), new Set(['tip']))).toEqual([{ up: 'tip', down: 'b', middle: ['a'] }])
    expect(collapseLinearBranches(history, new Set(['tip']))).toEqual([{ up: 'tip', down: 'root', middle: ['a', 'b', 'c', 'd'] }])
  })

  it('leaves a commit whose parents are not listed yet out of any part', () => {
    expect(collapseLinearBranches([commit('tip', 'a'), commit('a', 'unread')], new Set(['tip']))).toEqual([])
  })
})

describe('collapseLinearBranches, a merged branch', () => {
  it('folds a branch merged back into one dotted line once nothing else starts from its fork point', () => {
    const commits = [commit('merge', 'm1', 's1'), commit('s1', 'fork'), commit('m1', 'fork'), commit('fork', 'root'), commit('root')]
    expect(collapseLinearBranches(commits, new Set(['merge']))).toEqual([{ up: 'merge', down: 'root', middle: expect.arrayContaining(['s1', 'm1', 'fork']) as string[] }])
  })
})

describe('foldCommits', () => {
  it('leaves the hidden commits out and joins the commits around them with a dotted line', () => {
    const commits = line('tip', 'a', 'b', 'root')
    const folded = foldCommits(commits, collapseLinearBranches(commits, new Set(['tip'])))
    expect(folded.commits.map(entry => entry.hash)).toEqual(['tip', 'root'])
    expect(folded.commits[0]).toMatchObject({ parents: ['root'], dotted: ['root'] })
    const layout = layoutLanes(folded.commits)
    expect(layout.rows[0].segments).toEqual([{ fromLane: 0, fromY: 0.5, toLane: 0, toY: 1, color: 0, folded: 'tip' }])
    expect(layout.rows[1].segments).toEqual([{ fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0, folded: 'tip' }])
  })

  it('drops a part once a commit outside it hangs from a commit it hides', () => {
    const before = line('tip', 'a', 'b', 'root')
    const fragments = collapseLinearBranches(before, new Set(['tip']))
    const after = [commit('new', 'a'), ...before]
    const folded = foldCommits(after, fragments)
    expect(folded.fragments).toEqual([])
    expect(folded.commits.map(entry => entry.hash)).toEqual(['new', 'tip', 'a', 'b', 'root'])
  })

  it('leaves a merge unfolded when the commit below the part is also one of its parents, both lines kept', () => {
    const commits = [commit('merge', 'side', 'base'), commit('side', 'base'), commit('base')]
    const folded = foldCommits(commits, [{ up: 'merge', down: 'base', middle: ['side'] }])
    expect(folded.fragments).toEqual([])
    expect(folded.commits.map(entry => [entry.hash, entry.parents])).toEqual([['merge', ['side', 'base']], ['side', ['base']], ['base', []]])
  })
})

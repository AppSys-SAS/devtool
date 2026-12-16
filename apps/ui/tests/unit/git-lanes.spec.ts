import { describe, expect, it } from 'vitest'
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

describe('layoutLanes', () => {
  it('keeps a linear history on one lane, each commit joined to the next', () => {
    const layout = layoutLanes([commit('c', 'b'), commit('b', 'a'), commit('a')])
    expect(layout.rows.map(row => row.lane)).toEqual([0, 0, 0])
    expect(layout.width).toBe(1)
    expect(layout.rows[0].segments).toEqual([{ fromLane: 0, fromY: 0.5, toLane: 0, toY: 1, color: 0 }])
    expect(layout.rows[1].segments).toEqual([
      { fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0 },
      { fromLane: 0, fromY: 0.5, toLane: 0, toY: 1, color: 0 }
    ])
    expect(layout.rows[2].segments).toEqual([{ fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0 }])
    expect(layout.lanes).toEqual([])
  })

  it('opens a lane for the second parent of a merge and joins it back where the branch started', () => {
    const layout = layoutLanes([commit('m', 'b', 's'), commit('s', 'a'), commit('b', 'a'), commit('a')])
    expect(layout.rows.map(row => row.lane)).toEqual([0, 1, 0, 0])
    expect(layout.rows[0].segments).toContainEqual({ fromLane: 0, fromY: 0.5, toLane: 1, toY: 1, color: 1 })
    expect(layout.rows[1].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 1, color: 0 })
    expect(layout.rows[3].segments).toEqual([
      { fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0 },
      { fromLane: 1, fromY: 0, toLane: 0, toY: 0.5, color: 1 }
    ])
    expect(layout.width).toBe(2)
  })

  it('opens one lane per other parent of an octopus merge', () => {
    const layout = layoutLanes([commit('m', 'a', 'b', 'c'), commit('c', 'r'), commit('b', 'r'), commit('a', 'r'), commit('r')])
    expect(layout.rows[0].segments.filter(segment => segment.fromY === 0.5).map(segment => segment.toLane)).toEqual([0, 1, 2])
    expect(layout.rows.map(row => row.lane)).toEqual([0, 2, 1, 0, 0])
    expect(layout.width).toBe(3)
    expect(layout.rows[4].segments.filter(segment => segment.toLane === 0 && segment.toY === 0.5)).toHaveLength(3)
  })

  it('keeps a lane passing a row straight in its own column, never moved to another lane waiting for the same parent', () => {
    const layout = layoutLanes([commit('x', 'a'), commit('y', 'b'), commit('z', 'a'), commit('b', 'a'), commit('a')])
    expect(layout.rows.map(row => row.lane)).toEqual([0, 1, 2, 1, 0])
    for (const segment of layout.rows[2].segments.filter(entry => entry.fromY === 0 && entry.toY === 1)) {
      expect(segment.toLane).toBe(segment.fromLane)
    }
    expect(layout.rows[2].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 1, color: 0 })
  })

  it('starts a branch made from an older commit in a free lane, a new tip taking the first free lane', () => {
    const layout = layoutLanes([commit('t', 'o'), commit('h', 'g'), commit('g', 'o'), commit('o')])
    expect(layout.rows.map(row => row.lane)).toEqual([0, 1, 1, 0])
    expect(layout.rows[1].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 1, color: 0 })
  })

  it('carries the lanes on across pages, a parent not loaded yet keeping its lane waiting', () => {
    const commits = [commit('m', 'b', 's'), commit('s', 'a'), commit('b', 'a'), commit('a')]
    const first = layoutLanes(commits.slice(0, 2))
    expect(first.lanes).toEqual(['b', 'a'])
    const next = layoutLanes(commits.slice(2), first.lanes)
    const whole = layoutLanes(commits)
    expect([...first.rows, ...next.rows]).toEqual(whole.rows)
  })
})

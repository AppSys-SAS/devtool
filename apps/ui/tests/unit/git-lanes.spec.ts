import { describe, expect, it } from 'vitest'
import { type LaneCommit, type LaneRow, layoutLanes, recommendedWidth, SHORT_LONG_EDGES, SHOWN_LONG_EDGES } from '@/lib/git-lanes'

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

  it('cuts a line to a parent far below short at both ends with arrows, its lane free in between, as JetBrains IDEs do', () => {
    const chain = Array.from({ length: 39 }, (_, index) => commit(`m${index + 1}`, index === 38 ? 'b' : `m${index + 2}`))
    const commits = [commit('f', 'b'), ...chain, commit('b')]
    const layout = layoutLanes(commits, [], SHORT_LONG_EDGES)

    expect(layout.rows.map(row => row.lane)).toEqual([0, 1, ...Array<number>(38).fill(1), 0])
    expect(layout.rows[1].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0, arrow: 'down', target: 'b' })
    for (const row of layout.rows.slice(2, 39)) {
      expect(row.segments.every(segment => segment.fromLane === 1 && segment.toLane === 1)).toBe(true)
    }
    expect(layout.rows[39].segments).toContainEqual({ fromLane: 0, fromY: 0.5, toLane: 0, toY: 1, color: 0, arrow: 'up', target: 'f' })
    expect(layout.rows[40].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0 })
    expect(layoutLanes(commits, [], SHOWN_LONG_EDGES)).toEqual(layoutLanes(commits))
  })

  it('gives the lanes of lines cut short to the branches started below them, a parent not listed cut short at its child only', () => {
    const tips = Array.from({ length: 5 }, (_, index) => commit(`t${index}`, 'gone'))
    const chain = Array.from({ length: 40 }, (_, index) => commit(`c${index}`, index === 39 ? 'end' : `c${index + 1}`))
    const layout = layoutLanes([...tips, ...chain], [], SHORT_LONG_EDGES)

    expect(Math.max(...layout.rows.map(row => row.lane))).toBeLessThanOrEqual(1)
    expect(layout.rows[1].segments).toContainEqual({ fromLane: 0, fromY: 0, toLane: 0, toY: 0.5, color: 0, arrow: 'down', target: 'gone' })
    expect(layout.rows.flatMap(row => row.segments).filter(segment => segment.arrow === 'up')).toEqual([])
    expect(layoutLanes([...tips, ...chain]).width).toBe(6)
  })

  it('recommends the width of a graph from its rows, wider when many lines run side by side at its top', () => {
    expect(recommendedWidth([])).toBe(0)
    expect(recommendedWidth(layoutLanes([commit('c', 'b'), commit('b', 'a'), commit('a')]).rows)).toBe(1)
    const tips = Array.from({ length: 4 }, (_, index) => commit(`t${index}`, 'base'))
    expect(recommendedWidth(layoutLanes([...tips, commit('base')]).rows)).toBeGreaterThan(2)
  })

  it('weighs the rows at the top most, as JetBrains IDEs do, rather than every row alike', () => {
    const row = (width: number): LaneRow => ({ lane: 0, segments: Array.from({ length: width }, (_, lane) => ({ fromLane: lane, fromY: 0, toLane: lane, toY: 1, color: lane })) })
    expect(recommendedWidth([row(4), row(1), row(1)])).toBe(4)
    expect(recommendedWidth([row(1), row(1), row(4)])).toBe(2)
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

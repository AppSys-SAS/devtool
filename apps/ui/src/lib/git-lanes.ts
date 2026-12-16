/** A commit as the graph places it: its hash and its parents, the first one first. */
export interface LaneCommit {
  hash: string
  parents: string[]
}

/** A line of a row of the graph, from one lane to another, in fractions of the height of the row. */
export interface LaneSegment {
  fromLane: number
  /** Where it starts: 0 at the top of the row, 0.5 at the commit. */
  fromY: 0 | 0.5
  toLane: number
  /** Where it ends: 0.5 at the commit, 1 at the bottom of the row. */
  toY: 0.5 | 1
  /** The lane whose color it takes. */
  color: number
}

/** A row of the graph: the lane of its commit and the lines crossing it. */
export interface LaneRow {
  lane: number
  segments: LaneSegment[]
}

/** The graph of a list of commits. */
export interface LaneLayout {
  rows: LaneRow[]
  /** The most lanes a row uses. */
  width: number
  /** The commit each lane waits for once the last row is placed, null for a free lane. */
  lanes: (string | null)[]
}

/**
 * Places commits listed in topological order, the newest first, on lanes: a commit takes the first lane waiting for
 * it, else the first free lane, else a new one; the other lanes waiting for it join it in the top half of its row and
 * are freed; a lane passing a row without reaching its commit stays straight in its own lane; its first parent goes on
 * in its lane, each other parent goes to the lane already waiting for it, else to a free or new lane, drawn from the
 * commit in the bottom half of its row; free lanes at the end are dropped. A parent not listed yet keeps its lane
 * waiting, so that the commits read next carry the graph on from the lanes given back.
 * @param commits The commits.
 * @param waiting The lanes waiting when the first commit is placed, those given back for the commits read before.
 * @returns The rows, the width of the graph and the lanes waiting after the last row.
 */
export function layoutLanes (commits: readonly LaneCommit[], waiting: readonly (string | null)[] = []): LaneLayout {
  let lanes = [...waiting]
  let width = Math.max(lanes.length, 1)
  const rows = commits.map((commit): LaneRow => {
    const before = lanes
    let lane = before.indexOf(commit.hash)
    if (lane === -1) {
      lane = before.indexOf(null)
      if (lane === -1) {
        lane = before.length
      }
    }
    const after = before.map(value => (value === commit.hash ? null : value))
    while (after.length <= lane) {
      after.push(null)
    }
    after[lane] = commit.parents[0] ?? null
    const segments: LaneSegment[] = []
    before.forEach((value, index) => {
      if (value === commit.hash) {
        segments.push({ fromLane: index, fromY: 0, toLane: lane, toY: 0.5, color: index })
      } else if (value !== null) {
        segments.push({ fromLane: index, fromY: 0, toLane: index, toY: 1, color: index })
      }
    })
    if (commit.parents.length) {
      segments.push({ fromLane: lane, fromY: 0.5, toLane: lane, toY: 1, color: lane })
    }
    for (const parent of commit.parents.slice(1)) {
      let target = after.indexOf(parent)
      if (target === -1) {
        target = after.indexOf(null)
        if (target === -1) {
          target = after.length
        }
        after[target] = parent
      }
      segments.push({ fromLane: lane, fromY: 0.5, toLane: target, toY: 1, color: target })
    }
    while (after.length && after.at(-1) === null) {
      after.pop()
    }
    width = Math.max(width, before.length, after.length, lane + 1)
    lanes = after
    return { lane, segments }
  })
  return { rows, width, lanes }
}

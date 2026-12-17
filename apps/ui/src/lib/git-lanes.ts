/** A commit as the graph places it: its hash and its parents, the first one first. */
export interface LaneCommit {
  hash: string
  parents: string[]
  /** The parents reached through a dotted line, standing for the commits folded between them. */
  dotted?: readonly string[]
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
  /**
   * Where a line cut short ends: `down` at its end, the rest of the line going on below, `up` at its start, the rest
   * coming from above.
   */
  arrow?: 'down' | 'up'
  /** The commit at the other end of a line cut short. */
  target?: string
  /** For a dotted line, the commit above the commits folded it stands for. */
  folded?: string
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

/** How lines between commits far apart are cut short: shown only near their two ends, their lane free in between. */
export interface LongEdges {
  /** How many rows a line spans at least to be cut short. */
  long: number
  /** How many rows of a line cut short are shown below its commit and above its parent. */
  part: number
}

/** The lines cut short by default, as JetBrains IDEs do: from 30 rows, one row shown at each end. */
export const SHORT_LONG_EDGES: LongEdges = { long: 30, part: 1 }
/** The lines cut short once the whole lines are asked for, as JetBrains IDEs do: from 1000 rows, 250 rows at each end. */
export const SHOWN_LONG_EDGES: LongEdges = { long: 1000, part: 250 }

/** How many rows of the graph its recommended width is measured on. */
const WIDTH_SAMPLE = 20_000
/** The weight of the last row measured against the first one, the weights falling evenly in between. */
const WIDTH_WEIGHT_FALL = 0.1

/**
 * Gives the width a graph is drawn at least, in lanes, as JetBrains IDEs measure it: each row counts the most of the
 * lines entering it with its arrows pointing up and the lines leaving it with its arrows pointing down; the counts of
 * the first rows, the top ones weighing most, give their weighted mean plus their weighted deviation, rounded.
 * @param rows The rows of the graph.
 * @returns The width, in lanes, 0 for no row.
 */
export function recommendedWidth (rows: readonly LaneRow[]): number {
  if (rows.length <= 1) {
    return rows.length
  }
  const count = Math.min(WIDTH_SAMPLE, rows.length)
  let sum = 0
  let squares = 0
  for (let index = 0; index < count; index++) {
    const segments = rows[index].segments
    const entering = segments.filter(segment => (segment.fromY === 0 && segment.arrow !== 'down') || segment.arrow === 'up').length
    const leaving = segments.filter(segment => (segment.toY === 1 && segment.arrow !== 'up') || segment.arrow === 'down').length
    const width = Math.max(entering, leaving)
    const weight = 2 / (count * (WIDTH_WEIGHT_FALL + 1)) * (1 + (WIDTH_WEIGHT_FALL - 1) * index / (count - 1))
    sum += width * weight
    squares += width * width * weight
  }
  return Math.round(sum + Math.sqrt(Math.max(squares - sum * sum, 0)))
}

/** A lane taken by a line waiting for a commit. */
interface LaneLine {
  /** The commit it waits for. */
  hash: string
  color: number
  /** The row it ends on, cut short with an arrow, null when it goes on to its commit. */
  until: number | null
  /** For a dotted line, the commit above the commits folded it stands for. */
  folded: string | null
}

/**
 * Places commits listed in topological order, the newest first, on lanes: a commit takes the first lane waiting for
 * it, else the first free lane, else a new one; the other lanes waiting for it join it in the top half of its row and
 * are freed; a lane passing a row without reaching its commit stays straight in its own lane; its first parent goes on
 * in its lane, each other parent goes to the lane already waiting for it, else to a free or new lane, drawn from the
 * commit in the bottom half of its row; free lanes at the end are dropped. A parent not listed yet keeps its lane
 * waiting, so that the commits read next carry the graph on from the lanes given back. With long edges, a line to a
 * parent at least `long` rows below, or not listed while that many rows follow, is shown only on the `part` rows
 * below its commit, ending with an arrow, and on the `part` rows above its parent, starting with an arrow, in the
 * first lane free there: its lane is free in between. The lanes given back are then those of the lines drawn whole.
 * A line to a parent reached through a dotted line is dotted all along, and never shares a lane with a plain one.
 * @param commits The commits.
 * @param waiting The lanes waiting when the first commit is placed, those given back for the commits read before.
 * @param longEdges How lines far apart are cut short, null to draw every line whole.
 * @returns The rows, the width of the graph and the lanes waiting after the last row.
 */
export function layoutLanes (commits: readonly LaneCommit[], waiting: readonly (string | null)[] = [], longEdges: LongEdges | null = null): LaneLayout {
  const rowOf = new Map(commits.map((commit, row) => [commit.hash, row]))
  const entering = new Map<number, { line: LaneLine, child: string }[]>()
  let lanes: (LaneLine | null)[] = waiting.map((hash, index) => (hash === null ? null : { hash, color: index, until: null, folded: null }))
  let width = Math.max(lanes.length, 1)

  /**
   * Gives the line from a commit to one of its parents, cut short when it is long, the line above its parent then
   * waiting to enter the graph, dotted when the parent is reached through commits folded.
   * @param row The row of the commit.
   * @param child The commit.
   * @param parent The parent.
   * @param color The color of the line.
   * @returns The line.
   */
  const lineTo = (row: number, child: LaneCommit, parent: string, color: number): LaneLine => {
    const folded = child.dotted?.includes(parent) ? child.hash : null
    const down = rowOf.get(parent)
    if (!longEdges || (down ?? commits.length) - row < longEdges.long) {
      return { hash: parent, color, until: null, folded }
    }
    if (down !== undefined) {
      const start = down - longEdges.part
      entering.set(start, [...(entering.get(start) ?? []), { line: { hash: parent, color, until: null, folded }, child: child.hash }])
    }
    return { hash: parent, color, until: row + longEdges.part, folded }
  }

  /**
   * Marks a segment of a dotted line with the commit above the commits folded it stands for.
   * @param segment The segment.
   * @param folded The commit above the commits folded, null for a plain line.
   * @returns The segment, marked.
   */
  const dotted = (segment: LaneSegment, folded: string | null): LaneSegment => (folded === null ? segment : { ...segment, folded })

  const rows = commits.map((commit, row): LaneRow => {
    const before = [...lanes]
    const arriving = new Map<number, string>()
    for (const { line, child } of entering.get(row) ?? []) {
      const free = before.indexOf(null)
      const index = free === -1 ? before.length : free
      before[index] = line
      arriving.set(index, child)
    }
    let lane = before.findIndex(line => line?.hash === commit.hash)
    if (lane === -1) {
      lane = before.indexOf(null)
      if (lane === -1) {
        lane = before.length
      }
    }
    const after = before.map(line => (line?.hash === commit.hash ? null : line))
    while (after.length <= lane) {
      after.push(null)
    }
    const first = commit.parents.length ? lineTo(row, commit, commit.parents[0], lane) : null
    after[lane] = first
    const segments: LaneSegment[] = []
    before.forEach((line, index) => {
      if (line === null) {
        return
      }
      const child = arriving.get(index)
      if (line.hash === commit.hash) {
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: lane, toY: 0.5, color: line.color }, line.folded))
      } else if (line.until === row) {
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: index, toY: 0.5, color: line.color, arrow: 'down', target: line.hash }, line.folded))
      } else if (child !== undefined) {
        segments.push(dotted({ fromLane: index, fromY: 0.5, toLane: index, toY: 1, color: line.color, arrow: 'up', target: child }, line.folded))
      } else {
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: index, toY: 1, color: line.color }, line.folded))
      }
    })
    if (first) {
      segments.push(dotted({ fromLane: lane, fromY: 0.5, toLane: lane, toY: 1, color: lane }, first.folded))
    }
    for (const parent of commit.parents.slice(1)) {
      const folded = commit.dotted?.includes(parent) ? commit.hash : null
      let target = after.findIndex(line => line?.hash === parent && line.until === null && line.folded === folded)
      if (target === -1) {
        const free = after.indexOf(null)
        target = free === -1 ? after.length : free
        after[target] = lineTo(row, commit, parent, target)
      }
      segments.push(dotted({ fromLane: lane, fromY: 0.5, toLane: target, toY: 1, color: after[target]?.color ?? target }, folded))
    }
    for (const [index, line] of after.entries()) {
      if (line?.until === row) {
        after[index] = null
      }
    }
    while (after.length && after.at(-1) === null) {
      after.pop()
    }
    width = Math.max(width, before.length, after.length, lane + 1)
    lanes = after
    return { lane, segments }
  })
  return { rows, width, lanes: lanes.map(line => line?.hash ?? null) }
}

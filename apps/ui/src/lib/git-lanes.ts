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
   * Which way a line between commits far apart goes on: `down` at its end, towards its parent below, `up` at its start,
   * from its child above.
   */
  arrow?: 'down' | 'up'
  /** Whether the line stops at its arrow, the rest of it not drawn. */
  cut?: true
  /** The commit at the other end of a line with an arrow. */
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
  /** What the commits read next carry the graph on from, the rows placed so far left as they are. */
  state: LaneState
}

/** Where a graph stands once its last row is placed, for the commits read next to carry it on. */
export interface LaneState {
  /** The line each lane holds, null for a free lane. */
  lines: readonly (LaneLine | null)[]
  /** The lines cut short whose parent is not placed yet, with the commit they leave. */
  cut: readonly { line: LaneLine, child: string }[]
  /** How many rows are placed. */
  rows: number
}

/** How lines between commits far apart are cut short: shown only near their two ends, their lane free in between. */
export interface LongEdges {
  /** How many rows a line spans at least to be cut short. */
  long: number
  /** How many rows of a line cut short are shown below its commit and above its parent. */
  part: number
  /** How many rows a line spans at least to show an arrow on the row below its commit and on the row above its parent. */
  arrow: number
}

/** The lines cut short by default, as JetBrains IDEs do: from 30 rows, one row shown at each end, no other arrow. */
export const SHORT_LONG_EDGES: LongEdges = { long: 30, part: 1, arrow: Infinity }
/**
 * The lines cut short once the whole lines are asked for, as JetBrains IDEs do: from 1000 rows, 250 rows at each end,
 * the lines cut short by default showing their arrows near their ends.
 */
export const SHOWN_LONG_EDGES: LongEdges = { long: 1000, part: 250, arrow: SHORT_LONG_EDGES.long }

/**
 * Tells whether two commits are placed alike on the graph: the same hash, parents and parents reached through a dotted
 * line.
 * @param commit A commit.
 * @param other Another commit.
 * @returns Whether they are placed alike.
 */
export function sameLaneCommit (commit: LaneCommit, other: LaneCommit | undefined): boolean {
  return commit.hash === other?.hash && commit.parents.join(' ') === other.parents.join(' ') && (commit.dotted ?? []).join(' ') === (other.dotted ?? []).join(' ')
}

/** How many rows of the graph its recommended width is measured on. */
const WIDTH_SAMPLE = 20_000
/** The weight of the last row measured against the first one, the weights falling evenly in between. */
const WIDTH_WEIGHT_FALL = 0.1

/**
 * Gives the width a graph is drawn at least, in lanes, as JetBrains IDEs measure it: each row counts the most of the
 * lines entering it with the lines starting at its arrows pointing up and the lines leaving it with the lines stopping
 * at its arrows pointing down; the counts of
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
    const entering = segments.filter(segment => (segment.cut ? segment.arrow === 'up' : segment.fromY === 0)).length
    const leaving = segments.filter(segment => (segment.cut ? segment.arrow === 'down' : segment.toY === 1)).length
    const width = Math.max(entering, leaving)
    const weight = 2 / (count * (WIDTH_WEIGHT_FALL + 1)) * (1 + (WIDTH_WEIGHT_FALL - 1) * index / (count - 1))
    sum += width * weight
    squares += width * width * weight
  }
  return Math.round(sum + Math.sqrt(Math.max(squares - sum * sum, 0)))
}

/** A lane taken by a line waiting for a commit. */
export interface LaneLine {
  /** The commit it waits for. */
  hash: string
  color: number
  /** The row it ends on, cut short with an arrow, null when it goes on to its commit. */
  until: number | null
  /** For a dotted line, the commit above the commits folded it stands for. */
  folded: string | null
  /** The commit it leaves. */
  child: string
  /** The row of the commit it leaves. */
  from: number
  /** Whether it shows an arrow on the row below the commit it leaves and on the row above the commit it waits for. */
  arrows: boolean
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
 * first lane free there: its lane is free in between; a line spanning at least `arrow` rows shows an arrow on the row
 * below its commit and on the row above its parent. The lanes given back are then those of the lines drawn whole.
 * A line to a parent reached through a dotted line is dotted all along, and never shares a lane with a plain one.
 * Placed after the commits read before, from where their graph stands, the rows read before are left as they are: a
 * line already drawn whole or cut short stays so, a line cut short entering above its parent no higher than the first
 * row placed now.
 * Given the row each commit not read yet takes once read, a line is placed from the first page as it is once every
 * page is read.
 * @param commits The commits.
 * @param from Where the graph of the commits read before stands, null for the first commits.
 * @param longEdges How lines far apart are cut short, null to draw every line whole.
 * @param rowAhead Gives the row a commit not among these takes once read, undefined when unknown.
 * @returns The rows, the width of the graph, the lanes waiting after the last row and where the graph stands.
 */
export function layoutLanes (commits: readonly LaneCommit[], from: LaneState | null = null, longEdges: LongEdges | null = null, rowAhead: (hash: string) => number | undefined = () => undefined): LaneLayout {
  const offset = from?.rows ?? 0
  const end = offset + commits.length
  const rowOf = new Map(commits.map((commit, row) => [commit.hash, offset + row]))
  const entering = new Map<number, { line: LaneLine, child: string }[]>()
  const cut: { line: LaneLine, child: string }[] = []

  /**
   * Makes a line cut short enter the graph above its parent, once its parent is placed now, or keeps it waiting.
   * @param pending The line, with the commit it leaves.
   * @param part How many rows above its parent it is shown on.
   */
  const enter = (pending: { line: LaneLine, child: string }, part: number): void => {
    const down = rowOf.get(pending.line.hash) ?? rowAhead(pending.line.hash)
    if (down === undefined || down - part >= end) {
      cut.push(pending)
      return
    }
    const start = Math.max(offset, down - part)
    entering.set(start, [...(entering.get(start) ?? []), pending])
  }

  for (const pending of from?.cut ?? []) {
    enter(pending, longEdges?.part ?? 0)
  }
  let lanes: (LaneLine | null)[] = [...from?.lines ?? []]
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
    const span = (rowOf.get(parent) ?? rowAhead(parent) ?? end) - row
    const line: LaneLine = { hash: parent, color, until: null, folded, child: child.hash, from: row, arrows: longEdges !== null && span >= longEdges.arrow }
    if (!longEdges || span < longEdges.long) {
      return line
    }
    enter({ line, child: child.hash }, longEdges.part)
    return { ...line, until: row + longEdges.part }
  }

  /**
   * Gives the arrow a line shows on a row it crosses whole, near one of its two ends.
   * @param line The line.
   * @param row The row.
   * @returns The arrow, with the commit it leads to, null for none.
   */
  const arrowOn = (line: LaneLine, row: number): Pick<LaneSegment, 'arrow' | 'target'> | null => {
    if (!line.arrows) {
      return null
    }
    if (row === line.from + 1) {
      return { arrow: 'down', target: line.hash }
    }
    return (rowOf.get(line.hash) ?? rowAhead(line.hash)) === row + 1 ? { arrow: 'up', target: line.child } : null
  }

  /**
   * Marks a segment of a dotted line with the commit above the commits folded it stands for.
   * @param segment The segment.
   * @param folded The commit above the commits folded, null for a plain line.
   * @returns The segment, marked.
   */
  const dotted = (segment: LaneSegment, folded: string | null): LaneSegment => (folded === null ? segment : { ...segment, folded })

  const rows = commits.map((commit, index): LaneRow => {
    const row = offset + index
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
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: index, toY: 1, color: line.color, arrow: 'down', cut: true, target: line.hash }, line.folded))
      } else if (child !== undefined) {
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: index, toY: 1, color: line.color, arrow: 'up', cut: true, target: child }, line.folded))
      } else {
        segments.push(dotted({ fromLane: index, fromY: 0, toLane: index, toY: 1, color: line.color, ...arrowOn(line, row) }, line.folded))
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
  return { rows, width, lanes: lanes.map(line => line?.hash ?? null), state: { lines: lanes, cut, rows: end } }
}

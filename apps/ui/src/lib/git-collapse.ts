import type { LaneCommit } from '@/lib/git-lanes'

/** A part of the graph folded into a dotted line: one commit above, one below, the commits between them hidden. */
export interface LinearFragment {
  up: string
  down: string
  /** The commits hidden, all between `up` and `down`. */
  middle: string[]
}

/** A commit of the graph once parts of it are folded, with the parents it reaches through a dotted line. */
export interface FoldedCommit extends LaneCommit {
  /** The parents reached through a part folded, among `parents`. */
  dotted: string[]
  /** The part folded each of those parents ends, by parent. */
  folds: Record<string, LinearFragment>
}

/** The most commits a part folded at once holds, its top one included, as JetBrains IDEs fold them. */
const FRAGMENT_SIZE = 10

/**
 * Folds every linear part of a graph, as JetBrains IDEs do: from the top, each commit starts a part ending at the
 * first commit all the lines going down from it join, a commit joining it only once every commit above it in the part
 * is taken, at most {@link FRAGMENT_SIZE} commits a step, the steps chained while the end is no branch tip. A branch
 * tip, a commit whose parents are not all listed and a root commit are never hidden; a part hiding nothing is left as
 * it is. A part holding the top of a part folded before takes it whole.
 * @param commits The commits, in topological order, the newest first.
 * @param pinned The commits never hidden: those branches point at.
 * @returns The parts folded.
 */
export function collapseLinearBranches (commits: readonly LaneCommit[], pinned: ReadonlySet<string>): LinearFragment[] {
  const rowOf = new Map(commits.map((commit, row) => [commit.hash, row]))
  const parents = new Map(commits.map(commit => [commit.hash, [...commit.parents]]))
  const children = new Map<string, string[]>(commits.map(commit => [commit.hash, []]))
  for (const commit of commits) {
    for (const parent of commit.parents) {
      children.get(parent)?.push(commit.hash)
    }
  }
  const byUp = new Map<string, LinearFragment>()
  const hidden = new Set<string>()

  /**
   * Finds the part going down from a commit to the first commit all its lines join, null when there is none within the
   * size or a commit it would hide may not be hidden.
   * @param start The commit at its top.
   * @returns The part, its middle possibly empty.
   */
  const stepDown = (start: string): LinearFragment | null => {
    const taken = new Set([start])
    const frontier = new Set(parents.get(start) ?? [])
    while (frontier.size) {
      if ([...frontier].some(hash => !rowOf.has(hash))) {
        return null
      }
      if (frontier.size === 1) {
        const [down] = frontier
        return { up: start, down, middle: [...taken].filter(hash => hash !== start) }
      }
      const next = [...frontier]
        .filter(hash => (children.get(hash) ?? []).every(child => taken.has(child)))
        .sort((one, other) => (rowOf.get(one) ?? 0) - (rowOf.get(other) ?? 0))[0]
      if (next === undefined || pinned.has(next) || !(parents.get(next) ?? []).length) {
        return null
      }
      taken.add(next)
      frontier.delete(next)
      for (const parent of parents.get(next) ?? []) {
        if (!taken.has(parent)) {
          frontier.add(parent)
        }
      }
      if (taken.size > FRAGMENT_SIZE) {
        return null
      }
    }
    return null
  }

  for (const commit of commits) {
    if (hidden.has(commit.hash)) {
      continue
    }
    let part = stepDown(commit.hash)
    if (!part) {
      continue
    }
    const inside = new Set(part.middle)
    let down = part.down
    while (!pinned.has(down) && (children.get(down) ?? []).every(child => child === commit.hash || inside.has(child))) {
      part = stepDown(down)
      if (!part) {
        break
      }
      inside.add(down)
      for (const hash of part.middle) {
        inside.add(hash)
      }
      down = part.down
    }
    if (!inside.size) {
      continue
    }
    for (const hash of [...inside]) {
      const inner = byUp.get(hash)
      if (inner) {
        byUp.delete(hash)
        for (const entry of inner.middle) {
          inside.add(entry)
        }
      }
    }
    const fragment = { up: commit.hash, down, middle: [...inside] }
    byUp.set(commit.hash, fragment)
    for (const hash of inside) {
      hidden.add(hash)
    }
    parents.set(commit.hash, [...new Set((parents.get(commit.hash) ?? []).map(parent => (inside.has(parent) ? down : parent)))])
    children.set(down, [...new Set((children.get(down) ?? []).map(child => (inside.has(child) ? commit.hash : child)))])
  }
  return [...byUp.values()]
}

/**
 * Gives the commits a graph shows once parts of it are folded: the commits hidden left out, the commit at the top of
 * a part reaching the commit at its bottom through a dotted line in place of its parents hidden. A part is kept only
 * while every commit it hides is listed and reached from no commit outside it, so that commits read or made since
 * never hang from a hidden one, and while the commit at its top is not also a child of the commit at its bottom, whose
 * line the dotted one would hide.
 * @param commits The commits, in topological order, the newest first.
 * @param fragments The parts folded.
 * @returns The commits shown, and the parts kept.
 */
export function foldCommits (commits: readonly LaneCommit[], fragments: readonly LinearFragment[]): { commits: FoldedCommit[], fragments: LinearFragment[] } {
  const listed = new Set(commits.map(commit => commit.hash))
  const parentsOf = new Map(commits.map(commit => [commit.hash, commit.parents]))
  const childrenOf = new Map<string, string[]>()
  for (const commit of commits) {
    for (const parent of commit.parents) {
      const children = childrenOf.get(parent)
      if (children) {
        children.push(commit.hash)
      } else {
        childrenOf.set(parent, [commit.hash])
      }
    }
  }
  const kept = fragments.filter(fragment => {
    const inside = new Set([fragment.up, ...fragment.middle])
    return listed.has(fragment.up) && listed.has(fragment.down) && !(parentsOf.get(fragment.up) ?? []).includes(fragment.down)
      && fragment.middle.every(hash => listed.has(hash) && (childrenOf.get(hash) ?? []).every(child => inside.has(child)))
  })
  const hiddenBy = new Map<string, LinearFragment>()
  for (const fragment of kept) {
    for (const hash of fragment.middle) {
      hiddenBy.set(hash, fragment)
    }
  }
  const shown = commits.filter(commit => !hiddenBy.has(commit.hash)).map((commit): FoldedCommit => {
    const folds: Record<string, LinearFragment> = {}
    const reached = commit.parents.map(parent => {
      const fragment = hiddenBy.get(parent)
      if (fragment?.up !== commit.hash) {
        return parent
      }
      folds[fragment.down] = fragment
      return fragment.down
    })
    const parents = [...new Set(reached)]
    return { hash: commit.hash, parents, dotted: parents.filter(parent => folds[parent] !== undefined), folds }
  })
  return { commits: shown, fragments: kept }
}

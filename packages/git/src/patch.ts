import type { GitChosenLines, GitLinesAction } from '@appsys-sas/devtool-shared'
import { git } from './run.js'

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/**
 * Keeps, of the unified diff of one file, only the changes of the lines chosen, for `git apply --recount`: applied
 * forward, a line added but not chosen is left out and a line removed but not chosen stays as context; applied in
 * reverse, a line added but not chosen stays as context and a line removed but not chosen is left out. A hunk left
 * without a chosen change is dropped; the counts of the hunk headers are left for git to count again.
 * @param diff The unified diff of the file, as git writes it.
 * @param chosen The lines chosen.
 * @param reverse Whether the patch is applied in reverse.
 * @returns The patch, null when no change of the diff is chosen.
 */
export function partialPatch (diff: string, chosen: GitChosenLines, reverse: boolean): string | null {
  const lines = diff.split('\n')
  if (lines.at(-1) === '') {
    lines.pop()
  }
  const start = lines.findIndex(line => line.startsWith('@@'))
  if (start < 0) {
    return null
  }
  const before = new Set(chosen.before)
  const after = new Set(chosen.after)
  const hunks: string[][] = []
  let hunk: string[] | null = null
  let changed = false
  let oldLine = 0
  let newLine = 0
  let keptLast = false
  const close = (): void => {
    if (hunk && changed) {
      hunks.push(hunk)
    }
  }
  for (const line of lines.slice(start)) {
    const header = HUNK_HEADER.exec(line)
    if (header) {
      close()
      hunk = [line]
      changed = false
      oldLine = Number(header[1])
      newLine = Number(header[2])
      continue
    }
    if (!hunk) {
      continue
    }
    if (line.startsWith('\\')) {
      if (keptLast) {
        hunk.push(line)
      }
      continue
    }
    const text = line.slice(1)
    if (line.startsWith('-')) {
      const picked = before.has(oldLine++)
      keptLast = picked || !reverse
      if (picked) {
        hunk.push(line)
        changed = true
      } else if (!reverse) {
        hunk.push(` ${text}`)
      }
    } else if (line.startsWith('+')) {
      const picked = after.has(newLine++)
      keptLast = picked || reverse
      if (picked) {
        hunk.push(line)
        changed = true
      } else if (reverse) {
        hunk.push(` ${text}`)
      }
    } else {
      oldLine++
      newLine++
      keptLast = true
      hunk.push(line)
    }
  }
  close()
  return hunks.length ? `${[...lines.slice(0, start), ...hunks.flat()].join('\n')}\n` : null
}

/**
 * Puts lines of the diff of a tracked file of a checkout in its index, takes them out of it, or throws them away from
 * its working tree, the other lines of the diff left as they are: the diff is read again, the chosen changes kept,
 * and git applies them.
 * @param folder The folder of the checkout.
 * @param file The path of the file, from the root of the checkout.
 * @param action Stage lines of the working tree, unstage lines of the index, or discard lines of the working tree.
 * @param chosen The lines chosen, as numbered in the diff of the working tree, or of the index to unstage.
 * @throws When no change is among the lines chosen, or git cannot be run, refuses or does not answer in time.
 */
export async function applyChosenLines (folder: string, file: string, action: GitLinesAction, chosen: GitChosenLines): Promise<void> {
  const diff = await git(folder, ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', ...(action === 'unstage' ? ['--cached'] : []), '--', file])
  const patch = partialPatch(diff, chosen, action !== 'stage')
  if (!patch) {
    throw new Error('no change is among the lines chosen')
  }
  await git(folder, ['apply', ...(action === 'discard' ? [] : ['--cached']), '--recount', ...(action === 'stage' ? [] : ['--reverse']), '-'], { input: patch })
}

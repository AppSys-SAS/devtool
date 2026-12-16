import { describe, expect, it } from 'vitest'
import { type BranchNode, branchFolderKeys, branchFolders, branchTree, type ConflictPick, conflictBlocks, fileFolderKeys, fileRows, locateConflictSides, mapLine, pickedLines, togglePick } from '@/lib/git'

/**
 * Describes nodes by their labels, a folder followed by its count and its children.
 * @param nodes The nodes.
 * @returns The description.
 */
function shape (nodes: BranchNode[]): unknown[] {
  return nodes.map(node => node.branch ?? [`${node.label} (${node.count})`, shape(node.children)])
}

describe('branchTree', () => {
  it('arranges branches in folders split on /, folders first, each level in alphabetical order', () => {
    const tree = branchTree(['main', 'feat/ui/menu', 'fix/a', 'feat/b', 'develop', 'feat/a'])
    expect(shape(tree)).toEqual([
      ['feat (3)', [['ui (1)', ['feat/ui/menu']], 'feat/a', 'feat/b']],
      ['fix (1)', ['fix/a']],
      'develop',
      'main'
    ])
    expect(tree[0].children[0].key).toBe('feat/ui/')
  })

  it('keeps a folder and a branch of the same name apart, as two remotes give them', () => {
    expect(shape(branchTree(['origin/main', 'origin', 'upstream/main']))).toEqual([
      ['origin (1)', ['origin/main']],
      ['upstream (1)', ['upstream/main']],
      'origin'
    ])
  })
})

describe('fileRows', () => {
  const paths = ['apps/ui/src/lib/git.ts', 'apps/ui/src/views/GitView.vue', 'README.md', 'apps/server/src/git-page.ts', 'apps/ui/src/lib/format.ts', 'vendor/']

  it('keeps the files in their order in a flat list', () => {
    expect(fileRows(paths, path => path, false, new Set()).map(row => [row.depth, row.label])).toEqual(paths.map(path => [0, path]))
  })

  it('shows the tree of the folders, folders first, a folder holding only one folder joined with it', () => {
    expect(fileRows(paths, path => path, true, new Set()).map(row => `${'  '.repeat(row.depth)}${row.label}${row.kind === 'folder' ? ` (${row.count})` : ''}`)).toEqual([
      'apps (4)',
      '  server/src (1)',
      '    git-page.ts',
      '  ui/src (3)',
      '    lib (2)',
      '      format.ts',
      '      git.ts',
      '    views (1)',
      '      GitView.vue',
      'README.md',
      'vendor/'
    ])
  })

  it('orders numbers in names by their value', () => {
    expect(fileRows(['page-10.md', 'page-2.md', 'Page-1.md'], path => path, true, new Set()).map(row => row.label)).toEqual(['Page-1.md', 'page-2.md', 'page-10.md'])
  })

  it('leaves out what a closed folder holds', () => {
    const rows = fileRows(paths, path => path, true, new Set(['apps/ui/src/']))
    expect(rows.map(row => row.key)).toEqual(['apps/', 'apps/server/src/', 'apps/server/src/git-page.ts', 'apps/ui/src/', 'README.md', 'vendor/'])
    expect(rows.find(row => row.key === 'apps/server/src/git-page.ts')?.item).toBe('apps/server/src/git-page.ts')
  })
})

describe('conflictBlocks', () => {
  it('finds the blocks between the markers, with the common ancestor when git wrote it, an unfinished block left out', () => {
    const text = [
      'a',
      '<<<<<<< HEAD',
      'ours 1',
      'ours 2',
      '=======',
      'theirs',
      '>>>>>>> other',
      'b',
      '<<<<<<< HEAD',
      'mine',
      '||||||| base',
      'original',
      '=======',
      '>>>>>>> other',
      '<<<<<<< HEAD',
      'unfinished'
    ].join('\n')
    expect(conflictBlocks(text)).toEqual([
      { start: 2, end: 7, ours: ['ours 1', 'ours 2'], base: null, theirs: ['theirs'] },
      { start: 9, end: 14, ours: ['mine'], base: ['original'], theirs: [] }
    ])
    expect(conflictBlocks('no conflict\n')).toEqual([])
    expect(conflictBlocks('<<<<<<< HEAD\nTitle\n==========\nbody\n=======\nOther\n>>>>>>> x\n')).toEqual([{ start: 1, end: 7, ours: ['Title', '==========', 'body'], base: null, theirs: ['Other'] }])
    expect(conflictBlocks('<<<<<<<<< not a marker\n=======\n>>>>>>> x\n')).toEqual([])
    expect(conflictBlocks('<<<<<<< HEAD\r\nmine\r\n=======\r\ntheirs\r\n>>>>>>> other\r\n')).toEqual([{ start: 1, end: 5, ours: ['mine'], base: null, theirs: ['theirs'] }])
  })
})

describe('picking the lines of conflicts', () => {
  const merged = ['a', '<<<<<<< HEAD', 'o1', 'o2', '=======', 't1', '>>>>>>> x', 'b', '<<<<<<< HEAD', '=======', 't2', '>>>>>>> x', 'c']
  const blocks = conflictBlocks(merged.join('\n'))

  it('finds each side of each block in the file of that side, a side without lines placed after the line before its block', () => {
    expect(locateConflictSides(['a', 'o1', 'o2', 'b', 'c'], merged, blocks, 'ours')).toEqual([{ start: 2, count: 2 }, { start: 5, count: 0 }])
    expect(locateConflictSides(['a', 't1', 'b', 't2', 'c'], merged, blocks, 'theirs')).toEqual([{ start: 2, count: 1 }, { start: 4, count: 1 }])
    expect(locateConflictSides(['z'], merged, blocks, 'theirs')).toEqual([{ start: 1, count: 0 }, { start: 1, count: 0 }])
  })

  it('takes whole sides or single lines, the side taken first put first, nothing taken bringing the conflict back', () => {
    const [block] = blocks
    let pick: ConflictPick = { ours: null, theirs: null, first: null }
    expect(pickedLines(block, pick)).toBeNull()
    pick = togglePick(block, pick, 'theirs', null)
    pick = togglePick(block, pick, 'ours', 1)
    expect(pick).toEqual({ ours: [false, true], theirs: [true], first: 'theirs' })
    expect(pickedLines(block, pick)).toEqual(['t1', 'o2'])
    pick = togglePick(block, pick, 'theirs', 0)
    expect(pick).toEqual({ ours: [false, true], theirs: null, first: 'ours' })
    pick = togglePick(block, pick, 'ours', 1)
    expect(pickedLines(block, pick)).toBeNull()
    expect(pickedLines(blocks[1], togglePick(blocks[1], pick, 'ours', null))).toEqual([])
  })

  it('maps a line between the lines known to match, in proportion, and past them to the last', () => {
    const anchors: [number, number][] = [[1, 1], [11, 21], [20, 30]]
    expect([mapLine(anchors, 1), mapLine(anchors, 6), mapLine(anchors, 11), mapLine(anchors, 15), mapLine(anchors, 40)]).toEqual([1, 11, 21, 25, 30])
  })
})

describe('folder keys', () => {
  it('lists every folder of a tree of branches and of a tree of files, which closed leave only the first level', () => {
    expect(branchFolderKeys(branchTree(['main', 'feat/ui/menu', 'fix/a']))).toEqual(['feat/', 'feat/ui/', 'fix/'])
    const paths = ['apps/ui/src/lib/git.ts', 'apps/server/src/git-page.ts', 'README.md']
    const keys = fileFolderKeys(paths, path => path)
    expect(keys).toEqual(['apps/', 'apps/server/src/', 'apps/ui/src/lib/'])
    expect(fileRows(paths, path => path, true, new Set(keys)).map(row => row.label)).toEqual(['apps', 'README.md'])
  })
})

describe('branchFolders', () => {
  it('lists the folders holding a branch, from the first level down', () => {
    expect(branchFolders('origin/feat/ui/menu')).toEqual(['origin/', 'origin/feat/', 'origin/feat/ui/'])
    expect(branchFolders('main')).toEqual([])
  })
})

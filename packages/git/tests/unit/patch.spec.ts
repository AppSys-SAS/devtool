import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { partialPatch } from '../../src/patch.js'

let folder: string

/**
 * Runs git in the repository of the test, without the configuration of the machine.
 * @param args The arguments of git.
 * @param input What git reads.
 * @returns What git wrote.
 */
function git (args: string[], input = ''): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.dev', '-c', 'commit.gpgsign=false', ...args], {
    cwd: folder,
    encoding: 'utf8',
    input,
    env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  })
}

/**
 * Gives the diff of the file of the test as the page reads it.
 * @param staged Whether the diff of the index, else of the working tree.
 * @returns The diff.
 */
function diffOf (staged: boolean): string {
  return git(['diff', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', ...(staged ? ['--cached'] : []), '--', 'f.txt'])
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'patch-spec-')))
  git(['init', '-q', '-b', 'main'])
  await fs.writeFile(path.join(folder, 'f.txt'), 'a\nb\nc\nd\ne\n')
  git(['add', 'f.txt'])
  git(['commit', '-q', '-m', 'base'])
  await fs.writeFile(path.join(folder, 'f.txt'), 'a\nB\nc\nd\nE\nF\n')
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

describe('a patch of the lines chosen', () => {
  it('stages one change of a hunk, the others left in the working tree', () => {
    git(['apply', '--cached', '--recount'], partialPatch(diffOf(false), { before: [2], after: [2] }, false) ?? '')
    expect(git(['show', ':f.txt'])).toBe('a\nB\nc\nd\ne\n')
    git(['apply', '--cached', '--recount'], partialPatch(diffOf(false), { before: [], after: [6] }, false) ?? '')
    expect(git(['show', ':f.txt'])).toBe('a\nB\nc\nd\ne\nF\n')
  })

  it('unstages, then throws away, the lines chosen in reverse, the others kept', async () => {
    git(['add', 'f.txt'])
    git(['apply', '--cached', '--recount', '--reverse'], partialPatch(diffOf(true), { before: [2], after: [2] }, true) ?? '')
    expect(git(['show', ':f.txt'])).toBe('a\nb\nc\nd\nE\nF\n')

    git(['apply', '--recount', '--reverse'], partialPatch(diffOf(false), { before: [2], after: [2] }, true) ?? '')
    expect(await fs.readFile(path.join(folder, 'f.txt'), 'utf8')).toBe('a\nb\nc\nd\nE\nF\n')
  })

  it('gives nothing when no change is chosen, a context line chosen counting for nothing', () => {
    expect(partialPatch(diffOf(false), { before: [1], after: [1] }, false)).toBeNull()
    expect(partialPatch('', { before: [1], after: [1] }, false)).toBeNull()
  })
})

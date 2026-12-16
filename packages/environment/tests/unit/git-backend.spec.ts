import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BackendContext, type EnvironmentBackend, PossiblyStoredError } from '../../src/backends/backend.js'
import { git } from '../../src/backends/git.js'
import { expectCompleteProgress, progressContent, progressRecorder } from './progress-fixtures.js'

const hasGit = ((): boolean => {
  try {
    execFileSync('git', ['--version'])
    return true
  } catch {
    return false
  }
})()

/** How long a test running git may take, on a busy machine that slows its processes down many times over. */
const GIT_TEST_MS = 120_000

let folder: string
let remote: string
let globalConfig: string | undefined

/**
 * Creates a git backend on the test remote, with a working copy of its own.
 * @param name - The name of the backend, naming its working copy.
 * @param settings - Raw settings merged over the url of the remote.
 * @returns The backend.
 */
function backendOf (name: string, settings: Record<string, unknown> = {}): EnvironmentBackend {
  const { options, problems } = git.readOptions({ url: remote, ...settings }, { type: 'git', slug: name, default: true, encryption: null, groups: { pull: null, push: null } }, `environment.backends.${name}`)
  if (!options) {
    throw new Error(JSON.stringify(problems))
  }
  const context: BackendContext = { resolve: async text => text, askSecret: async () => '', cacheDir: path.join(folder, `cache-${name}`), configFolder: folder, auth: null }
  return git.create(options, context)
}

/**
 * Names the working copy of a backend.
 * @param name - The name of the backend.
 * @returns The name of its folder in the cache.
 */
function workingCopyOf (name: string): string {
  return createHash('sha256').update(name).digest('hex').slice(0, 16)
}

/**
 * Reads a whole stream as text.
 * @param stream - The stream.
 * @returns The text.
 */
async function textOf (stream: Readable | null): Promise<string | null> {
  if (stream === null) {
    return null
  }
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Writes a local file to upload.
 * @param name - The name of the file.
 * @param content - Its content.
 * @returns Its path.
 */
async function localFile (name: string, content: string): Promise<string> {
  const file = path.join(folder, name)
  await fs.writeFile(file, content)
  return file
}

/**
 * Lists the commit subjects of the remote, the newest first.
 * @returns The subjects.
 */
function remoteLog (): string[] {
  return execFileSync('git', ['--git-dir', remote, 'log', '--format=%s', 'main'], { encoding: 'utf8' }).trim().split('\n')
}

/**
 * Pushes a commit made in a clone of the test remote, the way someone else changes the repository.
 * @param change - Makes the change in the folder of the clone.
 * @param config - Options of git for the commit, such as `-c` settings.
 * @param branch - The branch of the remote receiving the commit.
 * @returns The commit.
 */
async function pushFromClone (change: (clone: string) => Promise<void>, config: string[] = [], branch = 'main'): Promise<string> {
  const clone = await fs.mkdtemp(path.join(folder, 'clone-'))
  execFileSync('git', ['clone', '-q', '--no-local', remote, clone], { stdio: 'ignore' })
  await change(clone)
  for (const args of [['add', '-A'], ['commit', '-q', '-m', 'change'], ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]]) {
    execFileSync('git', ['-C', clone, '-c', 'user.name=dev', '-c', 'user.email=dev@example.dev', ...config, ...args], { stdio: 'ignore' })
  }
  return execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}

/**
 * Makes the next push the remote receives be refused, the branch having moved meanwhile to a commit
 * someone else made.
 * @param commit - The commit the branch moves to.
 */
async function moveBranchOnNextPush (commit: string): Promise<void> {
  const moved = path.join(folder, 'moved')
  await fs.writeFile(path.join(remote, 'hooks', 'pre-receive'), `#!/bin/sh\n[ -e "${moved}" ] && exit 0\ntouch "${moved}"\nenv -u GIT_QUARANTINE_PATH git update-ref refs/heads/main ${commit}\nexit 1\n`, { mode: 0o755 })
}

/**
 * Tells whether the git of the machine is at least a version.
 * @param major - The major version.
 * @param minor - The minor version.
 * @returns True when it is that version or a later one.
 */
function gitAtLeast (major: number, minor: number): boolean {
  const [, foundMajor, foundMinor] = /(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' })) ?? []
  return Number(foundMajor) > major || (Number(foundMajor) === major && Number(foundMinor) >= minor)
}

/**
 * Reads a file of the main branch of the test remote, byte for byte.
 * @param file - The path of the file in the repository.
 * @returns Its mode and content.
 */
function remoteFile (file: string): { mode: string, content: Buffer } {
  const [mode] = execFileSync('git', ['--git-dir', remote, 'ls-tree', 'main', '--', file], { encoding: 'utf8' }).split(' ')
  return { mode, content: execFileSync('git', ['--git-dir', remote, 'cat-file', 'blob', `main:${file}`]) }
}

/**
 * Makes every commit wait for its signature, the way a signing program waits for the developer.
 * @param seconds - How long the signature takes.
 * @returns Waits until a commit waits for its signature.
 */
async function slowSigner (seconds: number): Promise<() => Promise<void>> {
  const signer = path.join(folder, 'signer')
  const signing = path.join(folder, 'signing')
  await fs.writeFile(signer, `#!/bin/sh\ntouch "${signing}"\nsleep ${seconds}\nexit 1\n`, { mode: 0o755 })
  await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, `[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${signer}\n`)
  return async () => vi.waitFor(async () => fs.access(signing), { timeout: GIT_TEST_MS / 2 })
}

beforeEach(async () => {
  folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'devtool-git-')))
  remote = path.join(folder, 'remote.git')
  globalConfig = process.env.GIT_CONFIG_GLOBAL
  process.env.GIT_CONFIG_GLOBAL = path.join(folder, 'gitconfig')
  await fs.writeFile(process.env.GIT_CONFIG_GLOBAL, '')
  execFileSync('git', ['init', '-q', '--bare', '--initial-branch=main', remote])
})

afterEach(async () => {
  if (globalConfig === undefined) {
    delete process.env.GIT_CONFIG_GLOBAL
  } else {
    process.env.GIT_CONFIG_GLOBAL = globalConfig
  }
  await fs.rm(folder, { recursive: true, force: true })
})

describe.skipIf(!hasGit)('git backend', { timeout: GIT_TEST_MS }, () => {
  it('lists nothing in an empty repository, then pushes the first file into it', async () => {
    const backend = backendOf('team')
    expect(await backend.list()).toEqual([])
    expect(await backend.download('api/config.yml')).toBeNull()

    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const [file] = (await backend.list())!
    expect(file).toMatchObject({ path: 'api/config.yml', size: 11 })
    expect(file.version).toMatch(/^[0-9a-f]{40}$/)
    expect(file.updatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000)
    expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 3000\n')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
  })

  it('commits and pushes nothing for an upload cancelled before it starts', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const cancel = new AbortController()
    cancel.abort(new Error('cancelled'))

    await expect(backend.upload('api/config.yml', await localFile('b', 'port: 4000\n'), 'application/yaml', { signal: cancel.signal })).rejects.toThrow('cancelled')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
    expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('cancels an upload waiting behind a listing whose remote does not answer, then stops that listing', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '[remote "origin"]\n\tuploadpack = sh -c \'sleep 30\'\n')
    const listing = new AbortController()
    const listed = backend.list(listing.signal)
    const cancel = new AbortController()
    setTimeout(() => cancel.abort(new Error('cancelled')), 200)

    await expect(backend.upload('api/config.yml', await localFile('b', 'port: 4000\n'), 'application/yaml', { signal: cancel.signal })).rejects.toThrow('cancelled')
    listing.abort(new Error('abandoned'))
    await expect(listed).rejects.toThrow()
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
    expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('bounds its exchanges itself, keeps a working copy per name, any name, and waits for another process using it', async () => {
    const backend = backendOf('équipe env')
    expect(backend.boundsItself).toBe(true)
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await backendOf('Équipe env').list()
    expect(workingCopyOf('équipe env')).not.toBe(workingCopyOf('Équipe env'))
    for (const name of ['équipe env', 'Équipe env']) {
      expect((await fs.stat(path.join(folder, `cache-${name}`, 'environment', 'git', workingCopyOf(name), 'HEAD'))).isFile()).toBe(true)
    }

    const lock = path.join(folder, 'cache-équipe env', 'environment', 'git', `${workingCopyOf('équipe env')}.lock`)
    await fs.writeFile(lock, String(process.ppid))
    let listed = false
    const listing = backend.list().then(files => {
      listed = true
      return files
    })
    await delay(300)
    expect(listed).toBe(false)
    await fs.rm(lock)
    expect((await listing)?.map(file => file.path)).toEqual(['api/config.yml'])
  })

  it('cancels a commit waiting for the developer', async () => {
    const signing = await slowSigner(30)
    const cancel = new AbortController()
    const upload = backendOf('team').upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml', { signal: cancel.signal })
    await signing()
    const started = Date.now()
    cancel.abort(new Error('cancelled'))

    await expect(upload).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(5000)
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')
  })

  it('settles a cancelled operation only once git exited', async () => {
    const bin = path.join(folder, 'bin')
    const exited = path.join(folder, 'exited')
    await fs.mkdir(bin)
    await fs.writeFile(path.join(bin, 'git'), `#!/bin/sh\n"${execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()}" "$@" &\npid=$!\ntrap 'kill $pid; wait $pid; sleep 1; touch "${exited}"; exit 143' TERM\nwait $pid\n`, { mode: 0o755 })
    const signing = await slowSigner(5)
    const original = process.env.PATH
    process.env.PATH = `${bin}:${original}`
    const cancel = new AbortController()
    try {
      const upload = backendOf('team').upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml', { signal: cancel.signal })
      await signing()
      cancel.abort(new Error('cancelled'))
      await expect(upload).rejects.toThrow()
      await expect(fs.access(exited)).resolves.toBeUndefined()
    } finally {
      process.env.PATH = original
      await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')
    }
  })

  it('cancels a push whose remote check does not end, telling that the remote may take it still', async () => {
    const hook = path.join(remote, 'hooks', 'pre-receive')
    const checking = path.join(folder, 'checking')
    await fs.writeFile(hook, `#!/bin/sh\ntouch "${checking}"\nsleep 10\n`, { mode: 0o755 })
    const cancel = new AbortController()
    const upload = backendOf('team').upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml', { signal: cancel.signal })
    await vi.waitFor(async () => fs.access(checking), { timeout: GIT_TEST_MS / 2 })
    const started = Date.now()
    cancel.abort(new Error('cancelled'))

    await expect(upload).rejects.toThrow(PossiblyStoredError)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('ends an operation shortly after git exited, whatever the programs git started still hold', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, `[remote "origin"]\n\tuploadpack = sh -c 'sleep 8 >/dev/null & exec git-upload-pack "$@"' upload-pack\n`)
    const started = Date.now()

    expect((await backend.list())?.map(file => file.path)).toEqual(['api/config.yml'])
    expect(Date.now() - started).toBeLessThan(5000)
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')
  })

  it('never runs the hooks of the developer in its working copy', async () => {
    const hooks = path.join(folder, 'hooks')
    const ran = path.join(folder, 'ran')
    await fs.mkdir(hooks)
    await fs.writeFile(path.join(hooks, 'pre-commit'), `#!/bin/sh\ntouch "${ran}"\nexit 1\n`, { mode: 0o755 })
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, `[core]\n\thooksPath = ${hooks}\n`)

    await backendOf('team').upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
    await expect(fs.access(ran)).rejects.toThrow()
  })

  it('never publishes a file of a first commit that was cancelled with the next upload', async () => {
    const signing = await slowSigner(3)
    const backend = backendOf('team')
    const cancel = new AbortController()
    const upload = backend.upload('api/cancelled.yml', await localFile('a', 'cancelled: true\n'), 'application/yaml', { signal: cancel.signal })
    await signing()
    cancel.abort(new Error('cancelled'))
    await expect(upload).rejects.toThrow()

    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')
    await backend.upload('api/config.yml', await localFile('b', 'port: 3000\n'), 'application/yaml')
    expect(execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim()).toBe('api/config.yml')
  })

  it('never publishes a first push that failed with the next upload', async () => {
    const hook = path.join(remote, 'hooks', 'pre-receive')
    await fs.writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const backend = backendOf('team')
    await expect(backend.upload('api/refused.yml', await localFile('a', 'refused: true\n'), 'application/yaml')).rejects.toThrow()

    await fs.rm(hook)
    await backend.upload('api/config.yml', await localFile('b', 'port: 3000\n'), 'application/yaml')
    expect(execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim()).toBe('api/config.yml')
  })

  it.each(['in the middle of a conflicting rebase', 'without its remote'])('replaces a working copy of an earlier devtool left %s', async state => {
    const first = backendOf('first')
    await first.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const copy = path.join(folder, 'cache-second', 'environment', 'git', workingCopyOf('second'))
    const run = (args: string[]): void => {
      execFileSync('git', ['-C', copy, '-c', 'user.name=dev', '-c', 'user.email=dev@localhost', ...args], { stdio: 'ignore' })
    }
    await fs.mkdir(copy, { recursive: true })
    run(['init', '-q'])
    if (state === 'in the middle of a conflicting rebase') {
      run(['remote', 'add', 'origin', remote])
      run(['fetch', '-q', 'origin', 'main'])
      run(['checkout', '-q', '-b', 'main', 'origin/main'])
      await first.upload('api/config.yml', await localFile('b', 'port: 4000\n'), 'application/yaml')
      await fs.writeFile(path.join(copy, 'api', 'config.yml'), 'port: 5000\n')
      run(['commit', '-qam', 'local change'])
      run(['fetch', '-q', 'origin', 'main'])
      expect(() => {
        run(['rebase', 'origin/main'])
      }).toThrow()
    }

    const second = backendOf('second')
    expect(await textOf(await second.download('api/config.yml'))).toBe(state === 'without its remote' ? 'port: 3000\n' : 'port: 4000\n')
    await second.upload('api/config.yml', await localFile('c', 'port: 6000\n'), 'application/yaml')
    expect(await textOf(await first.download('api/config.yml'))).toBe('port: 6000\n')
  })

  it('runs one operation at a time on a working copy two backends of the process share', async () => {
    const one = backendOf('team')
    const other = backendOf('team')
    await one.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')

    await Promise.all(Array.from({ length: 4 }, async (_, index) => Promise.all([
      one.upload(`api/file-${index}.yml`, await localFile(`f${index}`, `value: ${index}\n`), 'application/yaml'),
      other.list()
    ])))
    expect((await other.list())?.map(file => file.path).sort()).toEqual(['api/config.yml', 'api/file-0.yml', 'api/file-1.yml', 'api/file-2.yml', 'api/file-3.yml'])
  })

  it('changes the version of an updated file only, and commits nothing for an unchanged one', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'one'), 'application/yaml')
    await backend.upload('web/config.yml', await localFile('b', 'web'), 'application/yaml')
    const before = new Map((await backend.list())!.map(file => [file.path, file.version]))

    await backend.upload('api/config.yml', await localFile('c', 'two'), 'application/yaml')
    await backend.upload('web/config.yml', await localFile('d', 'web'), 'application/yaml')
    const after = new Map((await backend.list())!.map(file => [file.path, file.version]))
    expect(after.get('api/config.yml')).not.toBe(before.get('api/config.yml'))
    expect(after.get('web/config.yml')).toBe(before.get('web/config.yml'))
    expect(remoteLog()).toHaveLength(3)
  })

  it('versions each file by the last commit of the branch changing it, whatever the history and the settings of git', async () => {
    const key = path.join(folder, 'signing-key')
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key])
    const signing = gitAtLeast(2, 34) ? `[gpg]\n\tformat = ssh\n[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = ${key}\n` : ''
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, `[user]\n\tname = dev\n\temail = dev@example.dev\n${signing}[log]\n\tshowSignature = true\n\tshowRoot = false\n[i18n]\n\tlogOutputEncoding = UTF-16\n`)
    const backend = backendOf('team')
    await backend.upload('@@devtool-commit@@odd', await localFile('a', 'odd'), 'application/yaml')
    await backend.upload('plain.yml', await localFile('b', 'plain'), 'application/yaml')
    await backend.upload('kept.yml', await localFile('c', 'kept'), 'application/yaml')

    const clone = path.join(folder, 'clone')
    const inClone = (args: string[], env: Record<string, string> = {}): string => execFileSync('git', ['-c', 'i18n.logOutputEncoding=UTF-8', '-C', clone, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }).trim()
    execFileSync('git', ['clone', '-q', '--no-local', remote, clone])
    inClone(['checkout', '-q', '-b', 'side'])
    await fs.writeFile(path.join(clone, 'side.yml'), 'side')
    await fs.writeFile(path.join(clone, 'kept.yml'), 'changed on the side, left out by the merge')
    inClone(['add', 'side.yml', 'kept.yml'])
    inClone(['commit', '-q', '-m', 'side'], { GIT_COMMITTER_DATE: '2090-01-01T00:00:00Z' })
    inClone(['checkout', '-q', 'main'])
    inClone(['merge', '-q', '--no-ff', '--no-commit', 'side'])
    await fs.writeFile(path.join(clone, 'plain.yml'), 'changed by the merge')
    inClone(['checkout', 'HEAD', '--', 'kept.yml'])
    inClone(['add', 'plain.yml'])
    inClone(['commit', '-q', '-m', 'merge side'])
    inClone(['push', '-q', 'origin', 'main'])
    const lastChange = (file: string): string => inClone(['log', '--no-show-signature', '--format=%H', '-1', 'HEAD~1', '--', file])
    const merge = inClone(['rev-parse', 'HEAD'])

    const files = (await backend.list())!
    expect(Object.fromEntries(files.map(file => [file.path, file.version]))).toEqual({ '@@devtool-commit@@odd': lastChange('@@devtool-commit@@odd'), 'kept.yml': lastChange('kept.yml'), 'plain.yml': merge, 'side.yml': merge })
    expect(files.every(file => file.updatedAt.getTime() > 0 && file.updatedAt.getFullYear() < 2090)).toBe(true)
  })

  it('takes paths for themselves whatever the pathspec settings of the environment', async () => {
    const backend = backendOf('team')
    await backend.upload('a.yml', await localFile('a', 'a'), 'application/yaml')
    for (const variable of ['GIT_GLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS']) {
      vi.stubEnv(variable, '1')
      try {
        await backend.upload('[ad].yml', await localFile('b', variable), 'application/yaml')
        expect((await backend.list())!.map(file => file.path).sort()).toEqual(['[ad].yml', 'a.yml'])
        await backend.remove('[ad].yml')
        expect((await backend.list())!.map(file => file.path)).toEqual(['a.yml'])
      } finally {
        vi.unstubAllEnvs()
      }
    }
  })

  it('works on its own working copy whatever repository the environment points git at', async () => {
    const project = path.join(folder, 'project')
    const index = path.join(folder, 'foreign-index')
    execFileSync('git', ['init', '-q', project])
    const backend = backendOf('team')
    vi.stubEnv('GIT_DIR', path.join(project, '.git'))
    vi.stubEnv('GIT_WORK_TREE', project)
    vi.stubEnv('GIT_INDEX_FILE', index)
    vi.stubEnv('GIT_NAMESPACE', 'elsewhere')
    try {
      await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
      await backend.upload('keep.yml', await localFile('b', 'keep'), 'application/yaml')
      await backend.remove('keep.yml')
      expect((await backend.list())!.map(file => file.path)).toEqual(['api/config.yml'])
      expect(await textOf(await backend.download('api/config.yml'))).toBe('port: 3000\n')
    } finally {
      vi.unstubAllEnvs()
    }
    expect(remoteLog()).toEqual(['devtool: remove keep.yml', 'devtool: push keep.yml', 'devtool: push api/config.yml'])
    expect(execFileSync('git', ['-C', project, 'remote'], { encoding: 'utf8' })).toBe('')
    await expect(fs.access(index)).rejects.toThrow()
  })

  it('names the backend and the command when git cannot run', async () => {
    const backend = backendOf('team')
    vi.stubEnv('PATH', path.join(folder, 'no-git-here'))
    try {
      await expect(backend.list()).rejects.toThrow(/^git clone -q --bare .* failed for team: /)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('stores and gives back the exact bytes of a file, whatever the line ending settings of git and of the repository', async () => {
    await pushFromClone(async clone => fs.writeFile(path.join(clone, '.gitattributes'), '* text eol=crlf\n'))
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '[core]\n\tautocrlf = true\n')
    const backend = backendOf('team')
    for (const [file, content] of [['unix.yml', 'a: 1\nb: 2\n'], ['windows.yml', 'a: 1\r\nb: 2\r\n']]) {
      await backend.upload(file, await localFile(file, content), 'application/yaml')
      expect(remoteFile(file).content.toString()).toBe(content)
      expect(await textOf(await backendOf('other').download(file))).toBe(content)
    }
    expect((await backend.list())!.filter(file => file.path.endsWith('.yml')).map(file => [file.path, file.size])).toEqual([['unix.yml', 10], ['windows.yml', 12]])
  })

  it('never follows a link of the repository, and replaces it with the file pushed', async () => {
    const outside = path.join(folder, 'outside.yml')
    await fs.writeFile(outside, 'secret: true\n')
    await pushFromClone(async clone => fs.symlink(outside, path.join(clone, 'env.yml')))
    const backend = backendOf('team')
    expect((await backend.list())!.map(file => file.path)).toEqual([])
    expect(await backend.download('env.yml')).toBeNull()

    await backend.upload('env.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    expect(await fs.readFile(outside, 'utf8')).toBe('secret: true\n')
    expect(remoteFile('env.yml')).toEqual({ mode: '100644', content: Buffer.from('port: 3000\n') })
    expect((await backend.list())!.map(file => file.path)).toEqual(['env.yml'])
  })

  it('refuses a path into the metadata of the repository, and still works after', async () => {
    for (const [settings, file] of [[{}, '.git/config'], [{}, 'api/.git/config'], [{ path: '.git' }, 'config']] as const) {
      await expect(backendOf('team', settings).upload(file, await localFile('a', '[core]\n\tbare = true\n'), 'application/yaml')).rejects.toThrow('Invalid path')
    }
    await backendOf('team').upload('api/config.yml', await localFile('b', 'port: 3000\n'), 'application/yaml')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
    expect(await textOf(await backendOf('team').download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('stores, lists, reads and removes files the ignore rules of the repository or of the developer name', async () => {
    await pushFromClone(async clone => fs.writeFile(path.join(clone, '.gitignore'), '*.env\n'))
    const excludes = path.join(folder, 'excludes')
    await fs.writeFile(excludes, '*.secret\n')
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, `[core]\n\texcludesFile = ${excludes}\n`)
    const backend = backendOf('team')
    await backend.upload('api/.env', await localFile('a', 'TOKEN=1\n'), 'text/plain')
    await backend.upload('db.secret', await localFile('b', 'key'), 'text/plain')
    expect((await backend.list())!.map(file => file.path).sort()).toEqual(['.gitignore', 'api/.env', 'db.secret'])
    expect(await textOf(await backendOf('other').download('api/.env'))).toBe('TOKEN=1\n')

    await backend.remove('api/.env')
    expect(await backend.download('api/.env')).toBeNull()
    expect((await backend.list())!.map(file => file.path).sort()).toEqual(['.gitignore', 'db.secret'])
  })

  it('works with a remote whose object format is not the default of git', async () => {
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '[init]\n\tdefaultObjectFormat = sha256\n')
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    expect((await backend.list())!.map(file => file.path)).toEqual(['api/config.yml'])
    expect(await textOf(await backendOf('other').download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('lists and reads files whose names others committed in another Unicode form', async () => {
    const name = 'café'.normalize('NFD')
    await pushFromClone(async clone => {
      await fs.mkdir(path.join(clone, name))
      await fs.writeFile(path.join(clone, name, 'config.yml'), 'port: 3000\n')
    }, ['-c', 'core.precomposeUnicode=false'])
    const backend = backendOf('team')
    expect((await backend.list())!.map(file => file.path)).toEqual([`${name}/config.yml`])
    expect(await textOf(await backend.download(`${name}/config.yml`))).toBe('port: 3000\n')
  })

  it('pushes no removal when the branch was deleted while its first push was refused', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const refused = path.join(folder, 'refused')
    await fs.writeFile(path.join(remote, 'hooks', 'pre-receive'), `#!/bin/sh\n[ -e "${refused}" ] && exit 0\ntouch "${refused}"\nenv -u GIT_QUARANTINE_PATH git update-ref -d refs/heads/main\nexit 1\n`, { mode: 0o755 })

    await backend.remove('api/config.yml')
    expect(execFileSync('git', ['--git-dir', remote, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' })).toBe('')
    expect(await backend.list()).toEqual([])
  })

  it.each([
    { action: 'upload', theirs: 'port: 4000\n', refused: true, remote: 'port: 4000\n', last: 'change' },
    { action: 'upload', theirs: 'port: 5000\n', refused: false, remote: 'port: 5000\n', last: 'change' },
    { action: 'upload', theirs: 'other file', refused: false, remote: 'port: 5000\n', last: 'devtool: push api/config.yml' },
    { action: 'remove', theirs: 'port: 4000\n', refused: true, remote: 'port: 4000\n', last: 'change' },
    { action: 'remove', theirs: null, refused: false, remote: null, last: 'change' }
  ])('pushes its $action again only when the push refused left the file as it was, $theirs pushed meanwhile', async ({ action, theirs, refused, remote: expected, last }) => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await moveBranchOnNextPush(await pushFromClone(async clone => {
      if (theirs === null) {
        await fs.rm(path.join(clone, 'api', 'config.yml'))
      } else {
        await fs.writeFile(path.join(clone, theirs === 'other file' ? 'other.yml' : 'api/config.yml'), theirs)
      }
    }, [], 'elsewhere'))

    const pushed = action === 'upload' ? backend.upload('api/config.yml', await localFile('b', 'port: 5000\n'), 'application/yaml') : backend.remove('api/config.yml')
    if (refused) {
      await expect(pushed).rejects.toThrow('api/config.yml changed in team meanwhile')
    } else {
      await pushed
    }
    expect(expected === null ? null : remoteFile('api/config.yml').content.toString()).toBe(expected)
    expect(remoteLog()[0]).toBe(last)
  })

  it('keeps the mode of an executable file it pushes again', async () => {
    await pushFromClone(async clone => fs.writeFile(path.join(clone, 'run.sh'), 'echo one\n', { mode: 0o755 }))
    const backend = backendOf('team')
    await backend.upload('run.sh', await localFile('a', 'echo one\n'), 'text/plain')
    expect(remoteLog()).toEqual(['change'])
    await backend.upload('run.sh', await localFile('b', 'echo two\n'), 'text/plain')
    expect(remoteFile('run.sh')).toEqual({ mode: '100755', content: Buffer.from('echo two\n') })
  })

  it('reads a relative address of a repository from the folder of the configuration', async () => {
    await backendOf('team', { url: path.basename(remote) }).upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    expect(remoteLog()).toEqual(['devtool: push api/config.yml'])
    expect(await textOf(await backendOf('team', { url: path.basename(remote) }).download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('reads a repository of this machine through git, never copying the files of its object folder', async () => {
    await backendOf('team').upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await fs.symlink(path.join(folder, 'missing'), path.join(remote, 'objects', 'stray-link'))
    expect(await textOf(await backendOf('other').download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('lists its files whatever the diff order file of the developer', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '[diff]\n\torderFile = missing-order-file\n')
    expect((await backend.list())!.map(file => file.path)).toEqual(['api/config.yml'])
  })

  it('stops the local reading of a listing it abandons', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const bin = path.join(folder, 'bin')
    const logging = path.join(folder, 'logging')
    await fs.mkdir(bin)
    await fs.writeFile(path.join(bin, 'git'), `#!/bin/sh\nfor arg in "$@"; do [ "$arg" = log ] && touch "${logging}" && sleep 30; done\nexec "${execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()}" "$@"\n`, { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
    try {
      const listing = new AbortController()
      const listed = backend.list(listing.signal)
      await vi.waitFor(async () => fs.access(logging), { timeout: GIT_TEST_MS / 2 })
      const started = Date.now()
      listing.abort(new Error('abandoned'))
      await expect(listed).rejects.toThrow()
      expect(Date.now() - started).toBeLessThan(5000)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses a run of git whose error output grows without bound, though git succeeds', async () => {
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const bin = path.join(folder, 'bin')
    await fs.mkdir(bin)
    await fs.writeFile(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" ls-remote "*) head -c 70000000 /dev/zero >&2; exit 0;; esac\nexec "${execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()}" "$@"\n`, { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
    try {
      await expect(backend.list()).rejects.toThrow('git wrote more than')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves out a file whose name is not text rather than reading another file for it', async () => {
    await backendOf('team').upload('keep.yml', await localFile('a', 'keep'), 'application/yaml')
    const copy = path.join(folder, 'raw.git')
    const index = path.join(folder, 'raw-index')
    const run = (args: string[], input?: Buffer | string): string => execFileSync('git', ['--git-dir', copy, '-c', 'user.name=dev', '-c', 'user.email=dev@example.dev', ...args], { input, encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: index } }).trim()
    execFileSync('git', ['clone', '-q', '--bare', '--no-local', remote, copy])
    const raw = run(['hash-object', '-w', '--stdin'], 'raw name')
    const text = run(['hash-object', '-w', '--stdin'], 'text name')
    const lookalike = `caf${String.fromCodePoint(0xfffd)}.yml`
    run(['read-tree', 'main'])
    run(['update-index', '-z', '--index-info'], Buffer.concat([Buffer.from(`100644 ${raw}\tcaf`), Buffer.from([0xe9]), Buffer.from(`.yml\x00100644 ${text}\t${lookalike}\x00`)]))
    run(['push', '-q', 'origin', `${run(['commit-tree', run(['write-tree']), '-p', 'main', '-m', 'raw names'])}:refs/heads/main`])

    const backend = backendOf('team')
    expect((await backend.list())!.map(file => file.path).sort()).toEqual([lookalike, 'keep.yml'])
    expect(await textOf(await backend.download(lookalike))).toBe('text name')
  })

  it.skipIf(!hasGit || !gitAtLeast(2, 41))('pushes the first file into an empty repository whose object format is not the default of git', async () => {
    await fs.rm(remote, { recursive: true })
    execFileSync('git', ['init', '-q', '--bare', '--object-format=sha256', '--initial-branch=main', remote])
    const backend = backendOf('team')
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    expect((await backend.list())!.map(file => file.version.length)).toEqual([64])
    expect(await textOf(await backendOf('other').download('api/config.yml'))).toBe('port: 3000\n')
  })

  it('removes a file, a missing one counting as removed', async () => {
    const backend = backendOf('team')
    await backend.upload('team files/db dump.gz', await localFile('a', 'dump'), 'application/gzip')
    await backend.upload('keep.yml', await localFile('b', 'keep'), 'application/yaml')
    await backend.remove('team files/db dump.gz')
    await backend.remove('team files/db dump.gz')
    expect((await backend.list())!.map(file => file.path)).toEqual(['keep.yml'])
    expect(await backend.download('team files/db dump.gz')).toBeNull()
    expect(remoteLog()[0]).toBe('devtool: remove team files/db dump.gz')
  })

  it('keeps the files under its folder of the repository', async () => {
    const backend = backendOf('team', { path: '/environment/' })
    await backend.upload('api/config.yml', await localFile('a', 'x'), 'application/yaml')
    expect((await backend.list())!.map(file => file.path)).toEqual(['api/config.yml'])
    expect(execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim()).toBe('environment/api/config.yml')
    expect(await backendOf('other').list().then(files => files!.map(file => file.path))).toEqual(['environment/api/config.yml'])
  })

  it.each([
    { spelling: undefined, folder: '' },
    { spelling: '.', folder: '' },
    { spelling: './', folder: '' },
    { spelling: '/', folder: '' },
    { spelling: 'sub/../', folder: '' },
    { spelling: 'sub/', folder: 'sub/' },
    { spelling: './sub', folder: 'sub/' },
    { spelling: 'sub//deep/./', folder: 'sub/deep/' }
  ])('lists, reads, pushes and removes its files with the folder written $spelling', async ({ spelling, folder: stored }) => {
    const backend = backendOf('team', spelling === undefined ? {} : { path: spelling })
    await backend.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    await backend.upload('keep.yml', await localFile('b', 'keep'), 'application/yaml')
    expect(execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).trim().split('\n')).toEqual([`${stored}api/config.yml`, `${stored}keep.yml`])
    expect((await backend.list())!.map(file => file.path)).toEqual(['api/config.yml', 'keep.yml'])
    expect(await textOf(await backendOf('other', spelling === undefined ? {} : { path: spelling }).download('api/config.yml'))).toBe('port: 3000\n')

    await backend.remove('api/config.yml')
    expect((await backend.list())!.map(file => file.path)).toEqual(['keep.yml'])
  })

  it('lists the files of a folder whatever the Unicode form of its name, each with the commit that last changed it', async () => {
    const backend = backendOf('team', { path: 'café'.normalize('NFD') })
    await backend.upload('api/config.yml', await localFile('a', 'x'), 'application/yaml')
    await backend.upload('k"ey.yml', await localFile('b', 'y'), 'application/yaml')
    await backend.upload('back\\slash.yml', await localFile('c', 'z'), 'application/yaml')
    const files = (await backend.list())!
    expect(files.map(file => file.path).sort()).toEqual(['api/config.yml', 'back\\slash.yml', 'k"ey.yml'])
    expect(new Set(files.map(file => file.version)).size).toBe(3)
    expect(files.every(file => /^[0-9a-f]{40}$/.test(file.version) && file.updatedAt.getTime() > 0)).toBe(true)
  })

  it('refuses a folder leaving the repository', () => {
    for (const spelling of ['..', '../outside', 'sub/../../outside', '/../outside', '/sub/../../outside']) {
      expect(git.readOptions({ url: remote, path: spelling }, { type: 'git', slug: 'team', default: true, encryption: null, groups: { pull: null, push: null } }, 'environment.backends.team')).toEqual({ options: null, problems: [{ setting: 'environment.backends.team.path', message: 'must be a folder inside the repository' }] })
    }
  })

  it('takes the characters of a path for themselves, never for a pattern of other files', async () => {
    const backend = backendOf('team')
    for (const name of ['a.yml', 'd.yml', 'xa.yml', 'a,b.yml', '[ad].yml', 'x*.yml']) {
      await backend.upload(name, await localFile('a', name), 'application/yaml')
    }
    await backend.upload('[ad].yml', await localFile('b', 'changed'), 'application/yaml')
    await backend.remove('x*.yml')
    await backend.remove('[ad].yml')
    expect((await backend.list())!.map(file => file.path).sort()).toEqual(['a,b.yml', 'a.yml', 'd.yml', 'xa.yml'])
    expect(await textOf(await backend.download('a,b.yml'))).toBe('a,b.yml')
    expect(remoteLog().slice(0, 3)).toEqual(['devtool: remove [ad].yml', 'devtool: remove x*.yml', 'devtool: push [ad].yml'])
  })

  it('syncs again once an upload was cancelled with its file staged, though the remote changed that file', async () => {
    const first = backendOf('first')
    await first.upload('api/config.yml', await localFile('a', 'port: 3000\n'), 'application/yaml')
    const signing = await slowSigner(30)
    const cancel = new AbortController()
    const cancelled = first.upload('api/config.yml', await localFile('b', 'port: 4000\n'), 'application/yaml', { signal: cancel.signal })
    await signing()
    cancel.abort(new Error('cancelled'))
    await expect(cancelled).rejects.toThrow()
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL!, '')

    await backendOf('second').upload('api/config.yml', await localFile('c', 'port: 5000\n'), 'application/yaml')
    expect(await textOf(await first.download('api/config.yml'))).toBe('port: 5000\n')
  })

  it('sees what another working copy pushed, and pushes over it', async () => {
    const first = backendOf('first')
    const second = backendOf('second')
    await first.upload('api/config.yml', await localFile('a', 'from first'), 'application/yaml')
    expect(await textOf(await second.download('api/config.yml'))).toBe('from first')

    await second.upload('web/config.yml', await localFile('b', 'from second'), 'application/yaml')
    await first.upload('api/config.yml', await localFile('c', 'first again'), 'application/yaml')
    expect((await second.list())!.map(file => file.path).sort()).toEqual(['api/config.yml', 'web/config.yml'])
    expect(await textOf(await second.download('api/config.yml'))).toBe('first again')
  })

  it('refuses a path leaving its folder', async () => {
    await expect(backendOf('team').upload('../outside.yml', await localFile('a', 'x'), 'application/yaml')).rejects.toThrow('leaves the folder of the repository')
  })

  it('reports the bytes git writes to the remote and the bytes read back, against the size of the file', async () => {
    const backend = backendOf('team')
    const content = progressContent()
    const file = path.join(folder, 'db.gz')
    await fs.writeFile(file, content)

    const sent = progressRecorder()
    await backend.upload('api/db.gz', file, 'application/gzip', { onProgress: sent.onProgress })
    expect(sent.reports.length).toBeGreaterThan(0)
    expect(sent.reports.every(([done, total]) => done > 0 && total === content.length)).toBe(true)

    const received = progressRecorder()
    const chunks: Buffer[] = []
    for await (const chunk of await backendOf('other').download('api/db.gz', { onProgress: received.onProgress }) ?? []) {
      chunks.push(chunk as Buffer)
    }
    expect(Buffer.concat(chunks).equals(content)).toBe(true)
    expectCompleteProgress(received.reports, content.length)
  })
})

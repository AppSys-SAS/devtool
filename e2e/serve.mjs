import { execFileSync, spawn } from 'node:child_process'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const folder = process.env.E2E_FOLDER
const devtool = process.env.E2E_DEVTOOL ?? path.join(root, '..', 'apps', 'cli', 'dist', 'lib', 'index.js')

if (!folder) {
  throw new Error('E2E_FOLDER names the folder of the instance under test')
}

await rm(folder, { recursive: true, force: true })
await cp(path.join(root, 'fixtures'), folder, { recursive: true })

const repository = path.join(folder, 'workspace', 'repo')
const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (...args) => execFileSync('git', args, { cwd: repository, stdio: 'ignore', env: gitEnv })
await mkdir(path.join(repository, 'shop'), { recursive: true })
await writeFile(path.join(repository, 'shop', 'README.md'), '# Shop\n')
await mkdir(path.join(repository, 'client'), { recursive: true })
await writeFile(path.join(repository, 'client', 'README.md'), '# Client\n')
await writeFile(path.join(repository, '.gitignore'), '.env\n.worktrees/\n')
git('init', '-q', '-b', 'main')
git('add', '.')
git('-c', 'user.name=E2E', '-c', 'user.email=e2e@example.dev', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init')
await writeFile(path.join(repository, 'shop', '.env'), 'SECRET=local\n')
git('worktree', 'add', '-q', path.join(repository, '.worktrees', 'feature-login'), '-b', 'feat/login')

const workspace = path.join(folder, 'workspace')
const gitConfig = path.join(folder, 'gitconfig')
await writeFile(gitConfig, '[user]\n\tname = E2E\n\temail = e2e@example.dev\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n')
const identityEnv = { ...gitEnv, GIT_CONFIG_GLOBAL: gitConfig }
const run = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore', env: identityEnv })
const tools = path.join(workspace, 'tools')
run(workspace, 'init', '-q', '--bare', 'tools-remote.git')
await mkdir(tools)
run(tools, 'init', '-q')
run(tools, 'remote', 'add', 'origin', path.join(workspace, 'tools-remote.git'))
await writeFile(path.join(tools, 'notes.txt'), 'one\n')
run(tools, 'add', '.')
run(tools, 'commit', '-q', '-m', 'init')
run(tools, 'switch', '-q', '-c', 'side')
await writeFile(path.join(tools, 'side.txt'), 'side\n')
run(tools, 'add', '.')
run(tools, 'commit', '-q', '-m', 'feat: side work')
run(tools, 'switch', '-q', 'main')
run(tools, 'merge', '-q', '--no-ff', '-m', 'Merge branch side', 'side')
run(tools, 'push', '-q', '-u', 'origin', 'main')
run(tools, 'switch', '-q', '-c', 'other')
await writeFile(path.join(tools, 'notes.txt'), 'other\n')
run(tools, 'commit', '-q', '-am', 'feat: other notes')
run(tools, 'switch', '-q', 'main')
await writeFile(path.join(tools, 'outgoing.txt'), 'outgoing\n')
run(tools, 'add', '.')
run(tools, 'commit', '-q', '-m', 'feat: outgoing change')
await cp(tools, path.join(folder, 'seed', 'tools'), { recursive: true })
await cp(path.join(workspace, 'tools-remote.git'), path.join(folder, 'seed', 'tools-remote.git'), { recursive: true })
const archive = path.join(workspace, 'archive')
await mkdir(archive)
run(archive, 'init', '-q')
await writeFile(path.join(archive, 'old.txt'), 'old\n')
run(archive, 'add', '.')
run(archive, 'commit', '-q', '-m', 'old')

const server = spawn(
  process.execPath,
  [devtool, '--config-folder', path.join(folder, 'devtool'), 'server'],
  { stdio: 'inherit', env: { ...process.env, XDG_STATE_HOME: path.join(folder, 'state'), GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' } }
)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal))
}

server.on('exit', code => {
  process.exit(code ?? 0)
})

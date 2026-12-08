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

const server = spawn(
  process.execPath,
  [devtool, '--config-folder', path.join(folder, 'devtool'), 'server'],
  { stdio: 'inherit', env: { ...process.env, XDG_STATE_HOME: path.join(folder, 'state') } }
)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal))
}

server.on('exit', code => {
  process.exit(code ?? 0)
})

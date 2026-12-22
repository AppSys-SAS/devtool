// Runs the demo for `pnpm screenshots`: a fresh copy of docs/examples/demo in /tmp/devtool-demo, its
// containers and the devtool built in this repository. Every copy of the demo shares the same containers
// (project devtool-example), which this one starts from scratch: any other copy loses their data.
import { spawn, spawnSync } from 'node:child_process'
import { appendFile, cp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isRuntimeFile } from '../../docs/.vitepress/example-runtime-files.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const source = path.join(root, 'docs', 'examples', 'demo')
const demo = path.join(await realpath('/tmp'), 'devtool-demo')
const data = path.join(demo, 'data')
const devtool = path.join(root, 'apps', 'cli', 'dist', 'lib', 'index.js')
const env = { ...process.env, NODE_EXTRA_CA_CERTS: path.join(data, 'certs', 'ca.crt'), GIT_CONFIG_GLOBAL: path.join(data, 'gitconfig') }
const compose = ['compose', '-p', 'devtool-example', '-f', path.join(demo, 'tools', 'stack', 'docker-compose.yml')]
const SHARED_BY_THE_TEAM = ['api/.env', 'blog/db.gz', 'blog/db.sql.gz', 'catalog/db.gz', 'uploads/uploads.tar.gz', 'cache/redis.gz']

/** @type {import('node:child_process').ChildProcess | null} */
let server = null
let containersTouched = false

/**
 * Runs a command in the demo to its end, failing when it fails.
 * @param {string} command - The program.
 * @param {string[]} args - Its arguments.
 */
function run (command, args) {
  const result = spawnSync(command, args, { cwd: demo, env, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
  }
}

/**
 * Stops the containers of the demo, keeping their data, when this process started them, then ends
 * this process.
 * @param {number} code - Exit code of this process.
 */
function stopContainers (code) {
  if (containersTouched) {
    spawnSync('docker', [...compose, 'stop'], { stdio: 'inherit' })
  }
  process.exit(code)
}

/**
 * Stops the devtool when it still runs, then the containers.
 * @param {NodeJS.Signals} signal - The signal stopping the devtool.
 */
function stop (signal) {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.removeAllListeners('exit')
    server.once('exit', () => stopContainers(0))
    server.kill(signal)
    return
  }
  stopContainers(0)
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => stop(signal))
}

process.stderr.write('Screenshots: the containers of the demo (project devtool-example) start again from scratch; any other copy of the demo loses their data.\n')

try {
  await rm(demo, { recursive: true, force: true })
  await cp(source, demo, { recursive: true, filter: file => !isRuntimeFile(path.relative(source, file)) })
  run('sh', [path.join(demo, 'tools', 'stack', 'setup.sh'), 'certs'])
  containersTouched = true
  run('sh', [path.join(demo, 'tools', 'stack', 'setup.sh')])

  run(process.execPath, [devtool, '--config-folder', path.join(demo, 'devtool'), 'env', 'push', ...SHARED_BY_THE_TEAM])
  run(process.execPath, [devtool, '--config-folder', path.join(demo, 'devtool'), 'env', 'pull', 'api/app.toml', 'web/flags.xml', '--yes'])
  await setTimeout(3000)
  await appendFile(path.join(data, 'environment', 'api', 'app.toml'), '\n[cache]\nttl = 60\n')
  run('docker', ['exec', 'devtool-example-sftp', 'sed', '-i', 's/workers = 4/workers = 8/', '/home/demo/environment/api/app.toml'])
  await mkdir(path.join(data, 'environment', 'api'), { recursive: true })
  await writeFile(path.join(data, 'environment', 'api', 'config.local.yml'), '# Personal override of api/config.yml, never shared.\nserver:\n  greeting: Hello from my machine\n')

  await mkdir(path.join(data, 'setup', 'reports'), { recursive: true })
  await writeFile(path.join(data, 'setup', 'api.env'), 'DATABASE=shop\n')
  await writeFile(path.join(data, 'setup', 'release-tool'), '#!/bin/sh\necho "release-tool 1.0.0"\n', { mode: 0o755 })

  server = spawn(process.execPath, [devtool, '--config-folder', path.join(demo, 'devtool'), 'server'], { cwd: demo, env, stdio: 'inherit' })
  server.once('exit', code => stopContainers(code ?? 1))
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  stopContainers(1)
}

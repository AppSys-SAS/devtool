import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const folder = fileURLToPath(new URL('.', import.meta.url))
const output = path.join(folder, 'bin')
const platforms = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
  'linux-x64': 'x86_64-unknown-linux-gnu'
}
const host = `${process.platform}-${process.arch}`
const platform = process.argv[2] ?? host
if (!Object.hasOwn(platforms, platform)) throw new Error(`Unsupported platform: ${platform}`)
const cross = platform === host ? [] : ['--target', platforms[platform]]
const source = process.argv[3]
if (!source) {
  execFileSync('cargo', ['build', '--locked', '--release', ...cross], {
    cwd: folder,
    stdio: 'inherit',
    env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '11.0', CARGO_TARGET_DIR: path.join(folder, 'target') }
  })
}
const library = platform.startsWith('darwin') ? 'libdevtool_lb.dylib' : 'libdevtool_lb.so'
const destination = path.join(output, `devtool-lb-${platform}.node`)
mkdirSync(output, { recursive: true })
const staging = `${destination}.${process.pid}`
copyFileSync(source ?? path.join(folder, 'target', cross[1] ?? '', 'release', library), staging)
renameSync(staging, destination)

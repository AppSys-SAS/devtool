import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The platforms the release builds the native load balancer for, as `<platform>-<arch>`. */
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']

const missing = PLATFORMS.filter(platform => !existsSync(fileURLToPath(new URL(`../dist/native/bin/devtool-lb-${platform}.node`, import.meta.url))))
if (missing.length) {
  process.stderr.write(`The package lacks the native load balancer of ${missing.join(', ')} in dist/native/bin\n`)
  process.exit(1)
}

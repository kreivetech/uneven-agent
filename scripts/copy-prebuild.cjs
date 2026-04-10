/**
 * copy-prebuild.js
 *
 * Copies the locally-built Rust binary into the correct prebuilds/ slot
 * for the current platform. Runs after `cargo build --release`.
 *
 * Used during development and CI to populate prebuilds/.
 * End users installing from npm never run this — they use the bundled prebuilds.
 */

const fs = require('fs')
const path = require('path')

const platform = process.platform   // 'linux' | 'darwin' | 'win32'
const arch = process.arch           // 'x64' | 'arm64'
const platformKey = `${platform}-${arch}`

const root = path.resolve(__dirname, '..')

// Source: cargo build output
const sources = [
  path.join(root, 'target/release/libuneven_core.so'),     // Linux
  path.join(root, 'target/release/libuneven_core.dylib'),  // macOS
  path.join(root, 'target/release/uneven_core.dll'),       // Windows
]

// Destination: prebuilds slot for current platform
const destDir = path.join(root, `prebuilds/${platformKey}`)
const destFile = path.join(destDir, 'uneven_core.node')

// Find the built binary
const source = sources.find(s => fs.existsSync(s))

if (!source) {
  console.error(`[copy-prebuild] No Rust binary found. Run 'cargo build --release -p uneven-core' first.`)
  process.exit(1)
}

// Copy to prebuilds/
fs.mkdirSync(destDir, { recursive: true })
fs.copyFileSync(source, destFile)

const size = (fs.statSync(destFile).size / 1024 / 1024).toFixed(1)
console.log(`[copy-prebuild] ✓ ${source.split('/').pop()} → prebuilds/${platformKey}/uneven_core.node (${size} MB)`)

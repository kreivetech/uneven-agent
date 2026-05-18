const fs = require('fs')
const path = require('path')

const isCuda    = process.argv.includes('--cuda')
const base      = `${process.platform}-${process.arch}`
const platformKey = isCuda ? `${base}-cuda` : base

const root = path.resolve(__dirname, '..')

const sources = [
  path.join(root, 'target/release/libuneven_core.so'),
  path.join(root, 'target/release/libuneven_core.dylib'),
  path.join(root, 'target/release/uneven_core.dll'),
]

const destDir  = path.join(root, `prebuilds/${platformKey}`)
const destFile = path.join(destDir, 'uneven-core.uneven')

const source = sources.find(s => fs.existsSync(s))
if (!source) {
  console.error(`[copy-prebuild] No Rust binary found. Run the cargo build step first.`)
  process.exit(1)
}

fs.mkdirSync(destDir, { recursive: true })
fs.copyFileSync(source, destFile)

const size = (fs.statSync(destFile).size / 1024 / 1024).toFixed(1)
console.log(`[copy-prebuild] ✓ ${source.split('/').pop()} → prebuilds/${platformKey}/uneven-core.uneven (${size} MB)`)

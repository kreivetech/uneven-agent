const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const root = path.resolve(__dirname, '..')
const releasesDir = path.join(root, 'releases')

console.log('[package-binaries] Compiling TypeScript source files...')
execSync('npx tsc', { stdio: 'inherit', cwd: root })

console.log('[package-binaries] Preparing binary releases...')
if (fs.existsSync(releasesDir)) {
  fs.rmSync(releasesDir, { recursive: true, force: true })
}
fs.mkdirSync(releasesDir, { recursive: true })

// Targets mapping: Bun target -> platformKey for prebuilds
const targets = [
  { bunTarget: 'bun-linux-x64-baseline',    platformKey: 'linux-x64',    binName: 'uneven-ai-linux-x64' },
  { bunTarget: 'bun-darwin-arm64',          platformKey: 'darwin-arm64', binName: 'uneven-ai-darwin-arm64' },
  { bunTarget: 'bun-windows-x64-baseline',  platformKey: 'win32-x64',    binName: 'uneven-ai-windows-x64.exe' },
]

// Resolving Bun executable path reliably
let bunCmd = 'bun'
try {
  execSync('bun --version', { stdio: 'ignore' })
} catch {
  const homeBun = path.join(process.env.HOME || process.env.USERPROFILE || '', '.bun/bin/bun')
  if (fs.existsSync(homeBun)) {
    bunCmd = homeBun
  } else {
    bunCmd = 'npx -y bun'
  }
}

for (const t of targets) {
  console.log(`\n[package-binaries] Compiling for ${t.platformKey} using ${bunCmd}...`)
  try {
    // Run bun build --compile with external markers for optional DB drivers
    const externals = '--external sqlite3 --external tedious --external oracledb --external mysql --external pg-query-stream'
    execSync(`${bunCmd} build ./dist/cli/index.js --compile ${externals} --target=${t.bunTarget} --outfile=${path.join(releasesDir, t.binName)}`, {
      stdio: 'inherit',
      cwd: root
    })

    // Copy corresponding prebuild if available
    const prebuildSrc = path.join(root, `prebuilds/${t.platformKey}/uneven-core.uneven`)
    const targetNodeName = `uneven-core-${t.platformKey}.uneven`
    const prebuildDest = path.join(releasesDir, targetNodeName)

    if (fs.existsSync(prebuildSrc)) {
      fs.copyFileSync(prebuildSrc, prebuildDest)
      console.log(`[package-binaries] ✓ Included ${targetNodeName}`)
    } else {
      console.warn(`[package-binaries] ⚠️ Prebuild missing for ${t.platformKey} at ${prebuildSrc}`)
    }
  } catch (err) {
    console.error(`[package-binaries] ❌ Failed to compile ${t.bunTarget}:`, err.message)
  }
}

console.log('\n[package-binaries] ✓ All target releases structured in ./releases/')

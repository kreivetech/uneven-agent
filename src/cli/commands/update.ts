import * as fs from 'fs'
import chalk from 'chalk'
import ora from 'ora'
import { handleCommandError } from '../errors.js'

export async function updateCommand(): Promise<void> {
  // If running via dev/npm mode, inform the user
  const isNpmMode = process.execPath.endsWith('node') || process.execPath.endsWith('node.exe')
  if (isNpmMode) {
    console.log(chalk.yellow('⚠️  Uneven AI is running via Node.js runtime (NPM package mode).'))
    console.log(chalk.white('To update via NPM, run: ') + chalk.bold.cyan('npm update -g uneven-ai'))
    console.log(chalk.dim('Or migrate to our standalone native binary by running the cURL installation.'))
    return
  }

  const spinner = ora({ text: chalk.dim('Checking for Uneven AI updates...'), color: 'blue' }).start()

  try {
    // Current version placeholder or check embedded package.json
    let currentVersion = '1.9.0'
    try {
      // Try to read package.json embedded by Bun compile or alongside
      const pkgContent = fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf-8')
      const pkg = JSON.parse(pkgContent)
      if (pkg?.version) currentVersion = pkg.version
    } catch { /* use default */ }

    const platformKey = `${process.platform}-${process.arch}`
    
    // Fetch latest version info from the proxy API
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)
    
    let res
    try {
      res = await fetch('https://edge.uneven.dev/api/version', { signal: controller.signal })
    } catch (netErr) {
      clearTimeout(timeout)
      spinner.fail(chalk.red('Failed to reach uneven.dev API. Check your internet connection.'))
      return
    }
    clearTimeout(timeout)

    if (!res.ok) {
      spinner.fail(chalk.red(`API returned status ${res.status}: Unable to check for updates.`))
      return
    }

    const data = await res.json() as { version?: string; downloadUrl?: string }
    const latestVersion = data.version || currentVersion

    if (currentVersion === latestVersion) {
      spinner.succeed(chalk.green(`✨ Uneven AI is already up to date (${chalk.bold(currentVersion)}).`))
      return
    }

    spinner.text = chalk.dim(`Downloading update v${latestVersion} for ${platformKey}...`)

    const downloadUrl = data.downloadUrl || `https://edge.uneven.dev/api/download?target=${platformKey}`
    
    const dlRes = await fetch(downloadUrl)
    if (!dlRes.ok) {
      spinner.fail(chalk.red(`Failed to download binary: HTTP ${dlRes.status}`))
      return
    }

    const tmpPath = `${process.execPath}.tmp`
    const fileStream = fs.createWriteStream(tmpPath)

    try {
      if (dlRes.body) {
        // Web standard ReadableStream handling
        const reader = dlRes.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) fileStream.write(value)
          }
        } finally {
          reader.releaseLock()
        }
        fileStream.end()
      } else {
        fileStream.end()
        spinner.fail(chalk.red('Empty response body received.'))
        return
      }

      // Wait for stream to finish writing
      await new Promise<void>((resolve, reject) => {
        fileStream.on('finish', resolve)
        fileStream.on('error', reject)
      })
    } catch (streamErr) {
      fileStream.end()
      if (fs.existsSync(tmpPath)) {
        try { fs.unlinkSync(tmpPath) } catch { /* ignore */ }
      }
      spinner.fail(chalk.red('Connection interrupted during download stream.'))
      return
    }

    // Apply executable permissions to temporary binary
    try {
      fs.chmodSync(tmpPath, 0o755)
    } catch { /* Windows ignores chmod */ }

    spinner.text = chalk.dim('Applying atomic update...')

    // Apply replacement
    if (process.platform === 'win32') {
      const oldPath = `${process.execPath}.old`
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
      fs.renameSync(process.execPath, oldPath)
      fs.renameSync(tmpPath, process.execPath)
    } else {
      fs.renameSync(tmpPath, process.execPath)
    }

    spinner.succeed(chalk.bold.green(`🚀 Successfully updated Uneven AI to v${latestVersion}!`))
  } catch (error) {
    spinner.stop()
    handleCommandError(error, 'Update failed')
  }
}

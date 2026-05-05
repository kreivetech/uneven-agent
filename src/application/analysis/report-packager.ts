import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'
import { execFile as execFileCb, spawn } from 'child_process'
import { promisify } from 'util'
import { PackageOptions, PackageResult } from '../../interfaces/report-packaging.js'
import { buildReportViewerScript, CHART_JS_CDN } from '../../utils/dashboard-templates.js'

const execFile = promisify(execFileCb)

/**
 * ReportPackager — bundles a dashboard HTML into a portable executable.
 * Refactored for clean architecture, modular templates, and improved cache management.
 */
export class ReportPackager {
  private cacheDir: string

  constructor(projectRoot: string = process.cwd()) {
    this.cacheDir = path.join(projectRoot, '.uneven', 'cache')
  }

  /**
   * Full pipeline: transforms dashboard HTML into a standalone executable.
   */
  async package(htmlFilePath: string, options: PackageOptions): Promise<PackageResult> {
    await fs.mkdir(options.outputDir, { recursive: true })
    await fs.mkdir(this.cacheDir, { recursive: true })

    const title = options.title ?? path.basename(htmlFilePath, '.html')
    const baseName = options.fileName ?? path.basename(htmlFilePath, '.html')

    // Step 1: Make HTML self-contained (inline dependencies)
    const originalHtml = await fs.readFile(htmlFilePath, 'utf-8')
    const { html: offlineHtml, offline } = await this.makeOffline(originalHtml)

    // Save offline version
    const offlineHtmlPath = path.join(options.outputDir, `${baseName}.offline.html`)
    await fs.writeFile(offlineHtmlPath, offlineHtml, 'utf-8')

    // Step 2: Create temporary viewer script
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-pkg-'))
    const viewerPath = path.join(tmpDir, 'viewer.js')
    const viewerScript = buildReportViewerScript(offlineHtml, title)
    await fs.writeFile(viewerPath, viewerScript, 'utf-8')

    // Step 3: Bundle into executable using pkg
    const target = options.target ?? 'win-x64'
    const exeName = os.platform() === 'win32' || target.startsWith('win') ? `${baseName}.exe` : baseName
    const exePath = path.join(options.outputDir, exeName)

    try {
      await this.runPkg(viewerPath, exePath, target)
    } finally {
      // Always cleanup temp dir
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }

    const stat = await fs.stat(exePath)
    const sizeMb = parseFloat((stat.size / 1024 / 1024).toFixed(1))

    return { exePath, htmlPath: offlineHtmlPath, sizeMb, offline }
  }

  /**
   * Inlines Chart.js and other CDN assets to ensure the dashboard works offline.
   */
  private async makeOffline(html: string): Promise<{ html: string; offline: boolean }> {
    const chartJsSource = await this.fetchChartJs()
    if (!chartJsSource) {
      const patched = html.replace(
        /<script src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/,
        `<script>
          window.__CHARTJS_OFFLINE_FALLBACK = true;
          window.Chart = function() { return { destroy: function(){} }; };
          console.warn('[UE-03000014] Uneven: Chart.js unavailable offline.');
        </script>`
      )
      return { html: patched, offline: false }
    }

    const inlined = html.replace(
      /<script src="https:\/\/cdn\.jsdelivr\.net[^"]*chart[^"]*"><\/script>/i,
      `<script>/* Chart.js inlined by Uneven */\n${chartJsSource}\n</script>`
    )

    return { html: inlined, offline: true }
  }

  private async runPkg(scriptPath: string, outputPath: string, target: string): Promise<void> {
    const pkgTargets: Record<string, string> = {
      'win-x64':     'node18-win-x64',
      'win-arm64':   'node18-win-arm64',
      'macos-x64':   'node18-macos-x64',
      'macos-arm64': 'node18-macos-arm64',
      'linux-x64':   'node18-linux-x64',
    }

    const pkgTarget = pkgTargets[target] ?? 'node18-win-x64'
    
    // Check for global pkg or use npx
    let pkgBin = 'pkg'
    let baseArgs: string[] = []
    try {
      await execFile('pkg', ['--version'], { timeout: 3000 })
    } catch {
      pkgBin = 'npx'
      baseArgs = ['pkg']
    }

    const args = [...baseArgs, scriptPath, '--targets', pkgTarget, '--output', outputPath, '--compress', 'GZip']

    return new Promise<void>((resolve, reject) => {
      const proc = spawn(pkgBin, args, { stdio: 'inherit' })
      proc.on('close', code => {
        if (code === 0) resolve()
        else reject(new Error(`pkg failed with code ${code}`))
      })
      proc.on('error', err => reject(err))
    })
  }

  private async fetchChartJs(): Promise<string | null> {
    const cachePath = path.join(this.cacheDir, 'chartjs-4.4.0.min.js')

    try {
      return await fs.readFile(cachePath, 'utf-8')
    } catch {
      try {
        const { fetch } = await import('undici')
        const response = await fetch(CHART_JS_CDN, { signal: AbortSignal.timeout(10000) })
        if (!response.ok) return null
        const source = await response.text()
        await fs.writeFile(cachePath, source, 'utf-8')
        return source
      } catch {
        return null
      }
    }
  }
}

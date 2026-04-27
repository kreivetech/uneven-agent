/**
 * ReportPackager — bundles a dashboard HTML into a portable Windows .exe
 *
 * Architecture:
 *   1. Fetch Chart.js from CDN once → cache in .uneven/cache/chartjs.min.js
 *   2. Inline Chart.js into the HTML → fully offline
 *   3. Embed offline HTML into a tiny Node.js viewer script (viewer.js)
 *      - Listens only on 127.0.0.1 (not exposed to LAN/internet)
 *      - Opens default browser automatically
 *      - Has /close endpoint for clean shutdown
 *   4. Run `pkg viewer.js --targets win-x64 -o report.exe`
 *      - pkg bundles Node.js runtime + script into one .exe (~40MB)
 *      - No installation required on the receiving Windows machine
 *
 * Security properties of the generated exe:
 *   - HTTP server bound to 127.0.0.1 only — not reachable from network
 *   - Serves only the embedded HTML — no file system access from browser
 *   - Auto-exits after browser closes or 30-minute timeout
 *   - No write operations, no external network calls
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'
import { execFile as execFileCb, spawn } from 'child_process'
import { promisify } from 'util'

const execFile = promisify(execFileCb)

const CHARTJS_CDN = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js'

export interface PackageOptions {
  outputDir: string
  /** Base name without extension */
  fileName?: string
  /** Target platform (default: win-x64) */
  target?: 'win-x64' | 'win-arm64' | 'macos-x64' | 'macos-arm64' | 'linux-x64'
  title?: string
}

export interface PackageResult {
  exePath: string
  htmlPath: string
  sizeMb: number
  offline: boolean
}

export class ReportPackager {
  private cacheDir: string

  constructor(projectRoot: string = process.cwd()) {
    this.cacheDir = path.join(projectRoot, '.uneven', 'cache')
  }

  /**
   * Full pipeline: make offline HTML → bundle exe.
   */
  async package(htmlFilePath: string, options: PackageOptions): Promise<PackageResult> {
    await fs.mkdir(options.outputDir, { recursive: true })
    await fs.mkdir(this.cacheDir, { recursive: true })

    const title = options.title ?? path.basename(htmlFilePath, '.html')
    const baseName = options.fileName ?? path.basename(htmlFilePath, '.html')

    // Step 1 — make HTML offline (inline Chart.js)
    const originalHtml = await fs.readFile(htmlFilePath, 'utf-8')
    const { html: offlineHtml, offline } = await this.makeOffline(originalHtml)

    // Save offline HTML alongside original
    const offlineHtmlPath = path.join(options.outputDir, `${baseName}.offline.html`)
    await fs.writeFile(offlineHtmlPath, offlineHtml, 'utf-8')

    // Step 2 — create viewer script in temp dir
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-pkg-'))
    const viewerPath = path.join(tmpDir, 'viewer.js')
    const viewerScript = this.buildViewerScript(offlineHtml, title)
    await fs.writeFile(viewerPath, viewerScript, 'utf-8')

    // Step 3 — run pkg
    const target = options.target ?? 'win-x64'
    const exeName = `${baseName}.exe`
    const exePath = path.join(options.outputDir, exeName)

    await this.runPkg(viewerPath, exePath, target)

    // Cleanup temp — best-effort, failure must not abort the packaged result
    try {
      await fs.rm(tmpDir, { recursive: true, force: true })
    } catch { /* temp dir will be cleaned by OS eventually */ }

    const stat = await fs.stat(exePath)
    const sizeMb = parseFloat((stat.size / 1024 / 1024).toFixed(1))

    return { exePath, htmlPath: offlineHtmlPath, sizeMb, offline }
  }

  /**
   * Make HTML self-contained by inlining Chart.js from cache or CDN.
   * Falls back gracefully to table-only view if CDN is unreachable.
   */
  async makeOffline(html: string): Promise<{ html: string; offline: boolean }> {
    // Already has no CDN? return as-is
    if (!html.includes('cdn.jsdelivr.net') && !html.includes('cdnjs.cloudflare')) {
      return { html, offline: true }
    }

    const chartJsSource = await this.fetchChartJs()
    if (!chartJsSource) {
      // CDN unreachable — patch HTML to show a clear message instead of broken chart
      const patched = html.replace(
        /<script src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/,
        `<script>
          // Chart.js unavailable offline — showing data table only
          window.__CHARTJS_OFFLINE_FALLBACK = true;
          window.Chart = function() { return { destroy: function(){} }; };
          console.warn('Uneven: Chart.js not available offline. Open the .html file with internet access for charts.');
        </script>`
      )
      return { html: patched, offline: false }
    }

    // Replace CDN script tag with inline version
    const inlined = html.replace(
      /<script src="https:\/\/cdn\.jsdelivr\.net[^"]*chart[^"]*"><\/script>/i,
      `<script>/* Chart.js 4.4.0 — inlined by Uneven ReportPackager */\n${chartJsSource}\n</script>`
    )

    return { html: inlined, offline: true }
  }

  // ─── Viewer script template ────────────────────────────────────────────────

  private buildViewerScript(html: string, title: string): string {
    // Escape backticks and backslashes so the HTML can be safely embedded
    const escapedHtml = html
      .replace(/\\/g, '\\\\')
      .replace(/`/g, '\\`')
      .replace(/\$\{/g, '\\${')

    return `#!/usr/bin/env node
'use strict';
/**
 * Uneven Dashboard Viewer — generated portable report
 * Listens only on 127.0.0.1 — NOT accessible from network
 * Auto-exits after 30 minutes of inactivity
 */
const http = require('http');
const { exec } = require('child_process');
const os = require('os');

const TITLE = ${JSON.stringify(title)};
const HTML = \`${escapedHtml}\`;
const TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

let inactivityTimer;

function resetTimer(server) {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    console.log('[Uneven] Inactivity timeout — shutting down.');
    server.close(() => process.exit(0));
  }, TIMEOUT_MS);
}

const server = http.createServer((req, res) => {
  resetTimer(server);

  if (req.url === '/close') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Dashboard closed.');
    setTimeout(() => { server.close(() => process.exit(0)); }, 300);
    return;
  }

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    // Security headers — block this page from embedding external content
    'Content-Security-Policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src 'self' data:; connect-src 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(HTML);
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const url = \`http://127.0.0.1:\${port}\`;

  console.log('');
  console.log('  Uneven Dashboard Report');
  console.log('  ' + '─'.repeat(40));
  console.log('  Title    : ' + TITLE);
  console.log('  URL      : ' + url);
  console.log('  Security : localhost only, auto-exits in 30min');
  console.log('  Close    : press Ctrl+C or visit ' + url + '/close');
  console.log('');

  // Open browser based on platform
  const platform = os.platform();
  let cmd;
  if (platform === 'win32')  cmd = \`start "" "\${url}"\`;
  else if (platform === 'darwin') cmd = \`open "\${url}"\`;
  else cmd = \`xdg-open "\${url}"\`;

  exec(cmd, err => { if (err) console.warn('  Could not open browser automatically. Open: ' + url); });

  resetTimer(server);
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
`
  }

  // ─── pkg runner ────────────────────────────────────────────────────────────

  private async runPkg(scriptPath: string, outputPath: string, target: string): Promise<void> {
    const pkgTargets: Record<string, string> = {
      'win-x64':    'node18-win-x64',
      'win-arm64':  'node18-win-arm64',
      'macos-x64':  'node18-macos-x64',
      'macos-arm64':'node18-macos-arm64',
      'linux-x64':  'node18-linux-x64',
    }

    const pkgTarget = pkgTargets[target] ?? 'node18-win-x64'

    // Prefer local pkg (async check), fall back to npx.
    let pkgBin: string
    let baseArgs: string[]
    try {
      await execFile('pkg', ['--version'], { timeout: 5_000 })
      pkgBin = 'pkg'
      baseArgs = []
    } catch {
      pkgBin = 'npx'
      baseArgs = ['pkg']
    }

    const args = [...baseArgs, scriptPath, '--targets', pkgTarget, '--output', outputPath, '--compress', 'GZip']

    // Use spawn so stdout/stderr stream to the terminal in real time.
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(pkgBin, args, { stdio: 'inherit' })
      proc.on('close', code => {
        if (code === 0) resolve()
        else reject(new Error(
          `pkg exited with code ${code}.\n` +
          `Make sure pkg is available: npm install -g pkg`
        ))
      })
      proc.on('error', err => reject(new Error(
        `pkg failed to build executable.\n` +
        `Make sure pkg is available: npm install -g pkg\n` +
        `Original error: ${err.message}`
      )))
    })
  }

  // ─── Chart.js fetcher ──────────────────────────────────────────────────────

  private async fetchChartJs(): Promise<string | null> {
    const cachePath = path.join(this.cacheDir, 'chartjs-4.4.0.min.js')

    // Use cache if available
    try {
      const cached = await fs.readFile(cachePath, 'utf-8')
      if (cached.length > 10_000) return cached
    } catch { /* cache miss */ }

    // Fetch from CDN
    try {
      const { fetch } = await import('undici')
      const response = await fetch(CHARTJS_CDN, {
        signal: AbortSignal.timeout(15_000),
      })

      if (!response.ok) return null

      const source = await response.text()
      await fs.writeFile(cachePath, source, 'utf-8')
      return source
    } catch {
      return null
    }
  }
}

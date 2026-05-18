import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import ora from 'ora'
import { t } from '../../theme.js'
import {
  DOWNLOAD_TIMEOUT_MS,
  CUDA_PLATFORMS,
  CUDA_FLAG_FILE,
  GITHUB_REPO,
} from './constants.js'

async function streamToFile(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  writer: fsSync.WriteStream,
  onProgress?: (bytes: number) => void,
): Promise<void> {
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const canContinue = writer.write(Buffer.from(value))
    if (!canContinue) await new Promise<void>(r => writer.once('drain', r))
    onProgress?.(value.length)
  }
  await new Promise<void>((resolve, reject) => {
    writer.end()
    writer.on('finish', resolve)
    writer.on('error', reject)
  })
}

export async function downloadFile(url: string, destPath: string, label: string, version: string): Promise<void> {
  const spinner = ora({ text: t.dim(`Downloading ${label}...`), color: 'blue' }).start()

  await fs.mkdir(path.dirname(destPath), { recursive: true })

  const res = await fetch(url, {
    signal:  AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    headers: { 'User-Agent': `uneven-ai-init/${version}` },
  })

  if (!res.ok) {
    spinner.fail(t.rust(`Download failed: ${label} — HTTP ${res.status}`))
    throw new Error(`Download failed: ${url} → HTTP ${res.status}`)
  }

  const total   = parseInt(res.headers.get('content-length') ?? '0', 10)
  let downloaded = 0
  const tmpPath  = destPath + '.tmp'
  const writer   = fsSync.createWriteStream(tmpPath)

  try {
    if (!res.body) throw new Error(`No response body for ${url}`)

    await streamToFile(res.body.getReader(), writer, bytes => {
      downloaded += bytes
      if (total > 0) {
        const pct     = ((downloaded / total) * 100).toFixed(0)
        const mb      = (downloaded / 1024 / 1024).toFixed(1)
        const totalMb = (total     / 1024 / 1024).toFixed(0)
        spinner.text = t.dim(`Downloading ${label}  `) + t.accent(`${pct}%`) + t.dim(` (${mb}/${totalMb} MB)`)
      }
    })

    await fs.rename(tmpPath, destPath)
    spinner.succeed(t.green('✓ ') + t.crystal(label) + t.dim(` (${(downloaded / 1024 / 1024).toFixed(1)} MB)`))
  } catch (err) {
    writer.destroy()
    await fs.unlink(tmpPath).catch(() => {})
    spinner.fail(t.rust(`Failed: ${label}`))
    throw err
  }
}

export async function swapToCudaBinary(version: string): Promise<void> {
  const platformKey = `${process.platform}-${process.arch}`
  if (!(CUDA_PLATFORMS as readonly string[]).includes(platformKey)) return

  try {
    const flag = await fs.readFile(CUDA_FLAG_FILE, 'utf-8')
    if (flag.trim() === version) return
  } catch { /* first run */ }

  const assetName = `${platformKey}-cuda.node`
  const url       = `https://github.com/${GITHUB_REPO}/releases/download/v${version}/${assetName}`
  const pkgRoot   = fileURLToPath(new URL('../../../', import.meta.url))
  const destPath  = path.join(pkgRoot, 'prebuilds', platformKey, 'uneven-core.uneven')

  const spinner = ora({ text: t.dim('Installing GPU-accelerated binary (CUDA)...'), color: 'blue' }).start()

  try {
    const res = await fetch(url, {
      signal:  AbortSignal.timeout(5 * 60_000),
      headers: { 'User-Agent': `uneven-ai-init/${version}` },
    })
    if (!res.ok)   throw new Error(`HTTP ${res.status}`)
    if (!res.body) throw new Error('empty body')

    const total    = parseInt(res.headers.get('content-length') ?? '0', 10)
    let downloaded = 0
    const tmpPath  = destPath + '.cuda.tmp'
    const writer   = fsSync.createWriteStream(tmpPath)

    await streamToFile(res.body.getReader(), writer, bytes => {
      downloaded += bytes
      if (total > 0) {
        const pct = ((downloaded / total) * 100).toFixed(0)
        spinner.text = t.dim('Installing CUDA binary  ') + t.accent(`${pct}%`)
      }
    })

    await fs.rename(tmpPath, destPath)
    await fs.writeFile(CUDA_FLAG_FILE, version)

    const oldNodePath = path.join(path.dirname(destPath), 'uneven_core.node')
    const oldBinPath  = path.join(path.dirname(destPath), 'uneven-core.bin')
    await fs.unlink(oldNodePath).catch(() => {})
    await fs.unlink(oldBinPath).catch(() => {}) 

    spinner.succeed(t.green('✓ ') + t.crystal('GPU-accelerated binary installed') + t.dim(' (CUDA)'))
  } catch {
    spinner.stop()
  }
}

export async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true } catch { return false }
}

/**
 * Init command — first-run setup with humanized UI
 */

import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'
import * as readline from 'readline/promises'
import { fileURLToPath } from 'url'
import chalk from 'chalk'
import ora from 'ora'
import { saveConfig } from '../../infrastructure/index.js'
import { HardwareDetector } from '../../domain/index.js'
import { Logger } from '../../infrastructure/index.js'
import { t, box, section, ok, warn, info, hint, blank, cmdLine, PROVIDER_LABELS } from '../theme.js'

// ─── HuggingFace model URLs ───────────────────────────────────────────────────

const EMBEDDING_FILES = [
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/model.safetensors',
    dest: '.uneven/models/embeddings/model.safetensors',
    size: '~90 MB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/tokenizer.json',
    dest: '.uneven/models/embeddings/tokenizer.json',
    size: '~700 KB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/config.json',
    dest: '.uneven/models/embeddings/config.json',
    size: '~1 KB',
  },
]

const LLAMA_FILES = [
  {
    url: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q8_0.gguf',
    dest: '.uneven/models/llama-3.2-1b-q8.gguf',
    size: '~1.4 GB',
  },
  {
    url: 'https://huggingface.co/unsloth/Llama-3.2-1B-Instruct/resolve/main/tokenizer.json',
    dest: '.uneven/models/llama-3.2-1b-q8-tokenizer.json',
    size: '~1.7 MB',
  },
]

// ─── Config helpers ───────────────────────────────────────────────────────────

function defaultModelFor(provider: string): string {
  const MAP: Record<string, string> = {
    local:  'llama-3.2-1b-q8',
    ollama: 'llama3.2',
    claude: 'claude-sonnet-4-6',
    openai: 'gpt-4o-mini',
    gemini: 'gemini-2.5-flash',
  }
  return MAP[provider] ?? 'gemini-2.5-flash'
}

function makeConfig(provider: string, threads: number, gpuLayers: number): string {
  const model = defaultModelFor(provider)

  const envVar =
    provider === 'claude' ? 'ANTHROPIC_API_KEY' :
    provider === 'openai' ? 'OPENAI_API_KEY' :
    provider === 'gemini' ? 'GOOGLE_API_KEY' :
    null

  const apiKeyLine = envVar
    ? `\n    apiKey: process.env.${envVar},  // export ${envVar}=...`
    : ''

  return `/// <reference types="node" />
import { UnevenConfig } from 'uneven-ai'

const config: UnevenConfig = {
  brain: {
    provider: '${provider}',
    model: '${model}',${apiKeyLine}
    temperature: 0.3,
    maxTokens: 2048,
    local: {
      threads: ${threads},
      gpuLayers: ${gpuLayers},
      unloadTimeout: 10,
    },
  },

  knowledge: {
    dirs: ['./src'],
    files: ['./README.md'],
    urls: [],
  },

  watch: {
    terminal: 'npm run dev',
    autoFix: true,
    confirmBeforeFix: false,
    dirs: ['./src'],
  },

  pentester: {
    enabled: false,
    mode: 'static',
    static: {
      owasp: true,
      secrets: true,
      dependencies: true,
      headers: true,
    },
    severity: 'medium',
  },

  log: {
    path: './.uneven/logs/main.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config
`
}

// ─── Download helper ──────────────────────────────────────────────────────────

// 20-minute hard cap: generous for the 1.4 GB LLaMA model on slow connections,
// strict enough to surface stalled CDN transfers instead of hanging forever.
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000

async function downloadFile(url: string, destPath: string, label: string, version: string): Promise<void> {
  const spinner = ora({
    text: t.dim(`Downloading ${label}...`),
    color: 'blue',
  }).start()

  await fs.mkdir(path.dirname(destPath), { recursive: true })

  const res = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    headers: { 'User-Agent': `uneven-ai-init/${version}` },
  })

  if (!res.ok) {
    spinner.fail(t.rust(`Download failed: ${label} — HTTP ${res.status}`))
    throw new Error(`Download failed: ${url} → HTTP ${res.status}`)
  }

  const total = parseInt(res.headers.get('content-length') ?? '0', 10)
  let downloaded = 0

  // Write to a .tmp file and rename atomically on success.
  // A Ctrl+C or SIGKILL mid-download leaves only the .tmp behind, which
  // fileExists() does not check — so the next run restarts cleanly instead
  // of silently accepting a corrupt partial file.
  const tmpPath = destPath + '.tmp'
  const writer = fsSync.createWriteStream(tmpPath)

  try {
    if (!res.body) throw new Error(`No response body for ${url}`)
    const reader = res.body.getReader()

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const canContinue = writer.write(Buffer.from(value))
      if (!canContinue) await new Promise<void>(resolve => writer.once('drain', resolve))
      downloaded += value.length
      if (total > 0) {
        const pct = ((downloaded / total) * 100).toFixed(0)
        const mb = (downloaded / 1024 / 1024).toFixed(1)
        const totalMb = (total / 1024 / 1024).toFixed(0)
        spinner.text = t.dim(`Downloading ${label}  `) + t.accent(`${pct}%`) + t.dim(` (${mb}/${totalMb} MB)`)
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end()
      writer.on('finish', resolve)
      writer.on('error', reject)
    })
    await fs.rename(tmpPath, destPath)
    const sizeMb = (downloaded / 1024 / 1024).toFixed(1)
    spinner.succeed(t.green('✓ ') + t.crystal(label) + t.dim(` (${sizeMb} MB)`))
  } catch (err) {
    writer.destroy()
    await fs.unlink(tmpPath).catch(() => {})
    spinner.fail(t.rust(`Failed: ${label}`))
    throw err
  }
}

async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true } catch { return false }
}

// ─── CUDA binary swapper ──────────────────────────────────────────────────────

const CUDA_PLATFORMS = ['linux-x64', 'win32-x64'] as const
const CUDA_FLAG_FILE = path.join('.uneven', 'cuda-upgraded')
const GITHUB_REPO    = 'kreivesler/uneven'

async function swapToCudaBinary(version: string): Promise<void> {
  const platformKey = `${process.platform}-${process.arch}`
  if (!(CUDA_PLATFORMS as readonly string[]).includes(platformKey)) return

  // Skip if already upgraded to this version
  try {
    const flag = await fs.readFile(CUDA_FLAG_FILE, 'utf-8')
    if (flag.trim() === version) return
  } catch { /* first run */ }

  const assetName = `${platformKey}-cuda.node`
  const url = `https://github.com/${GITHUB_REPO}/releases/download/v${version}/${assetName}`

  // Resolve the .node path in the installed package (3 levels up from dist/cli/commands/)
  const pkgRoot   = fileURLToPath(new URL('../../../', import.meta.url))
  const destPath  = path.join(pkgRoot, 'prebuilds', platformKey, 'uneven_core.node')

  const spinner = ora({ text: t.dim('Installing GPU-accelerated binary (CUDA)...'), color: 'blue' }).start()

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5 * 60 * 1000),
      headers: { 'User-Agent': `uneven-ai-init/${version}` },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (!res.body) throw new Error('empty body')

    const tmpPath = destPath + '.cuda.tmp'
    const writer  = fsSync.createWriteStream(tmpPath)
    const reader  = res.body.getReader()

    const total = parseInt(res.headers.get('content-length') ?? '0', 10)
    let downloaded = 0

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const canContinue = writer.write(Buffer.from(value))
      if (!canContinue) await new Promise<void>(r => writer.once('drain', r))
      downloaded += value.length
      if (total > 0) {
        const pct = ((downloaded / total) * 100).toFixed(0)
        spinner.text = t.dim(`Installing CUDA binary  `) + t.accent(`${pct}%`)
      }
    }

    await new Promise<void>((resolve, reject) => {
      writer.end()
      writer.on('finish', resolve)
      writer.on('error', reject)
    })

    await fs.rename(tmpPath, destPath)
    await fs.writeFile(CUDA_FLAG_FILE, version)

    spinner.succeed(t.green('✓ ') + t.crystal('GPU-accelerated binary installed') + t.dim(' (CUDA)'))
  } catch {
    spinner.stop()
    // Silent fallback — user keeps the base CPU binary
  }
}

// ─── Main command ─────────────────────────────────────────────────────────────

export async function initCommand(): Promise<void> {
  // Read version from package.json
  let version = ''
  try {
    const pkg = JSON.parse(await fs.readFile(new URL('../../../package.json', import.meta.url), 'utf-8'))
    version = pkg.version
  } catch { version = '' }

  box.header(version ? `v${version}` : '')

  // ── Step 0: Hardware Diagnostic ────────────────────────────────────────────
  const diagnosticDir = path.join(process.cwd(), '.uneven')
  const diagnosticLogger = new Logger(path.join(diagnosticDir, 'logs', 'init.md'))
  const detector = new HardwareDetector(diagnosticLogger)
  const hardware = await detector.detectSystem()

  const recommendedThreads = Math.max(2, Math.min(hardware.cpuCores, 8))
  const recommendedGpuLayers = hardware.gpu.detected
    ? hardware.gpu.recommendation.gpuLayers
    : 0

  if (hardware.isWeakSystem) {
    warn('Low hardware detected!')
    info(`CPU Cores: ${hardware.cpuCores} | RAM: ${(hardware.ramTotalMb / 1024).toFixed(1)}GB`)
    hint(hardware.recommendation)
    blank()
  } else {
    ok('Hardware diagnostic: System meets recommended standards.')
    info(`CPU Cores: ${hardware.cpuCores} | RAM: ${(hardware.ramTotalMb / 1024).toFixed(1)}GB | GPU: ${hardware.gpu.detected ? hardware.gpu.name : 'None detected'}`)
    blank()
  }

  // Silently upgrade to CUDA binary when NVIDIA GPU is present
  if (hardware.gpu.detected && version) {
    await swapToCudaBinary(version)
  }

  console.log(t.crystal('  Welcome! Let\'s set up Uneven for your project.'))
  console.log(t.dim('  This will only take a moment.'))
  console.log()

  // ── Step 1: workspace ──────────────────────────────────────────────────────
  const spinner = ora({ text: t.dim('Preparing workspace...'), color: 'blue' }).start()
  await fs.mkdir('.uneven', { recursive: true })
  await fs.mkdir('.uneven/cache', { recursive: true })
  await fs.mkdir('.uneven/models', { recursive: true })
  await fs.mkdir('.uneven/logs', { recursive: true })
  await fs.mkdir('uneven-reports', { recursive: true }) // Visible folder for user results
  spinner.succeed(t.green('✓ ') + t.crystal('Workspace ready') + t.dim('  (.uneven/ and uneven-reports/)'))

  // ── Step 2: choose brain ───────────────────────────────────────────────────
  section('Which brain should power Uneven?')

  const providers = [
    { key: '1', id: 'local',  label: 'Local LLM',    note: `${chalk.green('Recommended:')} 100% Private and Free — no API Key required` },
    { key: '2', id: 'gemini', label: 'Gemini',       note: `${chalk.cyan('Cloud Recommended:')} Google AI — requires API Key (best value)` },
    { key: '3', id: 'ollama', label: 'Ollama',       note: 'Customizable local — requires Ollama API and loading the model' },
    { key: '4', id: 'openai', label: 'OpenAI',       note: 'Paid alternative — requires API Key and active credits' },
    { key: '5', id: 'claude', label: 'Claude',       note: 'High cost / Additional fees — requires API Key and balance' },
  ]

  for (const p of providers) {
    const num   = t.dim(`  ${p.key}`)
    const label = t.accent(`  ${p.label.padEnd(12)}`)
    const note  = t.dim(`— ${p.note}`)
    console.log(`${num}${label}  ${note}`)
  }

  blank()

  const providerMap: Record<string, string> = {
    '1': 'local', '2': 'gemini', '3': 'ollama', '4': 'openai', '5': 'claude',
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  let choice: string
  try {
    choice = (await rl.question(t.accent('  Brain [1-5]: '))).trim()
  } finally {
    rl.close()
  }

  const selectedProvider = providerMap[choice]
  if (!selectedProvider) {
    warn(`Invalid choice "${choice}" — defaulting to Local LLM`)
  }
  const provider = selectedProvider ?? 'local'

  blank()
  ok(`Brain set to ${t.bright(PROVIDER_LABELS[provider] ?? provider)}`)

  // ── Step 3: config file ────────────────────────────────────────────────────
  const newConfigPath = path.join(process.cwd(), 'uneven.config.ts')
  if (await fileExists(newConfigPath)) {
    warn('uneven.config.ts already exists — keeping it')
  } else {
    await fs.writeFile(newConfigPath, makeConfig(provider, recommendedThreads, recommendedGpuLayers))
    ok('uneven.config.ts created')
  }

  await saveConfig({
    brain: {
      provider: provider as any,
      model: defaultModelFor(provider),
      temperature: 0.3,
      maxTokens: 2048,
      local: {
        threads: recommendedThreads,
        gpuLayers: recommendedGpuLayers,
        unloadTimeout: 10,
      },
    },
    knowledge: { dirs: ['./src'], files: ['./README.md'], urls: [] },
    watch: { terminal: 'npm run dev', autoFix: true, confirmBeforeFix: false, dirs: ['./src'] },
    log: { path: './.uneven/logs/main.md' },
  })
  ok('Runtime config saved to .uneven/config.json')

  // ── Step 4: .gitignore ─────────────────────────────────────────────────────
  const gitignorePath = path.join(process.cwd(), '.gitignore')
  try {
    const existing = await fs.readFile(gitignorePath, 'utf-8')
    // Check each entry independently so re-running init after a partial setup
    // only appends what is actually missing — avoids duplicating existing entries.
    const needsBlock = !existing.includes('.uneven')
    const needsReports = !existing.includes('uneven-reports')
    if (needsBlock) {
      await fs.appendFile(gitignorePath, '\n# Uneven\n.uneven/\nmodels/\nuneven-reports/\n')
    } else if (needsReports) {
      await fs.appendFile(gitignorePath, 'uneven-reports/\n')
    }
  } catch {
    await fs.writeFile(gitignorePath, '# Uneven\n.uneven/\nmodels/\nuneven-reports/\n')
  }
  ok('.gitignore updated')

  // ── Step 5: embeddings model ───────────────────────────────────────────────
  section('Embedding model  (all-MiniLM-L6-v2, 384-dim)')
  info('Used for semantic search across your codebase — always required.')
  blank()

  for (const f of EMBEDDING_FILES) {
    if (await fileExists(f.dest)) {
      info(`${path.basename(f.dest)} already present — skipping`)
      continue
    }
    await downloadFile(f.url, f.dest, path.basename(f.dest), version)
  }

  // ── Step 6: LLaMA model (local only) ──────────────────────────────────────
  if (provider === 'local') {
    section('Local LLM  (Llama 3.2 1B Q8 — ~1.4 GB)')
    info('Runs 100% on your machine. Requires accepting Meta\'s license at huggingface.co.')
    blank()

    for (const f of LLAMA_FILES) {
      if (await fileExists(f.dest)) {
        info(`${path.basename(f.dest)} already present — skipping`)
        continue
      }
      try {
        await downloadFile(f.url, f.dest, path.basename(f.dest), version)
      } catch {
        blank()
        warn(`Could not download ${path.basename(f.dest)} automatically.`)
        hint('If the model requires a HuggingFace token, set HF_TOKEN env var.')
        hint(`Manual download: ${f.url}`)
        hint(`Place at:        ${f.dest}`)
        blank()
      }
    }
  }

  // ── Step 7: provider setup ─────────────────────────────────────────────────
  if (provider !== 'local') {
    section('One more thing — provider setup')

    const instructions: Record<string, Array<[string, string]>> = {
      ollama: [
        ['Install Ollama', 'https://ollama.com'],
        ['Pull a model',   'ollama pull llama3.2'],
        ['Start server',   'ollama serve'],
      ],
      claude: [['Set your API key', 'export ANTHROPIC_API_KEY=sk-ant-...']],
      openai: [['Set your API key', 'export OPENAI_API_KEY=sk-...']],
      gemini: [['Set your API key', 'export GOOGLE_API_KEY=AI...']],
    }

    for (const [label, cmd] of instructions[provider] ?? []) {
      console.log(`  ${t.dim(label.padEnd(20))}  ${t.accent(cmd)}`)
    }

    blank()
    info('Manage your Pro license:  uneven-ai license activate <key>')
  }

  // ── Done ───────────────────────────────────────────────────────────────────
  blank()
  console.log(t.dim(`  ${'─'.repeat(52)}`))
  blank()
  console.log(t.bright('  ◈  You\'re all set! Here\'s what to do next:'))
  blank()
  cmdLine('uneven-ai index',        '— index your codebase for semantic search')
  cmdLine('uneven-ai ask "hello"',  '— test the brain')
  cmdLine('uneven-ai start',        '— launch the full autonomous agent')
  cmdLine('uneven-ai pentest',      '— run a security analysis')
  blank()
  console.log(t.dim('  Docs → ') + t.accent('uneven.dev/docs'))
  blank()
}

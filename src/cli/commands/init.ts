/**
 * Init command
 *
 * Creates timoro.config.ts, .timoro/ directory and downloads model files
 * needed for local inference and semantic embeddings.
 */

import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'
import * as readline from 'readline/promises'
import chalk from 'chalk'
import ora from 'ora'
import { saveConfig } from '../../core/config-loader.js'

// ─── HuggingFace model URLs ───────────────────────────────────────────────────

const EMBEDDING_FILES = [
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/model.safetensors',
    dest: 'models/embeddings/model.safetensors',
    size: '~90 MB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/tokenizer.json',
    dest: 'models/embeddings/tokenizer.json',
    size: '~700 KB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/config.json',
    dest: 'models/embeddings/config.json',
    size: '~1 KB',
  },
]

const LLAMA_FILES = [
  {
    url: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q8_0.gguf',
    dest: 'models/llama-3.2-1b-q8.gguf',
    size: '~1.4 GB',
  },
  {
    url: 'https://huggingface.co/unsloth/Llama-3.2-1B-Instruct/resolve/main/tokenizer.json',
    dest: 'models/llama-3.2-1b-q8-tokenizer.json',
    size: '~1.7 MB',
  },
]

// ─── Default config template ──────────────────────────────────────────────────

function makeConfig(provider: string): string {
  const model =
    provider === 'local'  ? 'llama-3.2-1b-q8' :
    provider === 'ollama' ? 'llama3.2' :
    provider === 'claude' ? 'claude-sonnet-4-6' :
    provider === 'openai' ? 'gpt-4o-mini' :
    'gemini-2.0-flash'

  const envVar =
    provider === 'claude' ? 'ANTHROPIC_API_KEY' :
    provider === 'openai' ? 'OPENAI_API_KEY' :
    provider === 'gemini' ? 'GOOGLE_API_KEY' :
    null

  const apiKeyLine = envVar
    ? `\n    apiKey: process.env.${envVar},  // export ${envVar}=...`
    : ''

  return `/// <reference types="node" />
import { TimoroConfig } from 'timoro'

const config: TimoroConfig = {
  brain: {
    provider: '${provider}',
    model: '${model}',${apiKeyLine}
    temperature: 0.3,
    maxTokens: 2048,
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
    path: './.timoro/log.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config
`
}

// ─── Download helper ──────────────────────────────────────────────────────────

async function downloadFile(
  url: string,
  destPath: string,
  label: string
): Promise<void> {
  const spinner = ora(`Downloading ${label}...`).start()

  await fs.mkdir(path.dirname(destPath), { recursive: true })

  const res = await fetch(url, {
    headers: { 'User-Agent': 'timoro-init/0.5.9' },
  })

  if (!res.ok) {
    spinner.fail(chalk.red(`✗ Failed to download ${label}: HTTP ${res.status}`))
    throw new Error(`Download failed: ${url} → HTTP ${res.status}`)
  }

  const total = parseInt(res.headers.get('content-length') ?? '0', 10)
  let downloaded = 0

  const writer = fsSync.createWriteStream(destPath)
  const reader = res.body!.getReader()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      writer.write(Buffer.from(value))
      downloaded += value.length
      if (total > 0) {
        const pct = ((downloaded / total) * 100).toFixed(0)
        const mb = (downloaded / 1024 / 1024).toFixed(1)
        const totalMb = (total / 1024 / 1024).toFixed(0)
        spinner.text = `Downloading ${label}... ${pct}% (${mb}/${totalMb} MB)`
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end()
      writer.on('finish', resolve)
      writer.on('error', reject)
    })
    const sizeMb = (downloaded / 1024 / 1024).toFixed(1)
    spinner.succeed(chalk.green(`✓ ${label} (${sizeMb} MB)`))
  } catch (err) {
    writer.destroy()
    await fs.unlink(destPath).catch(() => {})
    spinner.fail(chalk.red(`✗ ${label} — ${err}`))
    throw err
  }
}

async function fileExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true } catch { return false }
}

// ─── Main command ─────────────────────────────────────────────────────────────

export async function initCommand(): Promise<void> {
  console.log(chalk.bold('\n  Timoro — init\n'))

  // ── Step 1: create directories ─────────────────────────────────────────────
  const spinner = ora('Creating .timoro/ directory...').start()
  await fs.mkdir('.timoro', { recursive: true })
  await fs.mkdir('.timoro/cache', { recursive: true })
  await fs.mkdir('models', { recursive: true })
  spinner.succeed(chalk.green('✓ .timoro/ and models/ ready'))

  // ── Step 2: choose provider ────────────────────────────────────────────────
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  console.log('\n  Choose AI provider:')
  console.log('    1) local    — Candle LLaMA 3.2 1B (offline, ~1.4 GB download)')
  console.log('    2) ollama   — Ollama running locally (run: ollama pull llama3.2)')
  console.log('    3) claude   — Anthropic API (set ANTHROPIC_API_KEY)')
  console.log('    4) openai   — OpenAI API (set OPENAI_API_KEY)')
  console.log('    5) gemini   — Google Gemini API (set GOOGLE_API_KEY)')

  const choice = await rl.question('\n  Provider [1-5, default=2]: ')
  rl.close()

  const providerMap: Record<string, string> = {
    '1': 'local', '2': 'ollama', '3': 'claude', '4': 'openai', '5': 'gemini',
  }
  const provider = providerMap[choice.trim()] ?? 'ollama'
  console.log(chalk.dim(`  → ${provider}`))

  // ── Step 3: create config file ─────────────────────────────────────────────
  const configPath = path.join(process.cwd(), 'timoro.config.ts')
  if (await fileExists(configPath)) {
    console.log(chalk.yellow('\n  timoro.config.ts already exists — skipping'))
  } else {
    await fs.writeFile(configPath, makeConfig(provider))
    console.log(chalk.green('  ✓ timoro.config.ts created'))
  }

  // Persist runtime config to .timoro/config.json so CLI commands can read
  // the active provider without needing a TypeScript compiler at runtime.
  const defaultModel = provider === 'local' ? 'llama-3.2-1b-q8'
    : provider === 'ollama' ? 'llama3.2'
    : provider === 'claude' ? 'claude-sonnet-4-6'
    : provider === 'openai' ? 'gpt-4o-mini'
    : 'gemini-2.0-flash'

  await saveConfig({
    brain: { provider: provider as 'local' | 'openai' | 'claude' | 'gemini' | 'ollama', model: defaultModel, temperature: 0.3, maxTokens: 2048 },
    knowledge: { dirs: ['./src'], files: ['./README.md'], urls: [] },
    watch: { terminal: 'npm run dev', autoFix: true, confirmBeforeFix: false, dirs: ['./src'] },
    log: { path: './.timoro/log.md' },
  })
  console.log(chalk.green('  ✓ .timoro/config.json written'))

  // ── Step 4: update .gitignore ──────────────────────────────────────────────
  const gitignorePath = path.join(process.cwd(), '.gitignore')
  try {
    const existing = await fs.readFile(gitignorePath, 'utf-8')
    if (!existing.includes('.timoro')) {
      await fs.appendFile(gitignorePath, '\n# Timoro\n.timoro/\nmodels/\n')
    }
  } catch {
    await fs.writeFile(gitignorePath, '# Timoro\n.timoro/\nmodels/\n')
  }
  console.log(chalk.green('  ✓ .gitignore updated'))

  // ── Step 5: download embedding model (always) ──────────────────────────────
  console.log(chalk.bold('\n  Embedding model (all-MiniLM-L6-v2, 384-dim)'))

  for (const f of EMBEDDING_FILES) {
    if (await fileExists(f.dest)) {
      console.log(chalk.dim(`  → ${f.dest} already exists, skipping`))
      continue
    }
    await downloadFile(f.url, f.dest, path.basename(f.dest))
  }

  // ── Step 6: download LLaMA model (only for local provider) ────────────────
  if (provider === 'local') {
    console.log(chalk.bold('\n  Local LLM (Llama 3.2 1B Q8 — ~1.4 GB)'))
    console.log(chalk.dim('  Note: Llama 3.2 requires accepting Meta\'s license at huggingface.co\n'))

    for (const f of LLAMA_FILES) {
      if (await fileExists(f.dest)) {
        console.log(chalk.dim(`  → ${f.dest} already exists, skipping`))
        continue
      }
      try {
        await downloadFile(f.url, f.dest, path.basename(f.dest))
      } catch {
        console.log(chalk.yellow(`\n  ⚠ Could not download ${path.basename(f.dest)}.`))
        console.log(chalk.yellow('    If the model requires a HuggingFace token, set HF_TOKEN env var.'))
        console.log(chalk.dim(`    Manual download: ${f.url}`))
        console.log(chalk.dim(`    Place at:        ${f.dest}\n`))
      }
    }
  }

  // ── Step 7: show provider setup instructions ───────────────────────────────
  if (provider !== 'local') {
    console.log(chalk.bold('\n  Provider setup:'))
    const instructions: Record<string, string[]> = {
      ollama: [
        'Install Ollama: https://ollama.com',
        'Pull model:     ollama pull llama3.2',
        'Start server:   ollama serve',
      ],
      claude: ['export ANTHROPIC_API_KEY=sk-ant-...'],
      openai: ['export OPENAI_API_KEY=sk-...'],
      gemini: ['export GOOGLE_API_KEY=AI...'],
    }
    for (const line of instructions[provider] ?? []) {
      console.log(chalk.cyan(`  $ ${line}`))
    }
  }

  // ── Done ───────────────────────────────────────────────────────────────────
  console.log(chalk.bold.green('\n  ✓ Timoro initialized!\n'))
  console.log('  Next steps:')
  console.log(chalk.cyan('    timoro index   ') + chalk.dim('— index your codebase'))
  console.log(chalk.cyan('    timoro ask "…" ') + chalk.dim('— query the knowledge base'))
  console.log(chalk.cyan('    timoro start   ') + chalk.dim('— start the full agent'))
  console.log()
}

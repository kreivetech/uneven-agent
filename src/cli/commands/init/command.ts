import * as fs from 'fs/promises'
import * as path from 'path'
import * as readline from 'readline/promises'
import chalk from 'chalk'
import ora from 'ora'
import { saveConfig } from '../../../infrastructure/index.js'
import { HardwareDetector } from '../../../domain/index.js'
import { Logger } from '../../../infrastructure/index.js'
import { 
  t, box, section, ok, warn, info, hint, blank, cmdLine, PROVIDER_LABELS 
} from '../../theme.js'
import { EMBEDDING_FILES, LLAMA_FILES } from './constants.js'
import { defaultModelFor, makeConfig } from './config-builder.js'
import { downloadFile, swapToCudaBinary, fileExists } from './downloader.js'

export async function initCommand(): Promise<void> {
  let version = ''
  try {
    const pkg = JSON.parse(await fs.readFile(new URL('../../../../package.json', import.meta.url), 'utf-8'))
    version = pkg.version
  } catch { /* silent */ }

  box.header(version ? `v${version}` : '')

  const diagnosticDir = path.join(process.cwd(), '.uneven')
  const diagnosticLogger = new Logger(path.join(diagnosticDir, 'logs', 'init.md'))
  const detector = new HardwareDetector(diagnosticLogger)
  const hardware = await detector.detectSystem()

  const recommendedThreads = Math.max(2, Math.min(hardware.cpuCores, 8))
  const recommendedGpuLayers = hardware.gpu.detected ? hardware.gpu.recommendation.gpuLayers : 0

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

  if (hardware.gpu.detected && version) await swapToCudaBinary(version)

  console.log(t.crystal('  Welcome! Let\'s set up Uneven for your project.'))
  console.log(t.dim('  This will only take a moment.'))
  console.log()

  const spinner = ora({ text: t.dim('Preparing workspace...'), color: 'blue' }).start()
  
  // 1. Pre-init Cleanup (as requested by user)
  // We remove existing state/logs but keep models to avoid 1.4GB redownload
  try {
    await fs.rm('.uneven/cache', { recursive: true, force: true })
    await fs.rm('.uneven/logs', { recursive: true, force: true })
    await fs.rm('.uneven/index-state.json', { force: true })
    await fs.rm('.uneven/config.json', { force: true })
    await fs.rm('.uneven/vectors.json', { force: true })
    await fs.rm('uneven-reports', { recursive: true, force: true })
  } catch { /* ignore */ }

  await fs.mkdir('.uneven/cache', { recursive: true })
  await fs.mkdir('.uneven/models', { recursive: true })
  await fs.mkdir('.uneven/logs', { recursive: true })
  await fs.mkdir('uneven-reports', { recursive: true })
  spinner.succeed(t.crystal('Workspace prepared') + t.dim('  (Cleaned and ready)'))

  section('Which brain should power Uneven?')
  const providers = [
    { key: '1', id: 'local',  label: 'Maria',        note: `${chalk.green('Recommended:')} 100% Private and Sovereign` },
    { key: '2', id: 'gemini', label: 'Gemini',       note: `${chalk.cyan('Cloud Recommended:')} Google AI — API Key required` },
    { key: '3', id: 'ollama', label: 'Ollama',       note: 'Customizable local — requires Ollama API' },
    { key: '4', id: 'openai', label: 'OpenAI',       note: 'Paid alternative — requires API Key' },
    { key: '5', id: 'claude', label: 'Claude',       note: 'High cost — requires API Key' },
  ]
  providers.forEach(p => console.log(`${t.dim(`  ${p.key}`)}${t.accent(`  ${p.label.padEnd(12)}`)}  ${t.dim(`— ${p.note}`)}`))
  blank()

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  let choice: string
  try {
    choice = (await rl.question(t.accent('  Brain [1-5]: '))).trim()
  } finally {
    rl.close()
  }

  const providerMap: Record<string, string> = { '1': 'local', '2': 'gemini', '3': 'ollama', '4': 'openai', '5': 'claude' }
  const provider = providerMap[choice] ?? 'local'
  if (!providerMap[choice]) warn(`Invalid choice "${choice}" — defaulting to Local LLM`)

  blank()
  ok(`Brain set to ${t.bright(PROVIDER_LABELS[provider] ?? provider)}`)

  const newConfigPath = path.join(process.cwd(), 'uneven.config.ts')
  try {
    await fs.rm(newConfigPath, { force: true })
  } catch { /* ignore */ }
  
  await fs.writeFile(newConfigPath, makeConfig(provider, recommendedThreads, recommendedGpuLayers))
  ok('uneven.config.ts created')

  await saveConfig({
    brain: {
      provider: provider as any,
      model: defaultModelFor(provider),
      temperature: 0.3,
      maxTokens: 2048,
      local: { threads: recommendedThreads, gpuLayers: recommendedGpuLayers, unloadTimeout: 10 },
    },
    knowledge: { dirs: ['./src'], files: ['./README.md'], urls: [] },
    watch: { terminal: 'npm run dev', autoFix: true, confirmBeforeFix: false, dirs: ['./src'] },
    log: { path: './.uneven/logs/main.md' },
  })
  ok('Runtime config saved to .uneven/config.json')

  const gitignorePath = path.join(process.cwd(), '.gitignore')
  try {
    const existing = await fs.readFile(gitignorePath, 'utf-8')
    const needsBlock = !existing.includes('.uneven')
    const needsReports = !existing.includes('uneven-reports')
    if (needsBlock) await fs.appendFile(gitignorePath, '\n# Uneven\n.uneven/\nmodels/\nuneven-reports/\n')
    else if (needsReports) await fs.appendFile(gitignorePath, 'uneven-reports/\n')
  } catch {
    await fs.writeFile(gitignorePath, '# Uneven\n.uneven/\nmodels/\nuneven-reports/\n')
  }
  ok('.gitignore updated')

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

  if (provider === 'local') {
    section('Maria Local Engine  (Llama 3.2 — ~1.4 GB)')
    info('Runs 100% on your machine, totally offline.')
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
        blank()
      }
    }
  }

  if (provider !== 'local') {
    section('One more thing — provider setup')
    const instructions: Record<string, Array<[string, string]>> = {
      ollama: [['Install Ollama', 'https://ollama.com'], ['Pull a model', 'ollama pull llama3.2'], ['Start server', 'ollama serve']],
      claude: [['Set your API key', 'export ANTHROPIC_API_KEY=sk-ant-...']],
      openai: [['Set your API key', 'export OPENAI_API_KEY=sk-...']],
      gemini: [['Set your API key', 'export GOOGLE_API_KEY=AI...']],
    }
    for (const [label, cmd] of instructions[provider] ?? []) console.log(`  ${t.dim(label.padEnd(20))}  ${t.accent(cmd)}`)
    blank()
    info('Manage your Pro license:  uneven-ai license activate <key>')
  }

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
}

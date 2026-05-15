import * as fs from 'fs/promises'
import * as path from 'path'
import * as readline from 'readline/promises'
import chalk from 'chalk'
import ora from 'ora'
import { saveConfig, Logger } from '../../../infrastructure/index.js'
import { HardwareDetector } from '../../../domain/index.js'
import { 
  t, box, section, ok, warn, info, hint, blank, cmdLine, PROVIDER_LABELS 
} from '../../theme.js'
import { EMBEDDING_FILES, LOCAL_MODEL_CATALOG } from './constants.js'
import { defaultModelFor, makeConfig } from './config-builder.js'
import { downloadFile, swapToCudaBinary, fileExists } from './downloader.js'
import { promptLocalModel } from './model-selector.js'
import type { LocalModelEntry } from './types.js'
import { handleCommandError } from '../../errors.js'

export async function initCommand(): Promise<void> {
  try {
    let version = '2.5.0' // Versão de desenvolvimento padrão
    try {
      const pkgPath = new URL('../../../../package.json', import.meta.url)
      const pkgContent = await fs.readFile(pkgPath, 'utf-8')
      version = (JSON.parse(pkgContent) as { version: string }).version
    } catch {
      // Se falhar (ex: modo standalone), tentamos manter a versão detectada no CLI ou o padrão
    }

    box.header(version ? `v${version}` : '')

    const diagnosticDir = path.join(process.cwd(), '.uneven')
    const diagnosticLogger = new Logger(path.join(diagnosticDir, 'logs', 'init.md'))
    const detector = new HardwareDetector(diagnosticLogger)
    const hardware = await detector.detectSystem()

    const recommendedThreads = Math.max(2, Math.min(hardware.cpuCores, 8))
    const recommendedGpuLayers = hardware.gpu.detected ? hardware.gpu.recommendation.gpuLayers : 0

    const recommendedModel = LOCAL_MODEL_CATALOG.find(m => m.id === hardware.recommendedModelId)

    if (hardware.isWeakSystem) {
      warn('Low hardware detected!')
      info(`CPU Cores: ${hardware.cpuCores} | RAM: ${(hardware.ramTotalMb / 1024).toFixed(1)}GB`)
      info(`Recommended: ${t.bright(recommendedModel?.label || 'Llama 3.2 1B')} (Safe mode)`)
      blank()
    } else {
      ok('Hardware diagnostic: System meets recommended standards.')
      info(`CPU Cores: ${hardware.cpuCores} | RAM: ${(hardware.ramTotalMb / 1024).toFixed(1)}GB | GPU: ${hardware.gpu.detected ? hardware.gpu.name : 'None detected'}`)
      info(`Best Match:  ${t.bright(recommendedModel?.label || 'Llama 3.2 1B')} (Optimal for your hardware)`)
      blank()
    }

    if (hardware.gpu.detected && version) await swapToCudaBinary(version)

    console.log(t.crystal('  Welcome! Let\'s set up Uneven for your project.'))
    console.log(t.dim('  This will only take a moment.'))
    console.log()

    const spinner = ora({ text: t.dim('Preparing workspace...'), color: 'blue' }).start()
    await Promise.all([
      fs.mkdir('.uneven/cache',   { recursive: true }),
      fs.mkdir('.uneven/models',  { recursive: true }),
      fs.mkdir('.uneven/logs',    { recursive: true }),
      fs.mkdir('uneven-reports',  { recursive: true }),
    ])
    spinner.succeed(t.crystal('Workspace ready') + t.dim('  (.uneven/ and uneven-reports/)'))

    section('Which brain type should power Uneven?')
    console.log(`${t.dim('  1')}${t.accent('  Snatchy')}         ${t.dim('— Native engine, local & offline, runs on your hardware')}`)
    console.log(`${t.dim('  2')}${t.accent('  Cloud Connection')} ${t.dim('— Remote models or Ollama, requires API/network')}`)
    blank()

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    let typeChoice: string
    try {
      typeChoice = (await rl.question(t.accent('  Selection [1-2]: '))).trim()
    } finally {
      rl.close()
    }

    type ProviderKey = 'local' | 'openai' | 'claude' | 'gemini' | 'ollama' | 'deepseek' | 'mistral' | 'groq'
    let provider: ProviderKey = 'local'

    if (typeChoice === '2') {
      section('Select your Provider')
      const remoteProviders: Array<{ key: string; id: ProviderKey; label: string; note: string }> = [
        { key: '1', id: 'gemini',   label: 'Gemini',   note: 'Google AI — Best value' },
        { key: '2', id: 'openai',   label: 'GPT',      note: 'OpenAI — Industry standard' },
        { key: '3', id: 'claude',   label: 'Claude',   note: 'Anthropic — High intelligence' },
        { key: '4', id: 'deepseek', label: 'DeepSeek', note: 'Advanced efficiency' },
        { key: '5', id: 'mistral',  label: 'Mistral',  note: 'European open-weight' },
        { key: '6', id: 'groq',     label: 'Groq',     note: 'Ultra-fast inference' },
        { key: '7', id: 'ollama',   label: 'Ollama',   note: 'Local API server' },
      ]
      remoteProviders.forEach(p => console.log(`${t.dim(`  ${p.key}`)}${t.accent(`  ${p.label.padEnd(12)}`)}  ${t.dim(`— ${p.note}`)}`))
      blank()
      
      const rl2 = readline.createInterface({ input: process.stdin, output: process.stdout })
      try {
        const choice = (await rl2.question(t.accent('  Selection [1-7]: '))).trim()
        const map = Object.fromEntries(remoteProviders.map(p => [p.key, p.id])) as Record<string, ProviderKey>
        provider = map[choice] ?? 'gemini'
      } finally {
        rl2.close()
      }
    } else {
      provider = 'local'
    }

    blank()
    ok(`Brain set to ${t.bright(PROVIDER_LABELS[provider] ?? provider)}`)

    let selectedLocalModel: LocalModelEntry | undefined
    if (provider === 'local') {
      blank()
      section('Choose your local model')
      selectedLocalModel = await promptLocalModel(hardware.recommendedModelId)
      blank()
      ok(`Model set to ${t.bright(selectedLocalModel.label)}`)
    }

    const newConfigPath = path.join(process.cwd(), 'uneven.config.ts')

    if (!(await fileExists(newConfigPath))) {
      await fs.writeFile(newConfigPath, makeConfig(provider, recommendedThreads, recommendedGpuLayers, selectedLocalModel?.id))
      ok('uneven.config.ts created')
    } else {
      info('uneven.config.ts already exists — skipping creation')
    }

    await saveConfig({
      brain: {
        provider,
        model: defaultModelFor(provider, selectedLocalModel?.id),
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

    if (provider === 'local' && selectedLocalModel) {
      section(`Snatchy Local Engine  (${selectedLocalModel.label} — ${selectedLocalModel.storage})`)
      info('Runs 100% on your machine, totally offline.')
      blank()
      for (const f of selectedLocalModel.files) {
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
        ollama:   [['Install Ollama', 'https://ollama.com'], ['Pull a model', 'ollama pull llama4'], ['Start server', 'ollama serve']],
        claude:   [['Set your API key', 'export ANTHROPIC_API_KEY=sk-ant-...']],
        openai:   [['Set your API key', 'export OPENAI_API_KEY=sk-...']],
        gemini:   [['Set your API key', 'export GOOGLE_API_KEY=AI...']],
        deepseek: [['Set your API key', 'export DEEPSEEK_API_KEY=sk-...']],
        mistral:  [['Set your API key', 'export MISTRAL_API_KEY=...']],
        groq:     [['Set your API key', 'export GROQ_API_KEY=gsk_...']],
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

    const { syncAgentProtocols } = await import('../../../infrastructure/utils/agent-sync.js')
    const synced = await syncAgentProtocols()
    if (synced.length > 0) {
      ok(`AI Agent Protocols synced: ${synced.join(', ')}`)
    }
    blank()
  } catch (error) {
    handleCommandError(error, 'Initialization failed')
  }
}

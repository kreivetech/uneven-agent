import { createInterface } from 'readline/promises'
import { spawn }           from 'child_process'
import { readFileSync }    from 'fs'
import { join, dirname }   from 'path'
import { fileURLToPath }   from 'url'
import chalk               from 'chalk'
import { type ClassifiedIntent, type ShellAction } from '../shell/intent-classifier.js'
import { classify, type BrainTurn }                from '../shell/brain-classifier.js'

import { loadConfig, brainLabel, findProjectRoot } from '../../infrastructure/utils/config-loader.js'
import { FileWatcher } from '../../infrastructure/io/file-watcher.js'
import { handleCommandError } from '../errors.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
let pkg = { version: '1.10.0' }
try {
  pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf-8'))
} catch {
  // Graceful fallback when bundled as opaque standalone binary via Bun compile
}

const A = (s: string) => chalk.hex('#a8c8ff')(s)   // ice blue  — accent
const D = (s: string) => chalk.hex('#6b7a96')(s)   // dim grey
const G = (s: string) => chalk.hex('#00ff8c')(s)   // green
const Y = (s: string) => chalk.yellow(s)

const PROMPT = A('  › ')

const HINTS: Partial<Record<ShellAction, string>> = {
  index:   'Project indexed. Try "scan" or ask anything about your code.',
  scan:    'Scan complete. Use "watch" to monitor errors in real time.',
  watch:   'Watcher stopped. Back to interactive mode.',
  explain: 'Want more detail? Ask a question or try "docs <file>".',
  review:  'Review done. Use "watch" to catch live errors or "undo" to revert the last fix.',
  docs:    'Tip: use --out docs/<file>.md via CLI to save output to a file.',
  undo:    'Fix reverted. The code is back to its previous state.',
  log:     '',
  ask:     '',
  askf:    '',  // notification is printed async by spawnBackground
}

async function spawnSubcommand(args: string[]): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [process.argv[1], ...args], {
      stdio: 'inherit',
      env:   process.env,
    })
    child.on('close', (code) => resolve(code ?? 0))
    child.on('error', () => resolve(1))
  })
}

async function spawnInterruptible(args: string[], shellSigint: () => void): Promise<number> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [process.argv[1], ...args], {
      stdio: 'inherit',
      env:   process.env,
    })

    const onSigint = () => {
      process.stdout.write(D('\n  Cancelled.\n\n'))
      child.kill('SIGTERM')
    }

    process.removeListener('SIGINT', shellSigint)
    process.on('SIGINT', onSigint)

    const cleanup = (code: number) => {
      process.removeListener('SIGINT', onSigint)
      process.on('SIGINT', shellSigint)
      resolve(code)
    }

    child.on('close', (code) => cleanup(code ?? 0))
    child.on('error', () => cleanup(1))
  })
}

async function spawnWatch(): Promise<number> {
  console.log(D('\n  Starting watcher… Press Ctrl+C to stop and return to the shell.\n'))

  return new Promise(resolve => {
    const child = spawn(process.execPath, [process.argv[1], 'watch'], {
      stdio: 'inherit',
      env:   process.env,
    })

    const onSigint = () => child.kill('SIGTERM')
    process.on('SIGINT', onSigint)

    child.on('close', (code) => { process.off('SIGINT', onSigint); resolve(code ?? 0) })
    child.on('error', () => { process.off('SIGINT', onSigint); resolve(1) })
  })
}

// Prevents unbounded process accumulation when the user spams askf commands.
const MAX_BG_TASKS = 3
let activeBgTasks  = 0

function spawnBackground(args: string[], label: string): void {
  if (activeBgTasks >= MAX_BG_TASKS) {
    process.stdout.write(
      '\n' + Y('  ⚠ ') +
      D(`${MAX_BG_TASKS} tasks already running — wait for one to finish before starting more.\n\n`) +
      PROMPT
    )
    return
  }

  activeBgTasks++
  const chunks: Buffer[] = []

  const child = spawn(process.execPath, [process.argv[1], ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env:   process.env,
  })

  child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk))
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk))

  child.on('close', (code) => {
    activeBgTasks--
    const output = Buffer.concat(chunks).toString('utf-8').trim()
    const ok     = code === 0

    process.stdout.write('\n')
    process.stdout.write(
      (ok ? G('  ◈ ') : Y('  ⚠ ')) +
      A(`"${label}"`) +
      D(ok ? ' — done. Use "undo" to revert if needed.\n' : ' — finished with errors.\n')
    )
    if (output) {
      process.stdout.write('\n')
      for (const line of output.split('\n')) {
        process.stdout.write(D('    ') + line + '\n')
      }
    }
    process.stdout.write('\n' + PROMPT)
  })

  child.on('error', () => {
    activeBgTasks--
    process.stdout.write('\n' + Y('  ⚠ ') + D(`Failed to start task "${label}".\n\n`) + PROMPT)
  })
}

async function execute(intent: ClassifiedIntent, shellSigint?: () => void): Promise<number> {
  switch (intent.action) {

    case 'index':
      console.log(D('\n  ↳ Indexing your project…\n'))
      return await spawnSubcommand(['index'])

    case 'scan':
      console.log(D('\n  ↳ Scanning for vulnerabilities and malicious patterns…\n'))
      return await spawnSubcommand(['scan'])

    case 'watch':
      return await spawnWatch()

    case 'explain': {
      const file = intent.args.file as string | undefined
      if (!file) {
        console.log(Y('\n  Which file should I explain? e.g. "explain src/app.ts"\n'))
        return 1
      }
      console.log(D(`\n  ↳ Explaining ${file}…\n`))
      return await spawnSubcommand(['explain', file])
    }

    case 'review': {
      const args = ['review']
      if (intent.args.commit) args.push('--commit', intent.args.commit as string)
      if (intent.args.from)   args.push('--from',   intent.args.from   as string)
      if (intent.args.staged) args.push('--staged')
      console.log(D('\n  ↳ Running code review…\n'))
      return await spawnSubcommand(args)
    }

    case 'docs': {
      const file = intent.args.file as string | undefined
      if (!file) {
        console.log(Y('\n  Which file should I document? e.g. "docs src/parser.ts"\n'))
        return 1
      }
      console.log(D(`\n  ↳ Generating documentation for ${file}…\n`))
      return await spawnSubcommand(['docs', file])
    }

    case 'askf': {
      const task = intent.args.task as string
      console.log(D('\n  ↳ Task started in background — keep using the shell.\n'))
      spawnBackground(['askf', task], task)
      return 0
    }

    case 'ask': {
      const question = intent.args.question as string
      console.log(D('\n  ↳ Looking up context… Press Ctrl+C to cancel.\n'))
      if (shellSigint) return await spawnInterruptible(['ask', question], shellSigint)
      return await spawnSubcommand(['ask', question])
    }

    case 'log':
      console.log(D('\n  ↳ Loading activity log…\n'))
      return await spawnSubcommand(['log'])

    case 'undo':
      console.log(D('\n  ↳ Reverting last fix…\n'))
      return await spawnSubcommand(['undo'])

    case 'help':
      printShellHelp()
      return 0

    case 'exit':
      return 0

    case 'unknown':
      console.log(
        Y('\n  Not sure what you meant. ') +
        D('I can help with:\n') +
        D('  index · scan · watch · explain <file> · review · docs <file>\n') +
        D('  questions about your project · log · undo · help · exit\n')
      )
      return 1

    default:
      return 1
  }
}

function printShellHelp(): void {
  const w = (phrase: string, desc: string) =>
    `  ${A(phrase.padEnd(36))}${D(desc)}`

  console.log('')
  console.log(D('  What I can do for you:'))
  console.log('')
  console.log(w('"index my project"',        'Learn your codebase and docs'))
  console.log(w('"scan"',                    'Check for vulnerabilities and malware'))
  console.log(w('"watch"',                   'Monitor terminal errors and fix them automatically'))
  console.log(w('"explain src/app.ts"',      'Explain a file in plain English'))
  console.log(w('"review my last commit"',   'AI code review of the latest commit'))
  console.log(w('"docs src/utils.ts"',       'Generate Markdown API documentation'))
  console.log(w('"create a login endpoint"',  'Create or edit files for a given task'))
  console.log(w('"<any question>"',          'Ask anything about the project'))
  console.log(w('"log"',                     'Show Uneven activity history'))
  console.log(w('"undo"',                    'Revert the last fix that was applied'))
  console.log(w('"exit"',                    'Leave the interactive shell'))
  console.log('')
  console.log(D('  Tip: all CLI subcommands still work directly (uneven-ai watch, etc.)'))
  console.log('')
}

function printWelcome(brain: string): void {
  const W = 52
  const line1 = `◈  U N E V E N   A I   v${pkg.version}`
  const line2 = `Agent: Snatchy (Senior Engineer)`
  const line3 = `Brain: ${brain}`
  
  console.log('')
  console.log(A(`  ╭${'─'.repeat(W)}╮`))
  console.log(A('  │') + ' '.repeat(W) + A('│'))
  console.log(A('  │  ') + chalk.hex('#e8edf5')(line1.padEnd(W - 4)) + A('  │'))
  console.log(A('  │  ') + D(line2.padEnd(W - 4)) + A('  │'))
  console.log(A('  │  ') + D(line3.padEnd(W - 4)) + A('  │'))
  console.log(A('  │') + ' '.repeat(W) + A('│'))
  console.log(A(`  ╰${'─'.repeat(W)}╯`))
  console.log('')
  console.log('')
  console.log('')
  console.log('')
  console.log('')
  console.log(D('  How can I help you today? (type "help" or "exit")'))
  console.log('')
}

export async function shellCommand(): Promise<void> {
  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    const activeBrain = brainLabel(config.brain.provider, config.brain.model)

    let subcommandRunning = false
    let pendingIndex = false

    const fw = new FileWatcher({ paths: [join(root, 'uneven.config.ts')] }, new (await import('../../infrastructure/io/logger/index.js')).Logger('.uneven/logs/main.md'))
    fw.on('change', () => {
      if (subcommandRunning) return // Let the subcommand handle it if it's long-running (watch/analyze)
      pendingIndex = true
      // Print nicely over the current prompt if readline is waiting
      process.stdout.write('\n\n' + Y('  [Config] ') + D('uneven.config.ts modificado. Pressione Enter para recarregar o índice.\n') + PROMPT)
    })
    await fw.start()

    // Take over SIGINT so Ctrl+C inside the shell shows a hint instead of exiting.
    // Individual subcommands manage their own SIGINT while they are running.
    // Save existing listeners so we can restore them on exit.
    const prevSigintListeners = process.rawListeners('SIGINT').slice() as ((...a: any[]) => void)[]
    process.removeAllListeners('SIGINT')
    const shellSigint = () => { console.log(Y('\n\n  Type "exit" to leave the interactive shell.\n')) }
    process.on('SIGINT', shellSigint)

    printWelcome(activeBrain)

    // Short rolling history sent to the brain for context (last 3 exchanges = 6 turns).
    const history: BrainTurn[] = []
    const MAX_HISTORY = 6

    for (;;) {
      // Fresh readline each iteration so stdin is free for child processes between prompts.
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      let input: string

      try {
        input = await rl.question(PROMPT)
      } catch {
        // EOF (Ctrl+D) — exit cleanly
        console.log(D('\n  Goodbye!\n'))
        process.removeListener('SIGINT', shellSigint)
        for (const fn of prevSigintListeners) process.on('SIGINT', fn)
        break
      } finally {
        rl.close()
      }

      input = input.trim()
      if (!input) continue

      const { intent, message } = await classify(input, history)

      // Update history before execution so the brain has context for the next turn.
      history.push({ role: 'user', content: input })
      if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)

      if (intent.action === 'exit') {
        console.log(D('\n  Goodbye!\n'))
        process.removeListener('SIGINT', shellSigint)
        for (const fn of prevSigintListeners) process.on('SIGINT', fn)
        break
      }

      if (pendingIndex) {
        pendingIndex = false
        console.log(A('\n  ◈ ') + D('Sincronizando novas configurações (index)...'))
        subcommandRunning = true
        await spawnSubcommand(['index'])
        subcommandRunning = false
      }

      // Print brain's conversational reply when available; skip if it's just a hint repeat.
      if (message) {
        console.log('')
        console.log(A('  ◈ ') + chalk.hex('#e8edf5')(message))
      }

      subcommandRunning = true
      const code = await execute(intent, shellSigint)
      subcommandRunning = false

      if (code === 0) {
        const hint = HINTS[intent.action]
        if (hint) {
          console.log('')
          console.log(G('  ◈ ') + D(hint))
          console.log('')
        }
      }
    }
    await fw.stop()
  } catch (error) {
    handleCommandError(error, 'Shell failed')
  }
}

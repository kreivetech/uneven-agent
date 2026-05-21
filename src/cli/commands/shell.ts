import { createInterface } from 'readline/promises'
import { spawn }           from 'child_process'
import { readFileSync }    from 'fs'
import { readFile, writeFile, mkdir, access } from 'fs/promises'
import { join, dirname, resolve, relative, normalize, sep as pathSeparator } from 'path'
import { fileURLToPath }   from 'url'
import chalk               from 'chalk'
import { type ClassifiedIntent, type ShellAction } from '../shell/intent-classifier.js'
import { classify, type BrainTurn }                from '../shell/brain-classifier.js'

import { loadConfig, brainLabel, findProjectRoot } from '../../infrastructure/utils/config-loader.js'
import { FileWatcher } from '../../infrastructure/io/file-watcher.js'
import { handleCommandError } from '../errors.js'

import { Uneven } from '../../index.js'
import { buildExplainPrompt } from '../../application/orchestration/engine/explain.js'
import { buildDocsPrompt } from './docs.js'
import { getContext } from '../../infrastructure/adapters/bridge.js'
import { buildPrompt as buildAskfPrompt, parseFilesWithId, parseFiles } from './askf.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
let pkg = { version: '1.10.4' }
try {
  pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf-8'))
} catch {
  // Graceful fallback when bundled as opaque standalone binary via Bun compile
}

const A = (s: string) => chalk.hex('#a8c8ff')(s)   // ice blue  — accent
const D = (s: string) => chalk.hex('#6b7a96')(s)   // dim grey
const G = (s: string) => chalk.hex('#00ff8c')(s)   // green
const Y = (s: string) => chalk.yellow(s)
const C = (s: string) => chalk.hex('#e8edf5')(s)   // bright text
const R = (s: string) => chalk.red(s)

const PROMPT = A('  › ')

const MAX_HISTORY = 6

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
    const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
    const child = spawn(process.execPath, isBunCompiled ? args : [process.argv[1], ...args], {
      stdio: 'inherit',
      env:   process.env,
    })
    child.on('close', (code) => resolve(code ?? 0))
    child.on('error', () => resolve(1))
  })
}

// spawnInterruptible removed as interactive shell now queries uneven programmatically in-process

async function spawnWatch(): Promise<number> {
  console.log(D('\n  Starting watcher… Press Ctrl+C to stop and return to the shell.\n'))

  return new Promise(resolve => {
    const isBunCompiled = process.argv[1]?.startsWith('/$bunfs/')
    const child = spawn(process.execPath, isBunCompiled ? ['watch'] : [process.argv[1], 'watch'], {
      stdio: 'inherit',
      env:   process.env,
    })

    const onSigint = () => child.kill('SIGTERM')
    process.on('SIGINT', onSigint)

    child.on('close', (code) => { process.off('SIGINT', onSigint); resolve(code ?? 0) })
    child.on('error', () => { process.off('SIGINT', onSigint); resolve(1) })
  })
}

// spawnBackground removed as askf tasks now run programmatically in-process inside the shell

async function execute(intent: ClassifiedIntent, uneven: Uneven, root: string, rl: any, history: BrainTurn[]): Promise<number> {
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
      const { license } = await import('../../infrastructure/index.js')
      await license.requirePro()

      console.log(D(`\n  ↳ Explaining ${file}…\n`))
      try {
        const absPath = resolve(root, file)
        const content = await readFile(absPath, 'utf-8')
        const relPath = relative(root, absPath)
        const prompt = buildExplainPrompt(relPath, content, '')

        console.log(D('  ┌─ Response'))
        process.stdout.write(D('  │  '))
        const answer = await uneven.ask(prompt, (token) => {
          const parts = token.split('\n')
          for (let i = 0; i < parts.length; i++) {
            if (i > 0) process.stdout.write('\n' + D('  │  '))
            process.stdout.write(C(parts[i]))
          }
        }, undefined, getContext('explain'))
        history.push({ role: 'assistant', content: answer })
        if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)
        process.stdout.write('\n')
        console.log(D('  └─ Done'))
        if (uneven.lastTokensUsed) {
          console.log(D(`     [Tokens used: ${uneven.lastTokensUsed}]`))
        }
        return 0
      } catch (error) {
        console.log(R(`  Failed to explain ${file}: ${error}`))
        return 1
      }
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
      const { license } = await import('../../infrastructure/index.js')
      await license.requirePro()

      console.log(D(`\n  ↳ Generating documentation for ${file}…\n`))
      try {
        const absPath = resolve(root, file)
        const content = await readFile(absPath, 'utf-8')
        const relPath = relative(root, absPath)
        const prompt = buildDocsPrompt(relPath, content, '', 'md')

        console.log(D('  ┌─ Response'))
        process.stdout.write(D('  │  '))
        const answer = await uneven.ask(prompt, (token) => {
          const parts = token.split('\n')
          for (let i = 0; i < parts.length; i++) {
            if (i > 0) process.stdout.write('\n' + D('  │  '))
            process.stdout.write(C(parts[i]))
          }
        }, undefined, getContext('docs'))
        history.push({ role: 'assistant', content: answer })
        if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)
        process.stdout.write('\n')
        console.log(D('  └─ Done'))
        if (uneven.lastTokensUsed) {
          console.log(D(`     [Tokens used: ${uneven.lastTokensUsed}]`))
        }
        return 0
      } catch (error) {
        console.log(R(`  Failed to generate documentation for ${file}: ${error}`))
        return 1
      }
    }

    case 'askf': {
      const task = intent.args.task as string
      if (!task) {
        console.log(Y('\n  What task should I execute? e.g. "askf create an index.html file"\n'))
        return 1
      }

      const { license } = await import('../../infrastructure/index.js')
      await license.requirePro()

      const sessionId = Math.random().toString(36).substring(2, 8).toUpperCase()
      const ora = (await import('ora')).default
      const spinner = ora({ text: D(`Running task: ${task}…`), color: 'blue' }).start()

      try {
        const prompt = buildAskfPrompt(task, sessionId)
        let answer = ''

        answer = await uneven.ask(prompt, () => {
          if (spinner.text !== D('Generating files...')) {
            spinner.text = D('Generating files...')
          }
        }, undefined, getContext('askf'))

        spinner.stop()
        history.push({ role: 'assistant', content: answer })
        if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)

        let files = parseFilesWithId(answer, sessionId)
        if (files.length === 0) files = parseFiles(answer)

        if (files.length > 0) {
          console.log('')
          console.log(A('  ◈ ') + D(`Requested ${files.length} file${files.length > 1 ? 's' : ''}...`))
          console.log('')

          let overwriteAll = false

          for (const file of files) {
            const safeFilename = normalize(file.filename).replace(/^(\.\.(\/|\\|$))+/, '')
            const filePath = resolve(root, safeFilename)

            if (!filePath.startsWith(root + pathSeparator)) {
              console.log(Y('  ⚠ ') + D(`Skipping unsafe path: ${file.filename}`))
              continue
            }

            const dir = dirname(filePath)

            let exists = false
            try {
              await access(filePath)
              exists = true
            } catch {}

            if (exists && !overwriteAll) {
              const choice = (await rl.question(Y('  ? ') + D(`File ${file.filename} exists. Overwrite? [y/n/a] `))).toLowerCase().trim()
              if (choice === 'a') {
                overwriteAll = true
              } else if (choice !== 'y') {
                console.log(D(`     Skipping ${file.filename}`))
                continue
              }
            }

            await mkdir(dir, { recursive: true })
            await writeFile(filePath, file.content, 'utf-8')
            await uneven.incrementalIndex.markIndexed(filePath, [])

            const sizeKb = (Buffer.byteLength(file.content, 'utf-8') / 1024).toFixed(1)
            console.log(G('  ✓ ') + C(file.filename) + D(` (${sizeKb} KB)`))
          }
          await uneven.incrementalIndex.save()
          console.log('')

          const explanation = answer
            .replace(new RegExp(`FILE_${sessionId}:\\s*\\S+\\n\`\`\`[\\w]*\\n[\\s\\S]*?\\n\`\`\`\\s*END_FILE_${sessionId}\\n?`, 'g'), '')
            .trim()

          if (explanation) {
            console.log(A('  ◈ ') + D('Summary:'))
            for (const line of explanation.split('\n')) {
              console.log(D(`    ${line}`))
            }
            console.log('')
          }
        }
        if (uneven.lastTokensUsed) {
          console.log(D(`  [Tokens used: ${uneven.lastTokensUsed}]`))
          console.log('')
        }
        return 0
      } catch (error) {
        console.log(R(`  Failed to run task: ${error}`))
        return 1
      }
    }

    case 'ask': {
      const question = intent.args.question as string
      console.log(D('\n  ↳ Looking up context… Press Ctrl+C to cancel.\n'))
      try {
        console.log(D('  ┌─ Response'))
        process.stdout.write(D('  │  '))
        const answer = await uneven.ask(question, (token) => {
          const parts = token.split('\n')
          for (let i = 0; i < parts.length; i++) {
            if (i > 0) process.stdout.write('\n' + D('  │  '))
            process.stdout.write(C(parts[i]))
          }
        }, history, getContext('ask'))
        history.push({ role: 'assistant', content: answer })
        if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)
        process.stdout.write('\n')
        console.log(D('  └─ Done'))
        if (uneven.lastTokensUsed) {
          console.log(D(`     [Tokens used: ${uneven.lastTokensUsed}]`))
        }
        return 0
      } catch (error) {
        console.log(R(`  Failed to answer: ${error}`))
        return 1
      }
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

    case 'none':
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
  let uneven: Uneven | undefined
  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    const activeBrain = brainLabel(config.brain.provider, config.brain.model)

    uneven = new Uneven(config, root)
    await uneven.init()

    const incrementalIndex = new (await import('../../application/orchestration/incremental-index.js')).IncrementalIndex(root)
    let filesMap = ''
    try {
      await incrementalIndex.pruneDeletedFiles()
      filesMap = incrementalIndex.getFilesMap(root)
    } catch {
      // Index empty or not built yet
    }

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

    // Take over SIGINT so Ctrl+C exits the shell cleanly.
    const shellSigint = () => {
      if (uneven && uneven.totalTokensUsed > 0) {
        console.log(D(`\n  [Total tokens used in this session: ${uneven.totalTokensUsed}]`))
      }
      console.log(D('\n  Goodbye!\n'))
      fw.stop().finally(() => {
        uneven?.stop().finally(() => process.exit(0))
      })
    }
    process.removeAllListeners('SIGINT')
    process.on('SIGINT', shellSigint)

    printWelcome(activeBrain)

    // Short rolling history sent to the brain for context (last 3 exchanges = 6 turns).
    const history: BrainTurn[] = []

    for (;;) {
      // Fresh readline each iteration so stdin is free for child processes between prompts.
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      let input: string

      try {
        input = await rl.question(PROMPT)
      } catch {
        // EOF (Ctrl+D) — exit cleanly
        if (uneven && uneven.totalTokensUsed > 0) {
          console.log(D(`\n  [Total tokens used in this session: ${uneven.totalTokensUsed}]`))
        }
        console.log(D('\n  Goodbye!\n'))
        rl.close()
        break
      }

      input = input.trim()
      if (!input) {
        rl.close()
        continue
      }

      const { intent, message } = await classify(input, history, filesMap)

      // Update history before execution so the brain has context for the next turn.
      history.push({ role: 'user', content: input })
      if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)

      if (intent.action === 'exit') {
        if (uneven && uneven.totalTokensUsed > 0) {
          console.log(D(`\n  [Total tokens used in this session: ${uneven.totalTokensUsed}]`))
        }
        console.log(D('\n  Goodbye!\n'))
        rl.close()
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
        history.push({ role: 'assistant', content: message })
        if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)
      }

      subcommandRunning = true
      const code = await execute(intent, uneven, root, rl, history)
      subcommandRunning = false

      rl.close()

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
  } finally {
    if (uneven) await uneven.stop()
  }
}

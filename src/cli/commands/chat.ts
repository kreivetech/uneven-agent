import * as readline from 'readline/promises'
import { readFileSync } from 'fs'
import { resolve, join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot, brainLabel, Logger } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'
import { ResourceGuardian } from '../../domain/index.js'
import { t, blank, center, box } from '../theme.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'
import { getContext } from '../../infrastructure/adapters/bridge.js'

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

const __dirname = dirname(fileURLToPath(import.meta.url))
let pkg = { version: '1.10.0' }
try {
  pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf-8'))
} catch {
  // Graceful fallback when bundled as opaque standalone binary via Bun compile
}

export const MAX_HISTORY_TURNS = 10

export function buildConversationContext(history: ConversationTurn[]): string {
  if (history.length === 0) return ''
  const lines = history.map(turn =>
    turn.role === 'user'
      ? `User: ${turn.content}`
      : `Assistant: ${turn.content}`
  )
  return '\n## CONVERSATION HISTORY\n\n' + lines.join('\n') + '\n'
}

export async function chatCommand(
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const root = await findProjectRoot()
  const config = await loadConfig(undefined, root, 'chat')
  if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
  if (options.model) config.brain.model = options.model

  const uneven = new Uneven(config, root)
  const logPath = resolve(root, '.uneven/logs/guardian.md')
  const guardian = new ResourceGuardian(new Logger(logPath))

  try {
    await uneven.init()
  } catch (error) {
    handleCommandError(error, 'Chat failed')
  }

  const { provider, model } = config.brain
  blank()
  box.welcome(pkg.version, brainLabel(provider, model))
  console.log('\n'.repeat(5))
  console.log(t.dim('  How can I help you today? (type "help" or "exit")'))
  blank()

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const history: ConversationTurn[] = []

  guardian.start((reason) => {
    blank()
    console.log(t.rust(`  Safety interrupt: ${reason}`))
    blank()
    process.exit(0)
  })

  const cleanup = () => {
    guardian.stop()
    rl.close()
  }

  process.on('SIGINT', () => {
    blank()
    console.log(t.dim('  Goodbye.'))
    blank()
    cleanup()
    process.exit(0)
  })

  try {
    for (;;) {
      let question: string
      try {
        question = (await rl.question(t.accent('  › '))).trim()
      } catch {
        // readline closed (Ctrl+D)
        break
      }

      if (!question) continue
      if (question.toLowerCase() === 'exit' || question.toLowerCase() === 'quit') break

      blank()
      console.log(t.dim('  ┌─ Response'))
      process.stdout.write(t.dim('  │  '))

      let streamingStarted = false
      let answer = ''

      const { StreamRenderer } = await import('../utils/stream-renderer.js')
      const renderer = new StreamRenderer({ color: t.crystal })

      try {
        answer = await uneven.ask(question, (token) => {
          streamingStarted = true
          renderer.push(token)
        }, history, getContext('chat'))
        await renderer.flush()
      } catch (error) {
        process.stdout.write('\n')
        console.log(t.dim('  └─ Error'))
        const sanitized = sanitizeEngineError(error)
        console.log(t.rust(`  ✗ ${sanitized}`))
        blank()
        continue
      }

      if (streamingStarted) {
        process.stdout.write('\n')
      } else {
        process.stdout.write(t.crystal(answer) + '\n')
      }

      const turnLabel = history.length / 2 + 1
      const remaining = MAX_HISTORY_TURNS - history.length - 2
      const hint = remaining > 0
        ? t.dim(`turn ${turnLabel} · ${remaining} turns until oldest context drops`)
        : t.dim(`turn ${turnLabel} · history window full`)

      console.log(t.dim('  └─ Done  ') + hint)
      blank()

      history.push({ role: 'user', content: question })
      history.push({ role: 'assistant', content: answer })
      if (history.length > MAX_HISTORY_TURNS) {
        history.splice(0, history.length - MAX_HISTORY_TURNS)
      }
    }
  } finally {
    cleanup()
  }

  console.log(t.dim('  Goodbye.'))
  blank()
}

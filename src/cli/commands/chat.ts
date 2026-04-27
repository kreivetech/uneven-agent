/**
 * Chat command
 *
 * Interactive multi-turn conversation with Uneven's LLM.
 * Keeps conversation history in-memory for the session so follow-up questions
 * have access to prior context without the user repeating themselves.
 */

import * as readline from 'readline/promises'
import { Uneven } from '../../index.js'
import { loadConfig, brainLabel } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { Logger } from '../../infrastructure/index.js'
import { t, blank } from '../theme.js'

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

/** Maximum number of turns kept in the rolling history window. */
export const MAX_HISTORY_TURNS = 10

/**
 * Builds the conversation history section injected into the LLM prompt.
 * Returns an empty string when history is empty (no-op for single-turn asks).
 */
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
  const { findProjectRoot } = await import('../../infrastructure/index.js')
  const root = await findProjectRoot()
  const config = await loadConfig(undefined, root)
  if (options.provider) config.brain.provider = options.provider as any
  if (options.model) config.brain.model = options.model

  const uneven = new Uneven(config, root)
  
  let guardianLogPath = '.uneven/logs/guardian.md'
  const path = await import('path')
  if (!path.isAbsolute(guardianLogPath)) guardianLogPath = path.resolve(root, guardianLogPath)
  
  const guardian = new ResourceGuardian(new Logger(guardianLogPath))

  try {
    await uneven.init()
  } catch (error) {
    console.error(t.rust(`  ✗ Failed to initialize: ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }

  const { provider, model } = config.brain
  blank()
  console.log(t.dim('  ┌────────────────────────────────────────────────────┐'))
  console.log(t.dim('  │  ') + t.accentBold('Uneven AI — Chat Mode') + t.dim('                          │'))
  console.log(t.dim('  │  ') + t.dim(`brain: ${brainLabel(provider, model)}`.padEnd(51)) + t.dim('│'))
  console.log(t.dim('  │  ') + t.dim("Type your question. 'exit' or Ctrl+C to quit.".padEnd(51)) + t.dim('│'))
  console.log(t.dim('  └────────────────────────────────────────────────────┘'))
  blank()

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

  const history: ConversationTurn[] = []

  guardian.start((reason) => {
    blank()
    console.log(t.rust(`  Safety interrupt: ${reason}`))
    blank()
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
    // eslint-disable-next-line no-constant-condition
    while (true) {
      let question: string
      try {
        question = (await rl.question(t.accent('  You › '))).trim()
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

      try {
        answer = await uneven.ask(question, (token) => {
          streamingStarted = true
          const parts = token.split('\n')
          for (let i = 0; i < parts.length; i++) {
            if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
            process.stdout.write(t.crystal(parts[i]))
          }
        }, history)
      } catch (error) {
        process.stdout.write('\n')
        console.log(t.dim('  └─ Error'))
        console.log(t.rust(`  ✗ ${error instanceof Error ? error.message : String(error)}`))
        blank()
        continue
      }

      if (streamingStarted) {
        process.stdout.write('\n')
      } else {
        // Non-streaming fallback
        process.stdout.write(t.crystal(answer) + '\n')
      }

      const turnLabel = history.length / 2 + 1
      const remaining = MAX_HISTORY_TURNS - history.length - 2
      const hint = remaining > 0
        ? t.dim(`turn ${turnLabel} · ${remaining} turns until oldest context drops`)
        : t.dim(`turn ${turnLabel} · history window full`)

      console.log(t.dim('  └─ Done  ') + hint)
      blank()

      // Append to history and trim to window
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

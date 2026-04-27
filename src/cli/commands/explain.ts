/**
 * Explain command
 *
 * Reads a source file and asks the LLM for a clear, code-oriented explanation.
 * Accepts an optional focus topic (positional arg) for targeted questions.
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { Logger } from '../../infrastructure/index.js'
import { t, blank } from '../theme.js'

/** Maximum file content sent to the LLM (characters). Larger files are truncated. */
export const MAX_FILE_CHARS = 15_000

/**
 * Truncates file content that exceeds MAX_FILE_CHARS, appending a marker
 * so the LLM knows the content was cut. Pure — suitable for unit testing.
 */
export function truncateFileContent(
  content: string,
  maxChars: number = MAX_FILE_CHARS
): string {
  if (content.length <= maxChars) return content
  return (
    content.slice(0, maxChars) +
    `\n\n[file truncated — showing first ${maxChars} of ${content.length} chars]`
  )
}

/**
 * Builds the LLM prompt for code explanation.
 * Pure — suitable for unit testing without LLM or file I/O.
 *
 * @param filePath - relative or absolute path shown in the prompt header
 * @param content  - raw file content (will be truncated if needed)
 * @param focus    - optional specific question/topic; if empty, a general overview is requested
 */
export function buildExplainPrompt(
  filePath: string,
  content: string,
  focus: string
): string {
  const truncated = truncateFileContent(content)

  const focusSection = focus.trim()
    ? `## Question\nExplain specifically: ${focus.trim()}\n`
    : `## Task\nProvide a clear explanation of this file covering:\n` +
      `1. What it does and why it exists\n` +
      `2. Key functions, classes, or exports and their responsibilities\n` +
      `3. Notable design decisions or patterns\n` +
      `4. Any potential issues or areas worth noting\n`

  return `You are a senior software engineer explaining code to a colleague. Be clear and concise.

## File: ${filePath}

\`\`\`
${truncated}
\`\`\`

---
${focusSection}`
}

export interface ExplainOptions {
  provider?: string
  model?: string
}

export async function explainCommand(
  filePath: string,
  focus: string = '',
  options: ExplainOptions = {}
): Promise<void> {
  const spinner = ora({ text: t.dim('Reading file…'), color: 'blue' }).start()

  // ── Read file ──────────────────────────────────────────────────────────────
  let content: string
  let absPath: string
  try {
    absPath = path.resolve(filePath)
    content = await fs.readFile(absPath, 'utf-8')
  } catch (error) {
    spinner.fail(chalk.red('✗ Could not read file'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }

  const lines = content.split('\n').length
  const kb = (Buffer.byteLength(content, 'utf-8') / 1024).toFixed(1)
  const relPath = path.relative(process.cwd(), absPath)
  const truncated = content.length > MAX_FILE_CHARS

  spinner.succeed(
    chalk.green(`✓ ${relPath}`) +
    chalk.dim(`  (${lines} lines, ${kb} KB${truncated ? ', truncated' : ''})`)
  )

  // ── LLM explanation ────────────────────────────────────────────────────────
  let guardian: InstanceType<typeof ResourceGuardian> | undefined
  try {
    const { findProjectRoot } = await import('../../infrastructure/index.js')
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    if (options.provider) config.brain.provider = options.provider as any
    if (options.model) config.brain.model = options.model

    const uneven = new Uneven(config, root)
    await uneven.init()

    let guardianLogPath = '.uneven/logs/guardian.md'
    if (!path.isAbsolute(guardianLogPath)) guardianLogPath = path.resolve(root, guardianLogPath)
    
    guardian = new ResourceGuardian(new Logger(guardianLogPath))
    guardian.start((reason) => {
      console.error(t.rust(`\n  Safety interrupt: ${reason}`))
    })

    blank()
    console.log(t.dim('  ┌─ Explanation'))
    process.stdout.write(t.dim('  │\n  │  '))

    const prompt = buildExplainPrompt(relPath, content, focus)

    await uneven.ask(prompt, (token) => {
      const parts = token.split('\n')
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
        process.stdout.write(t.crystal(parts[i]))
      }
    })

    process.stdout.write('\n')
    console.log(t.dim('  └─ Done'))
    blank()
  } catch (error) {
    process.stdout.write('\n')
    console.log(t.dim('  └─ Error'))
    console.error(t.rust(`  ✗ ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  } finally {
    guardian?.stop()
  }
}

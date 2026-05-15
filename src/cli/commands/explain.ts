import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot, Logger } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { handleCommandError } from '../errors.js'
import { t, blank } from '../theme.js'
import { getContext } from '../../infrastructure/adapters/bridge.js'

export const MAX_FILE_CHARS = 15_000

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
  noGuardian?: boolean
}

export async function explainCommand(
  filePath: string,
  focus: string = '',
  options: ExplainOptions = {}
): Promise<void> {
  const spinner = ora({ text: t.dim('Reading file…'), color: 'blue' }).start()

  let content: string
  let absPath: string
  try {
    absPath = path.resolve(filePath)
    content = await fs.readFile(absPath, 'utf-8')
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Could not read file')
    return
  }

  const lines = content.split('\n').length
  const kb = (Buffer.byteLength(content, 'utf-8') / 1024).toFixed(1)
  const relPath = path.relative(process.cwd(), absPath)
  const truncated = content.length > MAX_FILE_CHARS

  spinner.succeed(
    chalk.green(`✓ ${relPath}`) +
    chalk.dim(`  (${lines} lines, ${kb} KB${truncated ? ', truncated' : ''})`)
  )

  let guardian: InstanceType<typeof ResourceGuardian> | undefined
  let uneven: Uneven | undefined

  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root, 'explain')
    if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
    if (options.model) config.brain.model = options.model

    uneven = new Uneven(config, root)
    await uneven.init()

    if (!options.noGuardian) {
      const logPath = path.resolve(root, '.uneven/logs/guardian.md')
      guardian = new ResourceGuardian(new Logger(logPath))
      guardian.start((reason) => {
        console.error(t.rust(`\n  Safety interrupt: ${reason}`))
        console.error(t.dim('  (Use --no-guardian to bypass resource limits)'))
        process.exit(0)
      })
    } else {
      console.log(t.dim('  ◈ ResourceGuardian disabled (unlimited CPU/RAM usage)'))
    }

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
    }, undefined, getContext('explain'))

    process.stdout.write('\n')
    console.log(t.dim('  └─ Done'))
    blank()
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Explanation failed')
  } finally {
    if (uneven) await uneven.stop()
    guardian?.stop()
  }
}

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig, Logger, findProjectRoot } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { handleCommandError } from '../errors.js'
import { t, blank } from '../theme.js'
import { getContext } from '../../infrastructure/adapters/bridge.js'

export type DocsFormat = 'md' | 'jsdoc'

export const MAX_DOCS_FILE_CHARS = 15_000

export function truncateDocsContent(
  content: string,
  maxChars: number = MAX_DOCS_FILE_CHARS
): string {
  if (content.length <= maxChars) return content
  return (
    content.slice(0, maxChars) +
    `\n\n[file truncated — showing first ${maxChars} of ${content.length} chars]`
  )
}

export function buildDocsPrompt(
  filePath: string,
  content: string,
  symbol: string,
  format: DocsFormat
): string {
  const truncated = truncateDocsContent(content)
  const target = symbol.trim()
    ? `the \`${symbol.trim()}\` symbol (function, class, or interface)`
    : 'all exported symbols'

  const taskSection = format === 'jsdoc'
    ? `Generate complete TSDoc/JSDoc documentation comments for ${target}.

Requirements:
- Use /** ... */ block comment style (TSDoc-compatible)
- Include @param with name, type, and description for every parameter
- Include @returns with return type and a practical description
- Include @throws if the function can throw, with the error type
- Include one @example with a realistic usage snippet
- Keep descriptions concise but informative — no filler phrases
- Output: for each symbol, the TSDoc block immediately followed by the function/class/interface signature on the next line (no other code)`
    : `Generate Markdown API documentation for ${target}.

Requirements:
- Use ## as heading level for each exported symbol
- List parameters in a markdown table: Name | Type | Required | Description
- Include return type and a practical description
- Include a \`\`\`typescript example\`\`\` code block with realistic usage
- Note any exceptions that can be thrown
- Keep descriptions concrete and actionable — no filler phrases
- Output: clean Markdown ready to be published in a docs site`

  return `You are a TypeScript documentation expert generating production-quality API docs.

## File: ${filePath}

\`\`\`typescript
${truncated}
\`\`\`

---
## Task
${taskSection}`
}

export interface DocsOptions {
  format?: DocsFormat
  out?: string
  provider?: string
  model?: string
}

export async function docsCommand(
  filePath: string,
  symbol: string = '',
  options: DocsOptions = {}
): Promise<void> {
  const format: DocsFormat = options.format ?? 'md'
  const spinner = ora({ text: t.dim('Reading file…'), color: 'blue' }).start()

  let content: string
  let absPath: string
  try {
    absPath = path.resolve(filePath)
    content = await fs.readFile(absPath, 'utf-8')
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Could not read file')
  }

  const lines = content.split('\n').length
  const kb = (Buffer.byteLength(content, 'utf-8') / 1024).toFixed(1)
  const relPath = path.relative(process.cwd(), absPath)
  const truncated = content.length > MAX_DOCS_FILE_CHARS

  const targetLabel = symbol.trim() ? `  symbol: ${symbol}` : '  all exports'
  spinner.succeed(
    chalk.green(`✓ ${relPath}`) +
    chalk.dim(`  (${lines} lines, ${kb} KB${truncated ? ', truncated' : ''})`) +
    chalk.dim(targetLabel)
  )

  let guardian: InstanceType<typeof ResourceGuardian> | undefined
  let docsText = ''
  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root, 'docs')
    if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
    if (options.model) config.brain.model = options.model

    const uneven = new Uneven(config)
    await uneven.init()

    guardian = new ResourceGuardian(new Logger('./.uneven/logs/guardian.md'))
    guardian.start((reason) => {
      console.error(t.rust(`\n  Safety interrupt: ${reason}`))
      process.exit(0)
    })

    blank()
    const modeLabel = format === 'jsdoc' ? 'TSDoc' : 'Markdown'
    console.log(t.dim(`  ┌─ Documentation  [${modeLabel}]`))
    process.stdout.write(t.dim('  │\n  │  '))

    const prompt = buildDocsPrompt(relPath, content, symbol, format)

    docsText = await uneven.ask(prompt, (token) => {
      const parts = token.split('\n')
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
        process.stdout.write(t.crystal(parts[i]))
      }
    }, undefined, getContext('docs'))

    process.stdout.write('\n')
    console.log(t.dim('  └─ Done'))
    if (uneven.lastTokensUsed) {
      console.log(t.dim(`  [Tokens used: ${uneven.lastTokensUsed}]`))
    }
    blank()
  } catch (error) {
    process.stdout.write('\n')
    console.log(t.dim('  └─ Error'))
    handleCommandError(error, 'Documentation failed')
  } finally {
    guardian?.stop()
  }

  if (options.out) {
    const outPath = path.resolve(options.out)
    await fs.mkdir(path.dirname(outPath), { recursive: true })
    await fs.writeFile(outPath, docsText, 'utf-8')
    console.log(t.accent(`  Saved: ${path.relative(process.cwd(), outPath)}`))
    blank()
  }
}

/**
 * Review command (Pro)
 *
 * AI-powered code review over git diffs. Supports current working-tree
 * changes, commit ranges, single commits, and staged-only diffs.
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig, brainLabel } from '../../infrastructure/index.js'
import { GitManager } from '../../infrastructure/index.js'
import { Logger } from '../../infrastructure/index.js'
import { t, blank } from '../theme.js'

/** Maximum diff length sent to the LLM (characters). Larger diffs are truncated. */
export const MAX_DIFF_CHARS = 12_000

export interface DiffStats {
  filesChanged: number
  linesAdded: number
  linesRemoved: number
}

/**
 * Parses a unified diff string and returns file/line-change counts.
 * Pure function — suitable for unit testing without git.
 */
export function parseDiffStats(diff: string): DiffStats {
  const files = new Set<string>()
  let linesAdded = 0
  let linesRemoved = 0

  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/'))       files.add(line.slice(6))
    else if (line.startsWith('+') && !line.startsWith('+++')) linesAdded++
    else if (line.startsWith('-') && !line.startsWith('---')) linesRemoved++
  }

  return { filesChanged: files.size, linesAdded, linesRemoved }
}

/**
 * Builds the LLM prompt for code review.
 * Pure function — suitable for unit testing without LLM.
 */
export function buildReviewPrompt(diff: string, context: string): string {
  const truncated = diff.length > MAX_DIFF_CHARS
    ? diff.slice(0, MAX_DIFF_CHARS) + '\n\n[diff truncated — showing first ' + MAX_DIFF_CHARS + ' chars]'
    : diff

  return `You are a senior software engineer performing a thorough code review.
Analyze the following git diff and provide structured, actionable feedback.

Format your response exactly as:

## Summary
[1–3 sentences describing what the diff does overall]

## Findings
[For each issue, use this format:]
**[SEVERITY] category — path/to/file[:line]**
What the problem is and why it matters.
> Suggestion: concrete fix or improvement

Severities: CRITICAL · HIGH · MEDIUM · LOW · INFO
Categories: bug · security · performance · style · maintainability

If there are no issues write: ✓ No issues found.

## Verdict
[APPROVE | REQUEST CHANGES | NEEDS DISCUSSION] — one sentence rationale

---
${context ? `## Context\n${context}\n\n---\n` : ''}
## Diff to Review

\`\`\`diff
${truncated}
\`\`\``
}

export interface ReviewOptions {
  from?: string
  commit?: string
  staged?: boolean
  report?: boolean
  provider?: string
  model?: string
  context?: string
}

export async function reviewCommand(options: ReviewOptions = {}): Promise<void> {
  const { license, findProjectRoot } = await import('../../infrastructure/index.js')
  await license.requirePro()
  const root = await findProjectRoot()
  const config = await loadConfig(undefined, root)
  if (options.provider) config.brain.provider = options.provider as any
  if (options.model) config.brain.model = options.model

  let logPath = '.uneven/logs/review.log.md'
  if (!path.isAbsolute(logPath)) logPath = path.resolve(root, logPath)

  const logger = new Logger(logPath)
  const git = new GitManager(logger)

  if (!git.isGitRepo()) {
    console.error(chalk.red('  ✗ Not a git repository.'))
    process.exit(1)
  }

  // ── Fetch diff ──────────────────────────────────────────────────────────────
  const spinner = ora('Reading diff…').start()
  let diff: string
  let diffLabel: string

  try {
    diff = await git.getDiff({
      from:   options.from,
      commit: options.commit,
      staged: options.staged,
    })
    if (options.commit) {
      const info = await git.getCommitInfo(options.commit)
      diffLabel = `commit ${options.commit.slice(0, 8)} — ${info.subject}`
    } else if (options.staged) {
      diffLabel = 'staged changes'
    } else if (options.from) {
      diffLabel = `${options.from}..HEAD`
    } else {
      diffLabel = 'working tree vs HEAD'
    }
  } catch (error) {
    spinner.fail(chalk.red('✗ Failed to read diff'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }

  if (!diff.trim()) {
    spinner.warn(chalk.yellow('  No changes found in diff — nothing to review.'))
    process.exit(0)
  }

  const stats = parseDiffStats(diff)
  const truncated = diff.length > MAX_DIFF_CHARS

  spinner.succeed(
    chalk.green(`✓ Diff loaded: ${diffLabel}`) +
    chalk.dim(`  ${stats.filesChanged} file${stats.filesChanged !== 1 ? 's' : ''}, `) +
    t.green(`+${stats.linesAdded}`) +
    chalk.dim(' / ') +
    t.rust(`-${stats.linesRemoved}`)
  )

  if (truncated) {
    console.log(chalk.yellow(`  ⚠ Diff exceeds ${MAX_DIFF_CHARS.toLocaleString()} chars — truncated for review`))
  }

  // ── LLM review ──────────────────────────────────────────────────────────────
  const uneven = new Uneven(config, root)
  try {
    await uneven.init()
  } catch (error) {
    console.error(chalk.red(`  ✗ Failed to initialize LLM: ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }

  blank()
  console.log(
    t.dim('  ┌─ Code Review') +
    chalk.dim(`  [${brainLabel(config.brain.provider, config.brain.model)}]`)
  )
  process.stdout.write(t.dim('  │\n  │  '))

  let reviewText = ''
  try {
    reviewText = await uneven.ask(
      buildReviewPrompt(diff, options.context ?? ''),
      (token) => {
        const parts = token.split('\n')
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
          process.stdout.write(t.crystal(parts[i]))
        }
      }
    )
  } catch (error) {
    process.stdout.write('\n')
    console.log(t.dim('  └─ Error'))
    console.error(t.rust(`  ✗ ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }

  process.stdout.write('\n')
  console.log(t.dim('  └─ Done'))
  blank()

  // ── Optional report ─────────────────────────────────────────────────────────
  if (options.report) {
    const reportDir = path.join(process.cwd(), 'uneven-reports', 'reviews')
    await fs.mkdir(reportDir, { recursive: true })
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const reportPath = path.join(reportDir, `review-${timestamp}.md`)

    const header = [
      `# Code Review — ${diffLabel}`,
      `**Date:** ${new Date().toISOString()}`,
      `**Files:** ${stats.filesChanged}  **+${stats.linesAdded}** / **-${stats.linesRemoved}**`,
      `**Model:** ${brainLabel(config.brain.provider, config.brain.model)}`,
      '',
      '---',
      '',
    ].join('\n')

    await fs.writeFile(reportPath, header + reviewText, 'utf-8')
    console.log(t.accent(`  Report saved: ${path.relative(process.cwd(), reportPath)}`))
    blank()
  }
}

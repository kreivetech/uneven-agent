import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot, brainLabel, GitManager, Logger } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'
import { t, blank } from '../theme.js'
import { getContext } from '../../infrastructure/adapters/bridge.js'

export const MAX_DIFF_CHARS = 32_000

export interface DiffStats {
  filesChanged: number
  linesAdded: number
  linesRemoved: number
}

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
  const { license } = await import('../../infrastructure/index.js')
  await license.requirePro()
  const root = await findProjectRoot()
  const config = await loadConfig(undefined, root)
  if (options.provider) config.brain.provider = options.provider as typeof config.brain.provider
  if (options.model) config.brain.model = options.model

  const logPath = path.resolve(root, '.uneven/logs/review.log.md')

  const logger = new Logger(logPath)
  const git = new GitManager(logger)

  if (!git.isGitRepo()) {
    console.error(chalk.red('  [UE-01000002] ✗ Not a git repository.'))
    process.exit(1)
  }

  const spinner = ora('Reading diff…').start()
  let diff: string
  let diffLabel: string

  try {
    diff = await git.getDiff({
      from:   options.from,
      commit: options.commit,
      staged: options.staged,
      context: options.context ? parseInt(options.context) : 20,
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
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Review failed (diff)')
    return
  }

  if (!diff.trim()) {
    spinner.warn(chalk.yellow('  [UE-01000003] ⚠ No changes found in diff — nothing to review.'))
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

  let uneven: Uneven | undefined
  try {
    uneven = new Uneven(config, root)
    await uneven.init()

    blank()
    console.log(
      t.dim('  ┌─ Code Review') +
      chalk.dim(`  [${brainLabel(config.brain.provider, config.brain.model)}]`)
    )
    process.stdout.write(t.dim('  │\n  │  '))

    const { StreamRenderer } = await import('../utils/stream-renderer.js')
    const renderer = new StreamRenderer({ color: t.crystal })

    let reviewText = ''
    reviewText = await uneven.ask(
      buildReviewPrompt(diff, options.context ?? ''),
      (token) => {
        renderer.push(token)
      },
      undefined,
      getContext('review')
    )

    await renderer.flush()

    process.stdout.write('\n')
    console.log(t.dim('  └─ Done'))
    blank()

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
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Review failed')
  } finally {
    if (uneven) await uneven.stop()
  }
}

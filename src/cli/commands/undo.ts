/**
 * Undo command
 *
 * Reverts the last Uneven fix commit on the current branch.
 * Uses `git revert` (non-destructive — creates a new revert commit).
 */

import chalk from 'chalk'
import ora from 'ora'
import { GitManager } from '../../infrastructure/index.js'
import { Logger } from '../../infrastructure/index.js'

export async function undoCommand(options: {
  commit?: string
  list?: boolean
}): Promise<void> {
  const logger = new Logger('.uneven/log.md')
  const git = new GitManager(logger)

  if (!git.isGitRepo()) {
    console.log(chalk.red('✗ Not a Git repository. uneven-ai undo requires Git.'))
    process.exit(1)
  }

  // ── List recent Uneven commits ─────────────────────────────────────────────
  if (options.list) {
    const commits = await git.listFixCommits(20)

    if (commits.length === 0) {
      console.log(chalk.yellow('No Uneven fix commits found on current branch.'))
      return
    }

    console.log('')
    console.log(chalk.bold(`Uneven fix commits (${commits.length})`))
    console.log(chalk.dim('─'.repeat(60)))

    for (const c of commits) {
      const date = new Date(c.date).toLocaleString()
      console.log(`  ${chalk.cyan(c.hash.slice(0, 8))}  ${chalk.dim(date)}`)
      console.log(`    ${c.message.split('\n')[0]}`)
      console.log('')
    }

    console.log(chalk.dim(`Revert a specific commit: uneven-ai undo --commit <hash>`))
    console.log(chalk.dim(`Revert last fix: uneven-ai undo`))
    return
  }

  // ── Revert specific commit ─────────────────────────────────────────────────
  if (options.commit) {
    const spinner = ora(`Reverting commit ${options.commit.slice(0, 8)}...`).start()
    try {
      const result = await git.revertCommit(options.commit)
      spinner.succeed(chalk.green(`✓ Reverted ${result.revertedCommit.slice(0, 8)}`))
      console.log(chalk.dim(`  Revert commit: ${result.revertCommit.slice(0, 8)}`))
      console.log(chalk.dim(`  Branch: ${result.branch}`))
    } catch (error) {
      spinner.fail(chalk.red(`✗ ${error instanceof Error ? error.message : String(error)}`))
      process.exit(1)
    }
    return
  }

  // ── Revert last Uneven fix ─────────────────────────────────────────────────
  const spinner = ora('Reverting last Uneven fix...').start()
  try {
    const result = await git.undoLastFix()
    spinner.succeed(chalk.green(`✓ Reverted fix ${result.revertedCommit.slice(0, 8)}`))
    console.log(chalk.dim(`  Revert commit: ${result.revertCommit.slice(0, 8)}`))
    console.log(chalk.dim(`  Branch: ${result.branch}`))
    console.log('')
    console.log(chalk.dim(`To also restore the file snapshot: uneven-ai restore --list`))
  } catch (error) {
    spinner.fail(chalk.red(`✗ ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}

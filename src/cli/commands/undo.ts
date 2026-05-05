import chalk from 'chalk'
import ora from 'ora'
import { GitManager, Logger } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'

export async function undoCommand(options: {
  commit?: string
  list?: boolean
}): Promise<void> {
  try {
    const logger = new Logger('.uneven/log.md')
    const git = new GitManager(logger)

    if (!git.isGitRepo()) {
      console.log(chalk.red('  [UE-01000002] ✗ Not a Git repository. uneven-ai undo requires Git.'))
      process.exit(1)
    }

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

    if (options.commit) {
      const spinner = ora(`Reverting commit ${options.commit.slice(0, 8)}...`).start()
      try {
        const result = await git.revertCommit(options.commit)
        spinner.succeed(chalk.green(`✓ Reverted ${result.revertedCommit.slice(0, 8)}`))
        console.log(chalk.dim(`  Revert commit: ${result.revertCommit.slice(0, 8)}`))
        console.log(chalk.dim(`  Branch: ${result.branch}`))
      } catch (error) {
        if (spinner.isSpinning) spinner.stop()
        handleCommandError(error, 'Failed to revert commit')
      }
      return
    }

    const spinner = ora('Reverting last Uneven fix...').start()
    try {
      const result = await git.undoLastFix()
      spinner.succeed(chalk.green(`✓ Reverted fix ${result.revertedCommit.slice(0, 8)}`))
      console.log(chalk.dim(`  Revert commit: ${result.revertCommit.slice(0, 8)}`))
      console.log(chalk.dim(`  Branch: ${result.branch}`))
      console.log('')
      console.log(chalk.dim(`To also restore the file snapshot: uneven-ai restore --list`))
    } catch (error) {
      if (spinner.isSpinning) spinner.stop()
      handleCommandError(error, 'Failed to undo fix')
    }
  } catch (error) {
    handleCommandError(error, 'Undo failed')
  }
}

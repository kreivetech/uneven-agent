import chalk from 'chalk'
import ora from 'ora'
import { TestRunner } from '../../application/index.js'
import { Logger } from '../../infrastructure/index.js'
import { handleCommandError } from '../errors.js'

export async function testCommand(options: { file?: string }): Promise<void> {
  try {
    const logger = new Logger('.uneven/log.md')
    const runner = new TestRunner(logger)

    const { framework, command } = runner.detect()

    if (framework === 'unknown') {
      console.log(chalk.yellow('  [UE-01000010] ⚠ No test framework detected.'))
      console.log(chalk.dim('  Supported: Jest, Vitest, Mocha, Jasmine, Pytest, Cargo test, Go test, PHPUnit, RSpec'))
      process.exit(1)
    }

    const spinner = ora(
      `Running ${chalk.cyan(framework)} tests${options.file ? ` for ${options.file}` : ''}...`
    ).start()

    try {
      const result = await runner.run({ targetFile: options.file })

      if (result.passed) {
        spinner.succeed(
          chalk.green(`✓ ${result.passing}/${result.total} tests passed`) +
          chalk.dim(` [${framework}] ${result.duration}ms`)
        )
      } else {
        spinner.fail(
          chalk.red(`✗ ${result.failing}/${result.total} tests failed`) +
          chalk.dim(` [${framework}] ${result.duration}ms`)
        )

        if (result.failedTests.length > 0) {
          console.log('')
          console.log(chalk.bold('Failed tests:'))
          for (const t of result.failedTests.slice(0, 10)) {
            console.log(`  ${chalk.red('✗')} ${t}`)
          }
          if (result.failedTests.length > 10) {
            console.log(chalk.dim(`  ... and ${result.failedTests.length - 10} more`))
          }
        }

        if (result.skipped > 0) {
          console.log(chalk.dim(`\n  ${result.skipped} skipped`))
        }

        process.exit(1)
      }
    } catch (error) {
      if (spinner.isSpinning) spinner.stop()
      handleCommandError(error, 'Test run failed')
    }
  } catch (error) {
    handleCommandError(error, 'Test command failed')
  }
}

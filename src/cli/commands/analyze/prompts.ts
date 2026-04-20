import chalk from 'chalk'
import * as readline from 'readline/promises'

/**
 * Show a numbered list of tables and let the user pick which ones to analyze.
 */
export async function promptTableSelection(
  rl: readline.Interface,
  tables: string[]
): Promise<string[] | undefined> {
  console.log(chalk.hex('#a8c8ff')('  Select tables to analyze:'))
  console.log(chalk.dim('  Enter numbers separated by commas, or press Enter to use all.\n'))

  tables.forEach((t, i) => {
    console.log(chalk.dim(`    ${String(i + 1).padStart(3)}.  `) + chalk.hex('#e8edf5')(t))
  })

  console.log('')
  const answer = (await rl.question(
    chalk.hex('#a8c8ff')(`  Tables [1-${tables.length}] or Enter for all > `)
  )).trim()

  if (!answer) {
    console.log(chalk.dim('  → All tables selected\n'))
    return undefined
  }

  const indices = answer
    .split(/[,\s]+/)
    .map(s => parseInt(s.trim()))
    .filter(n => !isNaN(n) && n >= 1 && n <= tables.length)

  if (indices.length === 0) {
    console.log(chalk.dim('  → No valid selection — using all tables\n'))
    return undefined
  }

  const selected = indices.map(i => tables[i - 1])
  console.log(chalk.hex('#00ff8c')(`  → Selected: ${selected.join(', ')}\n`))
  return selected
}

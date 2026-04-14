/**
 * Restore command
 *
 * Reverts a file to its state before Uneven applied a fix.
 * Uses the snapshot system to restore from .uneven/snapshots/.
 */

import chalk from 'chalk'
import ora from 'ora'
import { SnapshotManager } from '../../domain/index.js'

export async function restoreCommand(options: {
  file?: string
  id?: string
  list?: boolean
}): Promise<void> {
  const snapshots = new SnapshotManager()

  // ── List mode ──────────────────────────────────────────────────────────────
  if (options.list) {
    const all = await snapshots.list(options.file)

    if (all.length === 0) {
      console.log(chalk.yellow('No snapshots found.'))
      if (options.file) {
        console.log(chalk.dim(`  File: ${options.file}`))
      }
      return
    }

    console.log('')
    console.log(chalk.bold(`Snapshots (${all.length})`))
    console.log(chalk.dim('─'.repeat(60)))

    for (const snap of all) {
      const date = new Date(snap.createdAt).toLocaleString()
      const sizeKb = (snap.size / 1024).toFixed(1)
      console.log(`  ${chalk.cyan(snap.id.slice(0, 8))}  ${chalk.dim(date)}  ${chalk.dim(sizeKb + 'KB')}`)
      console.log(`    ${chalk.dim('File:')}   ${snap.originalPath}`)
      console.log(`    ${chalk.dim('Reason:')} ${snap.reason}`)
      console.log('')
    }

    const usageMb = ((await snapshots.diskUsage()) / 1024 / 1024).toFixed(2)
    console.log(chalk.dim(`Total: ${all.length} snapshots, ${usageMb} MB`))
    console.log('')
    console.log(chalk.dim(`Restore with: uneven-ai restore --id <id>`))
    console.log(chalk.dim(`Restore latest for a file: uneven-ai restore --file <path>`))
    return
  }

  // ── Restore by ID ──────────────────────────────────────────────────────────
  if (options.id) {
    const spinner = ora(`Restoring snapshot ${options.id.slice(0, 8)}...`).start()
    try {
      const snapshot = await snapshots.restore(options.id)
      spinner.succeed(chalk.green(`✓ Restored: ${snapshot.originalPath}`))
      console.log(chalk.dim(`  From snapshot taken at ${new Date(snapshot.createdAt).toLocaleString()}`))
      console.log(chalk.dim(`  Reason: ${snapshot.reason}`))
    } catch (error) {
      spinner.fail(chalk.red(`✗ Restore failed: ${error instanceof Error ? error.message : String(error)}`))
      process.exit(1)
    }
    return
  }

  // ── Restore latest for a file ──────────────────────────────────────────────
  if (options.file) {
    const spinner = ora(`Restoring latest snapshot for ${options.file}...`).start()
    try {
      const snapshot = await snapshots.restoreLatest(options.file)
      spinner.succeed(chalk.green(`✓ Restored: ${snapshot.originalPath}`))
      console.log(chalk.dim(`  Snapshot taken at ${new Date(snapshot.createdAt).toLocaleString()}`))
      console.log(chalk.dim(`  Reason: ${snapshot.reason}`))
      console.log('')
      console.log(chalk.dim(`To see all snapshots for this file: uneven-ai restore --file ${options.file} --list`))
    } catch (error) {
      spinner.fail(chalk.red(`✗ Restore failed: ${error instanceof Error ? error.message : String(error)}`))
      process.exit(1)
    }
    return
  }

  // ── No option — show help ──────────────────────────────────────────────────
  console.log('')
  console.log(chalk.bold('uneven-ai restore — Revert files to pre-fix state'))
  console.log('')
  console.log('Usage:')
  console.log(`  ${chalk.cyan('uneven-ai restore --list')}              List all snapshots`)
  console.log(`  ${chalk.cyan('uneven-ai restore --list --file <path>')} List snapshots for a file`)
  console.log(`  ${chalk.cyan('uneven-ai restore --file <path>')}       Restore latest snapshot for file`)
  console.log(`  ${chalk.cyan('uneven-ai restore --id <id>')}           Restore specific snapshot by ID`)
  console.log('')
}

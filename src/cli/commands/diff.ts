/**
 * Diff command
 *
 * Lists, applies, and rejects pending fix suggestions posted by Uneven
 * when running in alertOnly mode. External agents (Claude Code, Cursor, etc.)
 * can also approve/reject diffs directly in .uneven/session.json.
 */

import chalk from 'chalk'
import ora from 'ora'
import * as crypto from 'crypto'
import * as fs from 'fs/promises'
import * as path from 'path'
import { SessionManager } from '../../domain/entities/session.js'
import { SnapshotManager } from '../../domain/entities/snapshot.js'
import type { PendingDiff } from '../../domain/entities/session.js'

export async function diffCommand(options: {
  apply?: string
  reject?: string
  clear?: boolean
}): Promise<void> {
  const session = new SessionManager()

  // ── Apply ──────────────────────────────────────────────────────────────────
  if (options.apply) {
    const diff = findDiff(session.getPendingDiffs(), options.apply)
    if (!diff) {
      console.log(chalk.red(`✗ No pending diff matching "${options.apply}"`))
      process.exit(1)
    }

    const spinner = ora(`Applying diff ${diff.id.slice(0, 8)}...`).start()
    try {
      await applyDiff(diff, session)
      spinner.succeed(chalk.green(`✓ Applied diff ${diff.id.slice(0, 8)} → ${diff.file}`))
    } catch (err) {
      spinner.fail(chalk.red(`✗ ${err instanceof Error ? err.message : String(err)}`))
      process.exit(1)
    }
    return
  }

  // ── Reject ─────────────────────────────────────────────────────────────────
  if (options.reject) {
    const diff = findDiff(session.getPendingDiffs(), options.reject)
    if (!diff) {
      console.log(chalk.red(`✗ No pending diff matching "${options.reject}"`))
      process.exit(1)
    }
    session.resolveDiff(diff.id, 'rejected')
    console.log(chalk.yellow(`✗ Rejected diff ${diff.id.slice(0, 8)} (${diff.file}:${diff.errorLine})`))
    return
  }

  // ── Clear ──────────────────────────────────────────────────────────────────
  if (options.clear) {
    session.clearResolvedDiffs()
    console.log(chalk.dim('Resolved diffs cleared.'))
    return
  }

  // ── List (default) ─────────────────────────────────────────────────────────
  const diffs = session.getPendingDiffs()

  if (diffs.length === 0) {
    console.log('')
    console.log(chalk.yellow('No pending diffs.'))
    console.log(chalk.dim('  Pending diffs appear when Uneven runs with alertOnly: true'))
    console.log(chalk.dim('  and detects an error it can fix.'))
    console.log('')
    return
  }

  const pending  = diffs.filter(d => d.status === 'pending')
  const resolved = diffs.filter(d => d.status !== 'pending')

  console.log('')
  console.log(chalk.bold(`Pending diffs (${pending.length} pending, ${resolved.length} resolved)`))
  console.log(chalk.dim('─'.repeat(70)))

  for (const diff of diffs) {
    const id     = chalk.cyan(diff.id.slice(0, 8))
    const date   = new Date(diff.createdAt).toLocaleString()
    const status = statusLabel(diff.status)
    const pct    = (diff.confidence * 100).toFixed(0)

    console.log(`  ${id}  ${status}  ${chalk.dim(date)}`)
    console.log(`    ${chalk.dim('File:')}   ${diff.file}:${diff.errorLine}`)
    console.log(`    ${chalk.dim('Error:')}  ${diff.errorCode} — ${diff.errorMessage.slice(0, 80)}`)
    console.log(`    ${chalk.dim('Fix:')}    ${diff.suggestedFix.slice(0, 80)}`)
    console.log(`    ${chalk.dim('Conf:')}   ${pct}%`)

    if (diff.afterCode) {
      const lines = diff.afterCode.split('\n').slice(0, 5)
      console.log(chalk.dim('    Proposed:'))
      for (const line of lines) {
        console.log(chalk.hex('#e8edf5')(`      ${line}`))
      }
      if (diff.afterCode.split('\n').length > 5) {
        console.log(chalk.dim('      ...'))
      }
    }
    console.log('')
  }

  if (pending.length > 0) {
    console.log(chalk.dim('Apply:  uneven-ai diff --apply <id>'))
    console.log(chalk.dim('Reject: uneven-ai diff --reject <id>'))
    console.log(chalk.dim('Clear:  uneven-ai diff --clear'))
    console.log('')
    console.log(chalk.dim('External agents: set status="approved" or "rejected" in .uneven/session.json'))
  }
  console.log('')
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function findDiff(diffs: PendingDiff[], idPrefix: string): PendingDiff | undefined {
  return diffs.find(d => d.id.startsWith(idPrefix) && d.status === 'pending')
}

function statusLabel(status: PendingDiff['status']): string {
  switch (status) {
    case 'pending':  return chalk.yellow('pending ')
    case 'approved': return chalk.blue('approved')
    case 'applied':  return chalk.green('applied ')
    case 'rejected': return chalk.red('rejected')
  }
}

/**
 * Lightweight diff apply — does NOT require the LLM engine to be loaded.
 *
 * Steps:
 *   1. Verify file checksum matches detection-time snapshot
 *   2. Take a file snapshot (for `uneven-ai restore` support)
 *   3. Replace beforeCode with afterCode in the file
 *   4. Mark the diff as 'applied' in session.json
 */
async function applyDiff(diff: PendingDiff, session: SessionManager): Promise<void> {
  if (!diff.file) throw new Error('Diff has no file path')

  const absPath = path.isAbsolute(diff.file)
    ? diff.file
    : path.resolve(process.cwd(), diff.file)

  const content = await fs.readFile(absPath, 'utf-8').catch(() => {
    throw new Error(`File not found: ${absPath}`)
  })

  // Checksum guard — abort if file changed since the diff was created
  if (diff.expectedChecksum) {
    const current = crypto.createHash('sha256').update(content).digest('hex')
    if (current !== diff.expectedChecksum) {
      throw new Error(
        `File was modified after the diff was created — cannot safely apply.\n` +
        `  Use 'uneven-ai diff --reject ${diff.id.slice(0, 8)}' to discard it.`
      )
    }
  }

  // Verify beforeCode exists in the file
  if (diff.beforeCode && !content.includes(diff.beforeCode)) {
    throw new Error(
      `Could not locate the original code block in ${diff.file}.\n` +
      `  The file may have been edited. Diff ID: ${diff.id.slice(0, 8)}`
    )
  }

  // Snapshot before writing (enables restore)
  const snapshots = new SnapshotManager()
  await snapshots.take(absPath, `pending diff ${diff.id.slice(0, 8)} — ${diff.errorCode}`)

  // Apply: replace beforeCode with afterCode
  const updated = diff.beforeCode
    ? content.replace(diff.beforeCode, diff.afterCode)
    : content  // no beforeCode stored — should not happen in practice

  await fs.writeFile(absPath, updated, 'utf-8')

  session.resolveDiff(diff.id, 'applied')
}

import * as path from 'path'
import * as fs from 'fs/promises'
import type { FixEngine, FixSuggestion } from '../../development/fix/index.js'
import type { PendingDiff } from '../../../domain/entities/session/index.js'
import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import type { EngineCtx } from './context.js'

export function handleErrorFix(
  ctx: EngineCtx,
  error: any,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): void {
  const fixKey  = `${error.file ?? 'unknown'}:${error.line ?? 0}`
  const fileKey = error.file ?? 'unknown'

  if (typeof ctx.logger?.debug !== 'function') {
    const keys = ctx.logger ? Object.keys(ctx.logger) : 'null'
    const protoKeys = ctx.logger ? Object.keys(Object.getPrototypeOf(ctx.logger)) : 'null'
    console.error(`[DEBUG] Logger integrity check FAILED: typeof debug = ${typeof ctx.logger?.debug}, warning = ${typeof ctx.logger?.warning}. Keys: [${keys}]. ProtoKeys: [${protoKeys}]`)
  }

  const attempts = ctx.sessionFixAttempts.get(fixKey) || 0
  if (attempts >= 5) {
    ctx.logger.warning(`Fix Loop Protection: max attempts (5) reached for ${fixKey}. Suspending.`)
    ctx.emitEvent('warning', { message: `Auto-fix suspended for ${fixKey} after 5 failed attempts.` })
    return
  }
  ctx.sessionFixAttempts.set(fixKey, attempts + 1)

  if (ctx.activeFixes.has(fixKey)) {
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug(`Fix: skipping duplicate in-progress fix for ${fixKey}`)
    }
    return
  }
  ctx.activeFixes.add(fixKey)

  const prev = ctx.fileFixQueue.get(fileKey) ?? Promise.resolve()
  const next = prev.then(() =>
    runFixForError(ctx, error, fixKey, fixEngine, confirmBeforeFix)
      .catch(err => ctx.logger.warning(`Error during fix attempt: ${err}`))
      .finally(() => ctx.activeFixes.delete(fixKey))
  )
  ctx.fileFixQueue.set(fileKey, next)
  next.finally(() => {
    if (ctx.fileFixQueue.get(fileKey) === next) ctx.fileFixQueue.delete(fileKey)
  })
}

/**
 * Handle proactive fixes triggered by file changes (without explicit terminal errors).
 */
export function handleProactiveFix(
  ctx: EngineCtx,
  filePath: string,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): void {
  const fixKey = `proactive:${filePath}`
  const fileKey = filePath

  // Prevent spamming analysis for the same file if already active
  if (ctx.activeFixes.has(fixKey)) return
  
  // Debounce: wait 1.5s after the last save to avoid scanning while typing/saving fast
  const existingTimer = ctx.debounceTimers.get(fixKey)
  if (existingTimer) clearTimeout(existingTimer)

  const timer = setTimeout(async () => {
    ctx.debounceTimers.delete(fixKey)
    
    // If there's an active terminal error fix for this file, skip proactive scan
    if (ctx.activeFixes.has(fileKey)) {
      ctx.logger.debug(`Proactive: skipping scan for ${filePath} because a terminal fix is active.`)
      return
    }

    ctx.activeFixes.add(fixKey)
    try {
      const virtualError: ParsedError = {
        type: 'proactive-scan',
        severity: 'info',
        code: 'SCAN',
        message: 'Proactive quality and bug scan requested on file save.',
        file: filePath,
        line: 0,
        column: 0,
        context: [],
        fullOutput: 'PROACTIVE_SCAN_TRIGGERED'
      }

      ctx.logger.debug(`Proactive: analyzing ${path.basename(filePath)} for bugs/improvements...`)
      
      // We ALWAYS force confirmation for proactive fixes to avoid unwanted changes
      await runFixForError(ctx, virtualError, fixKey, fixEngine, true)
    } catch (err) {
      ctx.logger.debug(`Proactive: scan failed for ${filePath}: ${err}`)
    } finally {
      ctx.activeFixes.delete(fixKey)
    }
  }, 1500) // 1.5s debounce for proactive scans

  ctx.debounceTimers.set(fixKey, timer)
}

export async function runFixForError(
  ctx: EngineCtx,
  error: any,
  fixKey: string,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): Promise<void> {
  const isActive = ctx.running || ctx.initialized
  if (!isActive) {
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug(`Fix: engine inactive — discarding queued fix for ${fixKey}`)
    } else {
      console.error(`[DEBUG-FALLBACK] Fix: engine inactive for ${fixKey}`)
    }
    return
  }

  let expectedChecksum: string | undefined
  if (error.file) {
    try {
      const { createHash } = await import('crypto')
      const { readFile } = await import('fs/promises')
      const content = await readFile(error.file, 'utf-8')
      expectedChecksum = createHash('sha256').update(content).digest('hex')
    } catch { /* file unreadable — proceed without guard */ }
  }

  const suggestion = await fixEngine.suggestFix(error)

  if (!ctx.initialized && !ctx.running) {
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug(`Fix: engine stopped during inference — discarding suggestion for ${fixKey}`)
    } else {
      console.error(`[DEBUG-FALLBACK] Fix: engine stopped during inference for ${fixKey}`)
    }
    ctx.activeFixes.delete(fixKey)
    return
  }

  if (!suggestion) {
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug(`No fix suggestion for: ${error.code}`)
    } else {
      console.error(`[DEBUG-FALLBACK] No fix suggestion for: ${error.code}`)
    }
    return
  }

  const pct = (suggestion.confidence * 100).toFixed(0)
  ctx.logger.info(`Fix suggestion (${pct}% confidence): ${suggestion.explanation}`)
  ctx.emitEvent('fix-suggested', suggestion)

  const MIN_RELIABLE_CONFIDENCE = 0.5
  const MIN_AUTO_CONFIDENCE = 0.8

  if (suggestion.confidence < MIN_RELIABLE_CONFIDENCE) {
    ctx.logger.warning(`Fix: confidence too low (${pct}%) — not applying. Suggestion: ${suggestion.suggestedFix}`)
    return
  }

  const sessionData = ctx.session.read()
  const currentAutoFix = sessionData?.autoFix ?? ctx.config.watch?.autoFix ?? true
  
  // Require confirmation if either the global config says so OR this specific call requested it
  const needsConfirmation = confirmBeforeFix || (ctx.config.watch?.confirmBeforeFix ?? false)

  if (!currentAutoFix || needsConfirmation) {
    const { randomUUID } = await import('crypto')
    const diff: PendingDiff = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      file: error.file ?? '',
      errorCode: error.code ?? '',
      errorMessage: error.message ?? '',
      errorLine: error.line ?? 0,
      explanation: suggestion.explanation,
      suggestedFix: suggestion.suggestedFix,
      beforeCode: suggestion.beforeCode,
      afterCode: suggestion.afterCode,
      confidence: suggestion.confidence,
      expectedChecksum: expectedChecksum ?? '',
      status: 'pending',
    }
    await ctx.session.addPendingDiff(diff)
    ctx.emitEvent('fix-pending', { id: diff.id, file: diff.file, suggestion })

    ctx.logger.info(
      `Fix: pending diff ${diff.id.slice(0, 8)} posted — ` +
      `run 'uneven-ai diff --apply ${diff.id.slice(0, 8)}' or approve in terminal`
    )

    if (process.stdin.isTTY) {
      const approved = await promptUserConfirmFix(ctx, suggestion)
      if (approved) {
        await applyPendingDiff(ctx, diff, fixEngine)
      } else {
        ctx.logger.info(`Fix: user declined immediate fix for ${diff.id.slice(0, 8)} — remaining as pending`)
      }
    }
    return
  }

  const result = await fixEngine.applyFix(suggestion, error.file, { expectedChecksum })

  if (result.applied) {
    ctx.logger.info(`Fix applied successfully to ${error.file}`)
    ctx.emitEvent('fix-applied', { suggestion, result })
  } else if (result.revertedDueToFailure) {
    ctx.logger.warning(`Fix: applied but tests failed — reverted ${error.file}`)
    ctx.emitEvent('fix-reverted', { suggestion, result })
  }
}

export async function applyPendingDiff(ctx: EngineCtx, diff: PendingDiff, fixEngine: FixEngine): Promise<void> {
  ctx.logger.info(`Pending diff ${diff.id.slice(0, 8)} approved — applying to ${diff.file}`)

  const suggestion: FixSuggestion = {
    error: {
      type: 'compiler',
      severity: 'error',
      code: diff.errorCode,
      message: diff.errorMessage,
      file: diff.file,
      line: diff.errorLine,
      column: 0,
      context: [],
      fullOutput: '',
    },
    explanation: diff.explanation,
    suggestedFix: diff.suggestedFix,
    beforeCode: diff.beforeCode,
    afterCode: diff.afterCode,
    confidence: diff.confidence,
  }

  const result = await fixEngine.applyFix(suggestion, diff.file, {
    expectedChecksum: diff.expectedChecksum || undefined,
  })

  if (result.applied) {
    await ctx.session.resolveDiff(diff.id, 'applied')
    ctx.logger.info(`Pending diff ${diff.id.slice(0, 8)} applied successfully`)
    ctx.emitEvent('fix-applied', { suggestion, result, fromPendingDiff: true })
  } else if (result.revertedDueToFailure) {
    await ctx.session.resolveDiff(diff.id, 'rejected')
    ctx.logger.warning(`Pending diff ${diff.id.slice(0, 8)}: applied but tests failed — reverted`)
    ctx.emitEvent('fix-reverted', { suggestion, result, fromPendingDiff: true })
  } else {
    ctx.logger.warning(
      `Pending diff ${diff.id.slice(0, 8)}: could not apply — file may have changed. ` +
      `Run 'uneven-ai diff --reject ${diff.id.slice(0, 8)}' to clear it.`
    )
  }
}

async function promptUserConfirmFix(ctx: EngineCtx, suggestion: any): Promise<boolean> {
  if (!process.stdin.isTTY) {
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug('Fix: stdin not TTY — skipping fix, approval required but unavailable')
    } else {
      console.error('[DEBUG-FALLBACK] Fix: stdin not TTY — skipping fix')
    }
    return false
  }

  const { createInterface } = await import('readline/promises')
  const rl = createInterface({ input: process.stdin, output: process.stdout })

  try {
    const chalk = (await import('chalk')).default

    process.stdout.write('\n')
    process.stdout.write(chalk.bold.yellow('  ⚡ UNEVEN AUTO-FIX — Authorization Required\n'))
    process.stdout.write(chalk.dim('  ' + '─'.repeat(50) + '\n'))
    process.stdout.write(chalk.white(`  File       : ${suggestion.error.file}:${suggestion.error.line}\n`))
    process.stdout.write(chalk.white(`  Error      : ${suggestion.error.message.slice(0, 100)}\n`))
    process.stdout.write(chalk.white(`  Fix        : ${suggestion.suggestedFix.slice(0, 100)}\n`))
    process.stdout.write(chalk.hex('#a8c8ff')(`  Confidence : ${(suggestion.confidence * 100).toFixed(0)}%\n`))

    if (suggestion.afterCode && !suggestion.afterCode.trimStart().startsWith('//')) {
      process.stdout.write(chalk.dim('\n  Proposed code:\n'))
      for (const line of suggestion.afterCode.split('\n').slice(0, 10)) {
        process.stdout.write(chalk.hex('#e8edf5')(`    ${line}\n`))
      }
    }

    process.stdout.write('\n')

    const PROMPT_TIMEOUT_MS = 30_000
    const answer = await Promise.race([
      rl.question(chalk.cyan('  [A]pply fix / [S]kip > ')),
      new Promise<string>(resolve => setTimeout(() => resolve('S'), PROMPT_TIMEOUT_MS)),
    ])

    const ans = answer.trim().toUpperCase()
    return ans === 'A' || ans === 'APPLY' || ans === 'Y' || ans === 'YES'
  } finally {
    rl.close()
  }
}

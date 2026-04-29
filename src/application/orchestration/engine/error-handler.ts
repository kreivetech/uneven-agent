import { FixEngine, FixSuggestion } from '../../development/fix/index.js'
import { PendingDiff } from '../../../domain/entities/session/index.js'
import { ParsedError } from '../../../interfaces/index.js'
import { EngineCtx } from './context.js'
import { FixDispatcher } from './fix/fix-dispatcher.js'
import { IntegrityGuard } from './fix/integrity-guard.js'
import { UserPrompter } from './fix/user-prompter.js'
import { randomUUID } from 'crypto'

/**
 * Entry point for handling terminal-detected errors.
 */
export function handleErrorFix(
  ctx: EngineCtx,
  error: ParsedError,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): void {
  const dispatcher = new FixDispatcher(ctx, fixEngine)
  dispatcher.dispatchErrorFix(error, confirmBeforeFix)
}

/**
 * Entry point for handling proactive fixes (file saves).
 */
export function handleProactiveFix(
  ctx: EngineCtx,
  filePath: string,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): void {
  const dispatcher = new FixDispatcher(ctx, fixEngine)
  dispatcher.dispatchProactiveFix(filePath, confirmBeforeFix)
}

/**
 * Orchestrates the full lifecycle of a single fix attempt.
 */
export async function runFixForError(
  ctx: EngineCtx,
  error: ParsedError,
  fixKey: string,
  fixEngine: FixEngine,
  confirmBeforeFix: boolean,
): Promise<void> {
  if (!ctx.running && !ctx.initialized) {
    ctx.logger.debug?.(`FixEngine: Inactive — discarding fix for ${fixKey}`)
    return
  }

  // 1. Capture Current State (Integrity Guard)
  const expectedChecksum = error.file ? await IntegrityGuard.getChecksum(error.file, ctx.logger) : undefined

  // 2. Inference (Suggest Fix)
  const suggestion = await fixEngine.suggestFix(error)

  // Safety check: verify if engine was stopped during inference
  if (!ctx.running && !ctx.initialized) {
    ctx.logger.debug?.(`FixEngine: Stopped during inference — discarding suggestion for ${fixKey}`)
    return
  }

  if (!suggestion) {
    ctx.logger.debug?.(`FixEngine: No suggestion for ${error.code}`)
    return
  }

  // 3. Validation & Decisions
  const pct = (suggestion.confidence * 100).toFixed(0)
  ctx.logger.info(`Fix Suggestion (${pct}%): ${suggestion.explanation}`)
  ctx.emitEvent('fix-suggested', suggestion)

  if (suggestion.confidence < 0.5) {
    ctx.logger.warn?.(`FixEngine: Confidence too low (${pct}%) — skipping.`)
    return
  }

  const session = ctx.session.read()
  const isAutoFixEnabled = session?.autoFix ?? ctx.config.watch?.autoFix ?? true
  const needsConfirmation = confirmBeforeFix || (ctx.config.watch?.confirmBeforeFix ?? false)

  // 4. Interaction (Confirm or Auto-Apply)
  if (!isAutoFixEnabled || needsConfirmation) {
    await handlePendingFix(ctx, error, suggestion, expectedChecksum ?? '', fixEngine)
    return
  }

  // 5. Execution
  const result = await fixEngine.applyFix(suggestion, error.file, { expectedChecksum })
  if (result.applied) {
    ctx.logger.info(`Fix applied successfully to ${error.file}`)
    ctx.emitEvent('fix-applied', { suggestion, result })
  } else if (result.revertedDueToFailure) {
    ctx.logger.warn?.(`Fix reverted: tests failed for ${error.file}`)
    ctx.emitEvent('fix-reverted', { suggestion, result })
  }
}

/**
 * Posts a fix as a pending diff for user approval.
 */
async function handlePendingFix(
  ctx: EngineCtx,
  error: ParsedError,
  suggestion: FixSuggestion,
  checksum: string,
  fixEngine: FixEngine
): Promise<void> {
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
    expectedChecksum: checksum,
    status: 'pending',
  }

  await ctx.session.addPendingDiff(diff)
  ctx.emitEvent('fix-pending', { id: diff.id, file: diff.file, suggestion })
  ctx.logger.info(`Fix: Pending diff ${diff.id.slice(0, 8)} posted.`)

  if (process.stdin.isTTY) {
    const approved = await UserPrompter.confirmFix(suggestion)
    if (approved) {
      await applyPendingDiff(ctx, diff, fixEngine)
    }
  }
}

/**
 * Applies a previously posted pending diff.
 */
export async function applyPendingDiff(ctx: EngineCtx, diff: PendingDiff, fixEngine: FixEngine): Promise<void> {
  ctx.logger.info(`Applying pending diff ${diff.id.slice(0, 8)} to ${diff.file}`)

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
    ctx.logger.info(`Pending diff ${diff.id.slice(0, 8)} applied successfully.`)
    ctx.emitEvent('fix-applied', { suggestion, result, fromPendingDiff: true })
  } else if (result.revertedDueToFailure) {
    await ctx.session.resolveDiff(diff.id, 'rejected')
    ctx.logger.warn?.(`Pending diff ${diff.id.slice(0, 8)}: Reverted after test failure.`)
    ctx.emitEvent('fix-reverted', { suggestion, result, fromPendingDiff: true })
  } else {
    ctx.logger.warn?.(`Pending diff ${diff.id.slice(0, 8)}: Could not apply (file state changed).`)
  }
}

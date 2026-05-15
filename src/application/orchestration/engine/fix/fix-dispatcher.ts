import type { FixEngine } from '../../../../application/development/fix/index.js'
import type { EngineCtx } from '../context.js'
import { runFixForError } from '../error-handler.js'
import type { ParsedError } from '../../../../interfaces/index.js'
import * as path from 'path'

/**
 * FixDispatcher — Manages the lifecycle of fix attempts.
 * Handles queuing, debouncing, and protection against infinite fix loops.
 */
export class FixDispatcher {
  constructor(private ctx: EngineCtx, private fixEngine: FixEngine) {}

  /**
   * Dispatches a fix attempt for a terminal-detected error.
   */
  dispatchErrorFix(error: ParsedError, confirmBeforeFix: boolean): void {
    const fixKey = `${error.file ?? 'unknown'}:${error.line ?? 0}`
    const fileKey = error.file ?? 'unknown'

    // 1. Loop Protection
    const attempts = this.ctx.sessionFixAttempts.get(fixKey) || 0
    if (attempts >= 5) {
      this.ctx.logger.warn?.(`FixDispatcher: Loop protection triggered for ${fixKey}. Suspending.`)
      this.ctx.emitEvent('warning', { message: `Auto-fix suspended for ${fixKey} after 5 failed attempts.` })
      return
    }
    this.ctx.sessionFixAttempts.set(fixKey, attempts + 1)

    // 2. Concurrency Control
    if (this.ctx.activeFixes.has(fixKey)) {
      this.ctx.logger.debug?.(`FixDispatcher: Skipping duplicate fix for ${fixKey}`)
      return
    }
    this.ctx.activeFixes.add(fixKey)

    // 3. Queue Execution (per-file serialization)
    const prev = this.ctx.fileFixQueue.get(fileKey) ?? Promise.resolve()
    const next = prev.then(async () => {
      try {
        await runFixForError(this.ctx, error, fixKey, this.fixEngine, confirmBeforeFix)
      } catch (err) {
        this.ctx.logger.warn?.(`FixDispatcher: Error during fix attempt for ${fixKey}: ${err}`)
      } finally {
        this.ctx.activeFixes.delete(fixKey)
      }
    })

    this.ctx.fileFixQueue.set(fileKey, next)
    next.finally(() => {
      if (this.ctx.fileFixQueue.get(fileKey) === next) {
        this.ctx.fileFixQueue.delete(fileKey)
      }
    })
  }

  /**
   * Dispatches a proactive fix attempt triggered by file saving.
   */
  dispatchProactiveFix(filePath: string, confirmBeforeFix: boolean): void {
    const fixKey = `proactive:${filePath}`
    const fileKey = filePath

    if (this.ctx.activeFixes.has(fixKey)) return

    // Debounce to avoid scanning while typing
    const existingTimer = this.ctx.debounceTimers.get(fixKey)
    if (existingTimer) clearTimeout(existingTimer)

    const timer = setTimeout(() => {
      this.ctx.debounceTimers.delete(fixKey)

      // Enqueue behind any running terminal fix for the same file so they
      // never run concurrently and cannot produce conflicting writes.
      const prev = this.ctx.fileFixQueue.get(fileKey) ?? Promise.resolve()
      const next = prev.then(async () => {
        if (this.ctx.activeFixes.has(fixKey)) return

        this.ctx.activeFixes.add(fixKey)
        const virtualError: ParsedError = {
          type: 'proactive-scan',
          severity: 'info',
          code: 'SCAN',
          message: 'Proactive quality scan on file save.',
          file: filePath,
          line: 0,
          column: 0,
          context: [],
          fullOutput: 'PROACTIVE_SCAN_TRIGGERED'
        }
        const proactiveAutoFix = this.ctx.config.proactive?.autoFix ?? true
        const proactiveConfirm = this.ctx.config.proactive?.confirmBeforeFix ?? false

        this.ctx.logger.debug?.(`FixDispatcher: Proactive analysis for ${path.basename(filePath)}...`)
        try {
          await runFixForError(this.ctx, virtualError, fixKey, this.fixEngine, proactiveConfirm)
        } catch (err) {
          this.ctx.logger.warn?.(`FixDispatcher: Error during proactive fix for ${path.basename(filePath)}: ${err}`)
        } finally {
          this.ctx.activeFixes.delete(fixKey)
        }
      })

      this.ctx.fileFixQueue.set(fileKey, next)
      next.finally(() => {
        if (this.ctx.fileFixQueue.get(fileKey) === next) {
          this.ctx.fileFixQueue.delete(fileKey)
        }
      })
    }, 1500)

    this.ctx.debounceTimers.set(fixKey, timer)
  }
}

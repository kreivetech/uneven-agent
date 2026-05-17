import * as fs from 'fs/promises'
import { resolve, sep } from 'path'
import { 
  FixSuggestion, 
  FixOptions, 
  FixApplyResult, 
  FixCtx,
  TestResult
} from '../../../interfaces/index.js'
import { 
  isEffectiveCodeChange, 
  applyPatchToString, 
  generateChecksum 
} from '../../../utils/fix-helpers.js'
import * as bridge from '../../../infrastructure/adapters/bridge.js'

/**
 * Proactive Fix Applier — Orchestrates the lifecycle of applying an AI-generated fix.
 * Uses the unified CheckpointService for code safety and rollback.
 */
export async function doApplyFix(
  ctx: FixCtx,
  fix: FixSuggestion,
  filePath: string,
  opts: FixOptions = {}
): Promise<FixApplyResult> {
  const { checkpoints, testRunner, logger, fixAttempts, MAX_RETRIES, projectRoot, lock } = ctx
  
  const result: FixApplyResult = {
    applied: false,
    snapshotId: null,
    branch: null,
    commitHash: null,
    testResult: null,
    testValidated: true,
    revertedDueToFailure: false,
  }

  // 1. Concurrency & Retry Safety
  const problemKey = `${filePath}:${fix.error.line}:${fix.error.code}`
  const attempts = fixAttempts.get(problemKey) || 0
  if (attempts >= MAX_RETRIES) {
    logger.warn(`Fix: Max retries (${MAX_RETRIES}) reached for ${problemKey}. Skipping.`)
    return result
  }
  fixAttempts.set(problemKey, attempts + 1)

  // Hoisted so the catch block can perform rollback if an error occurs after capture.
  let checkpoint: any = null
  let originalBranch: string | undefined

  try {
    logger.info(`Fix: Applying fix to ${filePath}`)

    // 2. Path Validation (Prevent Path Traversal)
    const resolvedTarget = resolve(filePath)
    const cwd = resolve(projectRoot)
    if (!resolvedTarget.startsWith(cwd + sep) && resolvedTarget !== cwd) {
      logger.warn(`Fix: Safety Guard blocked modification outside project root: ${filePath}`)
      return result
    }

    // 3. Lifecycle Start: Prepare environment (e.g. Git branch)
    const prepared = await checkpoints.prepare(fix.error.code || 'unknown')
    const fixBranch = prepared.fixBranch
    originalBranch  = prepared.originalBranch
    result.branch = fixBranch || null

    let lockId: string | null = null

    try {
      if (lock) lockId = await lock.acquire('uneven-autofix')

      // 4. Capture state before modification
      checkpoint = await checkpoints.capture(filePath, `autofix ${fix.error.code} — ${fix.error.message.slice(0, 80)}`)
      result.checkpoint = checkpoint
      result.snapshotId = checkpoint.snapshot?.id || null

      const content = await fs.readFile(filePath, 'utf-8')
      
      // 5. Checksum Integrity
      if (opts.expectedChecksum) {
        const currentChecksum = generateChecksum(content)
        if (currentChecksum !== opts.expectedChecksum) {
          logger.warn(`Fix: ${filePath} was modified since detection. Aborting.`)
          await checkpoints.rollback(checkpoint, filePath, originalBranch)
          return result
        }
      }

      // 6. Effective Change Validation
      if (!isEffectiveCodeChange(fix.afterCode)) {
        logger.info(`Fix: AI suggested comments only — manual action required.`)
        await checkpoints.rollback(checkpoint, filePath, originalBranch)
        return result
      }

      // 7. Apply Patch
      if (bridge.isNativeAvailable()) {
        await bridge.nativeApplyFix(filePath, fix.beforeCode, fix.afterCode)
        result.applied = true
        logger.info(`Fix: Successfully applied to ${filePath} (native motor)`)
      } else {
        if (fix.error.line > 0) {
          const newContent = applyPatchToString(content, fix.error.line, fix.afterCode)
          await fs.writeFile(filePath, newContent, 'utf-8')
          result.applied = true
          logger.info(`Fix: Successfully applied to ${filePath} (line ${fix.error.line} - fallback)`)
        } else {
          logger.warn(`Fix: No native binding and line is 0. Cannot apply fix to ${filePath}.`)
          await checkpoints.rollback(checkpoint, filePath, originalBranch)
          return result
        }
      }
    } finally {
      if (lock && lockId) lock.release(lockId)
    }

    // 8. Test Validation
    if (opts.runTests ?? false) {
      logger.info('Fix: Validating fix with automated tests...')
      const validation = await testRunner.validateFix(filePath)
      result.testResult = validation.result
      result.testValidated = validation.validated

      if (!validation.validated) {
        logger.warn(`Fix: Test validation failed — ${validation.reason}`)
        logTestReport(ctx, validation.result)

        if (opts.revertOnFailure ?? true) {
          logger.info('Fix: Reverting changes due to test failure...')
          await checkpoints.rollback(checkpoint, filePath, originalBranch)
          result.applied = false
          result.revertedDueToFailure = true
          return result
        }
      } else {
        logTestReport(ctx, validation.result)
      }
    }

    // 9. Lifecycle End: Commit changes
    if ((opts.commitFix ?? true) && result.applied) {
      try {
        const finalCheckpoint = await checkpoints.commit(checkpoint, {
          files: [filePath],
          errorCode: fix.error.code || 'unknown',
          errorMessage: fix.error.message,
          filePath,
          line: fix.error.line,
          confidence: fix.confidence,
        })
        result.commitHash = finalCheckpoint.commitHash || null
        if (result.commitHash) {
          logger.info(`Git: Fix committed — ${result.commitHash.slice(0, 8)}`)
        }
      } catch (gitErr) {
        logger.warn(`Git: Staging or commit failed — ${gitErr instanceof Error ? gitErr.message : String(gitErr)}. Proceeding without committing.`)
      }
    }

    fixAttempts.delete(problemKey)
    return result
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger.warn(`Fix: Engine error — ${msg}`)
    if (checkpoint) {
      try {
        await checkpoints.rollback(checkpoint, filePath, originalBranch)
        logger.info('Fix: Emergency rollback applied after unexpected error.')
      } catch (rollbackErr) {
        logger.warn(`Fix: Emergency rollback also failed: ${rollbackErr}`)
      }
    }
    return result
  }
}

/**
 * Logs a human-readable summary of the test results.
 */
function logTestReport(ctx: FixCtx, result: TestResult): void {
  if (!result || result.framework === 'unknown') return
  const icon = result.passed ? '✓' : '✗'
  ctx.logger.info(`Tests [${result.framework}]: ${icon} ${result.passing}/${result.total} passed in ${result.duration}ms`)
  
  if (result.failedTests.length > 0) {
    result.failedTests.slice(0, 5).forEach(t => ctx.logger.warn(`  ✗ ${t}`))
  }
}

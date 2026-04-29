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

/**
 * Proactive Fix Applier — Orchestrates the lifecycle of applying an AI-generated fix.
 * Refactored for clean architecture, modular patching, and safety validation.
 */
export async function doApplyFix(
  ctx: FixCtx,
  fix: FixSuggestion,
  filePath: string,
  opts: FixOptions = {}
): Promise<FixApplyResult> {
  const { git, snapshots, testRunner, logger, fixAttempts, MAX_RETRIES, projectRoot, lock } = ctx
  const useGit = git.isGitRepo()
  const originalBranch = useGit ? git.currentBranch() : null
  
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

  try {
    logger.info(`Fix: Applying fix to ${filePath}`)

    // 2. Path Validation (Prevent Path Traversal)
    const resolvedTarget = resolve(filePath)
    const cwd = resolve(projectRoot)
    if (!resolvedTarget.startsWith(cwd + sep) && resolvedTarget !== cwd) {
      logger.warn(`Fix: Safety Guard blocked modification outside project root: ${filePath}`)
      return result
    }

    // 3. Git Branch Isolation
    if (useGit && (opts.createBranch ?? true)) {
      result.branch = await git.createFixBranch(fix.error.code || 'unknown')
      logger.info(`Fix: Working on branch ${result.branch}`)
    }

    let lockId: string | null = null
    try {
      if (lock) lockId = await lock.acquire('uneven-autofix')

      // 4. Snapshot Protection
      const snapshot = await snapshots.take(filePath, `autofix ${fix.error.code} — ${fix.error.message.slice(0, 80)}`)
      result.snapshotId = snapshot.id

      const content = await fs.readFile(filePath, 'utf-8')
      
      // 5. Checksum Integrity
      if (opts.expectedChecksum) {
        const currentChecksum = generateChecksum(content)
        if (currentChecksum !== opts.expectedChecksum) {
          logger.warn(`Fix: ${filePath} was modified since detection. Aborting to prevent collision.`)
          await rollbackBranch(ctx, result.branch, originalBranch)
          return result
        }
      }

      // 6. Effective Change Validation
      if (!isEffectiveCodeChange(fix.afterCode)) {
        logger.info(`Fix: AI suggested comments only — manual action required: ${fix.suggestedFix}`)
        await rollbackBranch(ctx, result.branch, originalBranch)
        return result
      }

      // 7. Apply Patch
      const newContent = applyPatchToString(content, fix.error.line, fix.afterCode)
      await fs.writeFile(filePath, newContent, 'utf-8')
      result.applied = true
      logger.info(`Fix: Successfully applied to ${filePath} (line ${fix.error.line})`)
    } finally {
      if (lock && lockId) lock.release(lockId)
    }

    // 8. Test Validation
    if (opts.runTests ?? true) {
      logger.info('Fix: Validating fix with automated tests...')
      const validation = await testRunner.validateFix(filePath)
      result.testResult = validation.result
      result.testValidated = validation.validated

      if (!validation.validated) {
        logger.warn(`Fix: Test validation failed — ${validation.reason}`)
        logTestReport(ctx, validation.result)

        if (opts.revertOnFailure ?? true) {
          logger.info('Fix: Reverting changes due to test failure...')
          await snapshots.restoreLatest(filePath)
          await rollbackBranch(ctx, result.branch, originalBranch)
          result.applied = false
          result.revertedDueToFailure = true
          return result
        }
      } else {
        logTestReport(ctx, validation.result)
      }
    }

    // 9. Git Commitment
    if (useGit && (opts.commitFix ?? true) && result.branch && result.applied) {
      const commit = await git.commitFix({
        files: [filePath],
        errorCode: fix.error.code || 'unknown',
        errorMessage: fix.error.message,
        filePath,
        line: fix.error.line,
        confidence: fix.confidence,
      })
      result.commitHash = commit.commitHash
      logger.info(`Git: Fixed committed — ${commit.commitHash.slice(0, 8)}`)
    }

    fixAttempts.delete(problemKey)
    return result
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    logger.warn(`Fix: Engine error — ${msg}`)
    await rollbackBranch(ctx, result.branch, originalBranch)
    return result
  }
}

/**
 * Rolls back the temporary fix branch to the original state.
 */
async function rollbackBranch(ctx: FixCtx, fixBranch: string | null, originalBranch: string | null): Promise<void> {
  if (fixBranch && originalBranch) {
    try {
      await ctx.git.checkout(originalBranch)
      await ctx.git.deleteBranch(fixBranch, true)
    } catch (err) {
      ctx.logger.warn(`Git: Rollback failed for ${fixBranch}: ${err instanceof Error ? err.message : String(err)}`)
    }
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

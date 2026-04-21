import type { FixSuggestion, FixOptions, FixApplyResult, FixCtx } from './context.js'
import type { TestResult } from '../test-runner.js'

export async function doApplyFix(
  ctx: FixCtx,
  fix: FixSuggestion,
  filePath: string,
  opts: FixOptions = {}
): Promise<FixApplyResult> {
  const useGit = ctx.git.isGitRepo()
  const createBranch = useGit && (opts.createBranch ?? true)
  const commitFix = useGit && (opts.commitFix ?? true)
  const runTests = opts.runTests ?? true
  const revertOnFailure = opts.revertOnFailure ?? true
  const originalBranch = useGit ? ctx.git.currentBranch() : null

  const result: FixApplyResult = {
    applied: false,
    snapshotId: null,
    branch: null,
    commitHash: null,
    testResult: null,
    testValidated: true,
    revertedDueToFailure: false,
  }

  const problemKey = `${filePath}:${fix.error.line}:${fix.error.code}`
  const attempts = ctx.fixAttempts.get(problemKey) || 0
  if (attempts >= ctx.MAX_RETRIES) {
    ctx.logger.warning(`Fix: Max retries (${ctx.MAX_RETRIES}) reached for ${problemKey}. Skipping to avoid loop.`)
    return result
  }
  ctx.fixAttempts.set(problemKey, attempts + 1)

  try {
    const fs = await import('fs/promises')
    const { resolve: resolvePath, sep } = await import('path')
    ctx.logger.info(`Fix: Applying fix to ${filePath}`)

    const resolvedTarget = resolvePath(filePath)
    const cwd = resolvePath(ctx.projectRoot)
    if (typeof ctx.logger?.debug === 'function') {
      ctx.logger.debug(`Fix: validate target=${resolvedTarget} root=${cwd}`)
    } else {
      console.error(`[DEBUG-FALLBACK] Fix: validate target=${resolvedTarget} root=${cwd}`)
    }

    if (!resolvedTarget.startsWith(cwd + sep) && resolvedTarget !== cwd) {
      ctx.logger.warning(`Fix: Refusing to modify file outside working directory: ${filePath} (root: ${cwd})`)
      return result
    }

    if (createBranch) {
      result.branch = await ctx.git.createFixBranch(fix.error.code || 'unknown')
      ctx.logger.info(`Fix: Working on branch ${result.branch}`)
    }

    let lockId: string | null = null
    try {
      if (ctx.lock) {
        lockId = await ctx.lock.acquire('uneven-autofix')
      }

      const snapshot = await ctx.snapshots.take(
        filePath,
        `autofix ${fix.error.code} — ${fix.error.message.slice(0, 80)}`
      )
      result.snapshotId = snapshot.id
      if (typeof ctx.logger?.debug === 'function') {
        ctx.logger.debug(`Fix: Snapshot created (id=${snapshot.id})`)
      }

      const content = await fs.readFile(filePath, 'utf-8')
      const errorLine = fix.error.line - 1
      if (typeof ctx.logger?.debug === 'function') {
        ctx.logger.debug(`Fix: content length=${content.length} errorLine=${errorLine}`)
      }

      if (errorLine < 0 || errorLine >= content.split('\n').length) {
        ctx.logger.warning(`Fix: Error line ${fix.error.line} out of range`)
        await rollbackBranch(ctx, result.branch, originalBranch)
        return result
      }

      if (opts.expectedChecksum) {
        const { createHash } = await import('crypto')
        const currentChecksum = createHash('sha256').update(content).digest('hex')
        if (currentChecksum !== opts.expectedChecksum) {
          ctx.logger.warning(
            `Fix: ${filePath} was modified after error detection — aborting to avoid overwrite`
          )
          await rollbackBranch(ctx, result.branch, originalBranch)
          return result
        }
      }

      const trimmedAfter = fix.afterCode?.trim() ?? ''
      const isRealCode = trimmedAfter !== ''
        && !trimmedAfter.startsWith('//')
        && !trimmedAfter.startsWith('/*')
        && !trimmedAfter.startsWith('*')
        && !trimmedAfter.startsWith('"""')
        && !trimmedAfter.startsWith("'''")

      if (!isRealCode) {
        ctx.logger.info(
          `Fix: Suggestion available but no auto-apply code — manual action needed: ${fix.suggestedFix}`
        )
        await rollbackBranch(ctx, result.branch, originalBranch)
        return result
      }

      const contentLines = content.split('\n')
      const originalLine = contentLines[errorLine]
      const indentation = originalLine.match(/^\s*/)?.[0] || ''
      const fixedLines = fix.afterCode.split('\n').map((line, idx) =>
        idx === 0 ? line : indentation + line
      )

      contentLines.splice(errorLine, 1, ...fixedLines)
      const newContent = contentLines.join('\n')
      await fs.writeFile(filePath, newContent, 'utf-8')
      result.applied = true
      ctx.logger.info(`Fix: Applied to ${filePath} (line ${fix.error.line} replaced with ${fixedLines.length} lines)`)
    } finally {
      if (ctx.lock && lockId) {
        ctx.lock.release(lockId)
      }
    }

    if (runTests) {
      ctx.logger.info('Fix: Running tests to validate...')
      const validation = await ctx.testRunner.validateFix(filePath)
      result.testResult = validation.result
      result.testValidated = validation.validated

      if (!validation.validated) {
        ctx.logger.warning(`Fix: Tests failed after fix — ${validation.reason}`)
        logTestReport(ctx, validation.result)

        if (revertOnFailure) {
          ctx.logger.info('Fix: Reverting fix due to test failures...')
          await ctx.snapshots.restoreLatest(filePath)
          await rollbackBranch(ctx, result.branch, originalBranch)
          result.applied = false
          result.revertedDueToFailure = true
          ctx.logger.warning('Fix: Fix reverted — snapshot restored, branch deleted')
          return result
        }
      } else {
        logTestReport(ctx, validation.result)
      }
    }

    if (commitFix && result.branch && result.applied) {
      const commit = await ctx.git.commitFix({
        files: [filePath],
        errorCode: fix.error.code || 'unknown',
        errorMessage: fix.error.message,
        filePath,
        line: fix.error.line,
        confidence: fix.confidence,
      })
      result.commitHash = commit.commitHash
      ctx.logger.info(`Git: Committed ${commit.commitHash.slice(0, 8)} on ${commit.branch}`)
      ctx.logger.info(`Git: Run 'uneven undo' to revert`)
    }

    ctx.fixAttempts.delete(problemKey)
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.warning(`Fix: Failed — ${message}`)
    await rollbackBranch(ctx, result.branch, originalBranch)
    return result
  }
}

async function rollbackBranch(
  ctx: FixCtx,
  fixBranch: string | null,
  originalBranch: string | null
): Promise<void> {
  if (fixBranch && originalBranch) {
    try {
      await ctx.git.checkout(originalBranch)
      await ctx.git.deleteBranch(fixBranch, true)
      if (typeof ctx.logger?.debug === 'function') {
        ctx.logger.debug(`Git: Rolled back branch ${fixBranch}`)
      }
    } catch (err) {
      ctx.logger.warning(
        `Git: Branch rollback failed (${fixBranch} → ${originalBranch}): ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }
}

function logTestReport(ctx: FixCtx, result: TestResult): void {
  if (result.framework === 'unknown') return
  const icon = result.passed ? '✓' : '✗'
  ctx.logger.info(
    `Tests [${result.framework}]: ${icon} ${result.passing}/${result.total} passed in ${result.duration}ms`
  )
  if (result.failedTests.length > 0) {
    for (const t of result.failedTests.slice(0, 5)) {
      ctx.logger.warning(`  ✗ ${t}`)
    }
  }
}

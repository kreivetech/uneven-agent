/**
 * Git Manager
 *
 * Handles Git operations for Uneven's auto-fix workflow:
 * - Creates branches per fix (uneven-fix-{code}-{hash})
 * - Commits with descriptive messages
 * - Supports undo via revert
 * - Detects if project is a Git repository
 */

import { execFileSync, execFile } from 'child_process'
import * as path from 'path'
import * as crypto from 'crypto'
import { promisify } from 'util'
import { Logger } from './logger/index.js'

// execFile passes args as an OS-level array — no shell involved, no injection surface.
const execFileAsync = promisify(execFile)

export interface GitCommitResult {
  branch: string
  commitHash: string
  message: string
  filesChanged: string[]
}

export interface GitUndoResult {
  revertedCommit: string
  revertCommit: string
  branch: string
}

export class GitManager {
  private logger: Logger
  private projectRoot: string

  constructor(logger: Logger, projectRoot: string = process.cwd()) {
    this.logger = logger
    this.projectRoot = projectRoot
  }

  // ── Detection ───────────────────────────────────────────────────────────────

  /**
   * Returns true if the project root is inside a Git repository.
   */
  isGitRepo(): boolean {
    try {
      execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: this.projectRoot,
        stdio: 'pipe',
      })
      return true
    } catch {
      return false
    }
  }

  /**
   * Returns the current branch name.
   */
  currentBranch(): string {
    try {
      return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: this.projectRoot,
        stdio: 'pipe',
      }).toString().trim()
    } catch {
      return 'unknown'
    }
  }

  /**
   * Returns true if the working tree is clean.
   */
  isClean(): boolean {
    try {
      const output = execFileSync('git', ['status', '--porcelain'], {
        cwd: this.projectRoot,
        stdio: 'pipe',
      }).toString().trim()
      return output.length === 0
    } catch {
      return false
    }
  }

  // ── Branch Management ───────────────────────────────────────────────────────

  /**
   * Create and switch to a new fix branch.
   * Branch name: uneven-fix-{errorCode}-{shortHash}
   */
  async createFixBranch(errorCode: string): Promise<string> {
    const shortHash = crypto.randomBytes(3).toString('hex')
    const safeName = errorCode
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 30)
    const branchName = `uneven-fix-${safeName}-${shortHash}`

    await this.git('checkout', '-b', branchName)
    this.logger.debug(`Git: Created branch ${branchName}`)

    return branchName
  }

  /**
   * Switch back to a branch.
   */
  async checkout(branch: string): Promise<void> {
    await this.git('checkout', branch)
    this.logger.debug(`Git: Switched to ${branch}`)
  }

  /**
   * Delete a branch (after merge or abandon).
   */
  async deleteBranch(branch: string, force = false): Promise<void> {
    const flag = force ? '-D' : '-d'
    await this.git('branch', flag, branch)
    this.logger.debug(`Git: Deleted branch ${branch}`)
  }

  // ── Commit ──────────────────────────────────────────────────────────────────

  /**
   * Stage specific files and commit with a descriptive message.
   */
  async commitFix(opts: {
    files: string[]
    errorCode: string
    errorMessage: string
    filePath: string
    line?: number
    confidence?: number
  }): Promise<GitCommitResult> {
    const { files, errorCode, errorMessage, filePath, line, confidence } = opts

    // Stage files — paths passed as array elements, never interpolated into a shell string
    for (const file of files) {
      await this.git('add', file)
    }

    // Build commit message
    const relPath = path.relative(this.projectRoot, filePath)
    const location = line ? `${relPath}:${line}` : relPath
    const confidenceLine = confidence !== undefined
      ? `\nConfidence: ${Math.round(confidence * 100)}%`
      : ''

    const message = [
      `fix(uneven): ${errorCode} in ${relPath}`,
      '',
      `Error: ${errorMessage.slice(0, 120)}`,
      `Location: ${location}${confidenceLine}`,
      '',
      'Applied by Uneven auto-fix engine.',
      'Revert with: uneven undo',
    ].join('\n')

    const { stdout: commitOut } = await this.git('commit', '-m', message)

    // Parse abbreviated hash from "git commit" output: "[branch abcdef1] subject".
    // Resolving it via rev-parse avoids a separate HEAD read that could race
    // with another concurrent git operation in the same worktree.
    const abbrevMatch = commitOut.match(/\[(?:[^\]]+)\s+([0-9a-f]+)\]/)
    const commitHash = abbrevMatch
      ? (await this.git('rev-parse', abbrevMatch[1])).stdout.trim()
      : await this.getLastCommitHash()

    const branch = this.currentBranch()
    this.logger.info(`Git: Committed fix ${commitHash.slice(0, 8)} on branch ${branch}`)

    return { branch, commitHash, message, filesChanged: files }
  }

  // ── Undo / Revert ───────────────────────────────────────────────────────────

  /**
   * Revert the last Uneven commit on the current branch.
   * Creates a revert commit (non-destructive).
   */
  async undoLastFix(): Promise<GitUndoResult> {
    const lastHash = await this.getLastCommitHash()
    const lastMessage = await this.getCommitMessage(lastHash)

    if (!lastMessage.includes('fix(uneven):')) {
      throw new Error(
        `Last commit does not appear to be an Uneven fix:\n"${lastMessage.slice(0, 80)}"\n` +
        `Use 'git revert' manually if you still want to undo it.`
      )
    }

    const branch = this.currentBranch()
    await this.git('revert', '--no-edit', lastHash)
    const revertHash = await this.getLastCommitHash()

    this.logger.info(`Git: Reverted ${lastHash.slice(0, 8)} → ${revertHash.slice(0, 8)}`)

    return { revertedCommit: lastHash, revertCommit: revertHash, branch }
  }

  /**
   * Revert a specific commit by hash.
   */
  async revertCommit(commitHash: string): Promise<GitUndoResult> {
    const branch = this.currentBranch()
    await this.git('revert', '--no-edit', commitHash)
    const revertHash = await this.getLastCommitHash()

    this.logger.info(`Git: Reverted ${commitHash.slice(0, 8)} → ${revertHash.slice(0, 8)}`)

    return { revertedCommit: commitHash, revertCommit: revertHash, branch }
  }

  // ── Log ─────────────────────────────────────────────────────────────────────

  /**
   * List recent Uneven commits on the current branch.
   */
  async listFixCommits(limit = 10): Promise<Array<{ hash: string; date: string; message: string }>> {
    try {
      const { stdout } = await this.git(
        'log', '--oneline', `--format=%H|%ai|%s`, `-${limit}`, '--grep=fix(uneven):'
      )
      return stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => {
          const [hash, date, ...rest] = line.split('|')
          return { hash: hash.trim(), date: date.trim(), message: rest.join('|').trim() }
        })
    } catch {
      return []
    }
  }

  // ── Diff / Review ───────────────────────────────────────────────────────────

  /**
   * Returns a unified diff suitable for code review.
   *
   * Default (no options): staged + unstaged changes vs HEAD (`git diff HEAD`).
   * `from`: range diff from <ref> to HEAD (`git diff <ref>..HEAD`).
   * `commit`: single-commit diff (`git show --format='' <hash>`).
   * `staged`: only staged changes (`git diff --staged`).
   */
  async getDiff(options: {
    from?: string
    commit?: string
    staged?: boolean
  } = {}): Promise<string> {
    let args: string[]
    if (options.commit) {
      args = ['show', '--format=', options.commit]
    } else if (options.staged) {
      args = ['diff', '--staged']
    } else if (options.from) {
      args = ['diff', `${options.from}..HEAD`]
    } else {
      args = ['diff', 'HEAD']
    }
    const { stdout } = await this.git(...args)
    return stdout
  }

  /**
   * Returns metadata for a commit (default: HEAD).
   */
  async getCommitInfo(ref = 'HEAD'): Promise<{
    hash: string
    author: string
    date: string
    subject: string
  }> {
    const { stdout } = await this.git('log', '-1', '--format=%H|%an|%ai|%s', ref)
    const [hash, author, date, ...rest] = stdout.trim().split('|')
    return { hash: hash.trim(), author: author.trim(), date: date.trim(), subject: rest.join('|').trim() }
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  // Arguments are passed as an OS-level array via execFile — no shell expansion,
  // no injection risk from caller-supplied branch names or commit hashes.
  private async git(...args: string[]): Promise<{ stdout: string; stderr: string }> {
    try {
      return await execFileAsync('git', args, { cwd: this.projectRoot, timeout: 30_000 })
    } catch (err: any) {
      const msg = err.stderr || err.message || String(err)
      throw new Error(`Git error: ${msg.trim()}`)
    }
  }

  private async getLastCommitHash(): Promise<string> {
    const { stdout } = await this.git('rev-parse', 'HEAD')
    return stdout.trim()
  }

  private async getCommitMessage(hash: string): Promise<string> {
    const { stdout } = await this.git('log', '-1', '--format=%B', hash)
    return stdout.trim()
  }
}

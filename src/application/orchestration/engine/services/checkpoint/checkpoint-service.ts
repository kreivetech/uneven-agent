import { GitManager } from '../../../../../infrastructure/io/git-manager.js'
import { SnapshotManager, Snapshot } from '../../../../../domain/entities/snapshot.js'
import type { Logger } from '../../../../../interfaces/index.js'

export interface Checkpoint {
  id: string
  type: 'git' | 'file'
  timestamp: string
  originalBranch?: string // If git-based, the branch we started from
  fixBranch?: string     // If git-based, the branch created for the fix
  commitHash?: string    // If git-based
  snapshot?: Snapshot    // If file-based
}

/**
 * CheckpointService — Unified interface for code safety and lifecycle.
 * Manages branches, snapshots, and commits to ensure zero-risk code modifications.
 */
export class CheckpointService {
  private git: GitManager
  private snapshots: SnapshotManager

  constructor(private logger: Logger, private projectRoot: string) {
    this.git = new GitManager(logger as any, projectRoot)
    this.snapshots = new SnapshotManager(projectRoot)
  }

  /**
   * Prepares the environment for a new fix attempt.
   * If Git is available, it creates a dedicated fix branch.
   */
  async prepare(errorCode: string): Promise<{ fixBranch?: string; originalBranch?: string }> {
    if (this.git.isGitRepo()) {
      const originalBranch = this.git.currentBranch()
      const fixBranch = await this.git.createFixBranch(errorCode || 'unknown')
      return { fixBranch, originalBranch }
    }
    return {}
  }

  /**
   * Captures the current state of a file before modification.
   */
  async capture(filePath: string, reason: string): Promise<Checkpoint> {
    const isGit = this.git.isGitRepo()
    
    if (isGit) {
      // For Git, the "checkpoint" at this stage is the clean branch state.
      // We still take a lightweight file snapshot for ultra-fast local revert if tests fail.
      const snapshot = await this.snapshots.take(filePath, reason)
      return {
        id: `git-pre:${snapshot.id}`,
        type: 'git',
        timestamp: new Date().toISOString(),
        originalBranch: this.git.currentBranch(),
        snapshot
      }
    }

    const snapshot = await this.snapshots.take(filePath, reason)
    return {
      id: snapshot.id,
      type: 'file',
      timestamp: snapshot.createdAt,
      snapshot
    }
  }

  /**
   * Commits the changes to the permanent history.
   */
  async commit(checkpoint: Checkpoint, opts: {
    files: string[]
    errorCode: string
    errorMessage: string
    filePath: string
    line?: number
    confidence?: number
  }): Promise<Checkpoint> {
    if (this.git.isGitRepo()) {
      const result = await this.git.commitFix(opts)
      return {
        ...checkpoint,
        id: result.commitHash,
        commitHash: result.commitHash,
        timestamp: new Date().toISOString()
      }
    }
    
    // For file-based, the "commit" was the capture itself.
    return checkpoint
  }

  /**
   * Reverts changes and restores the environment to its original state.
   */
  async rollback(checkpoint: Checkpoint, filePath: string, originalBranch?: string): Promise<void> {
    this.logger.info(`Checkpoint: Rolling back changes for ${filePath}...`)

    // 1. Restore file content
    if (checkpoint.snapshot) {
      await this.snapshots.restore(checkpoint.snapshot.id).catch(() => {})
    }

    // 2. Clean up Git state if applicable
    if (this.git.isGitRepo() && checkpoint.type === 'git') {
      const currentBranch = this.git.currentBranch()
      
      if (originalBranch && currentBranch !== originalBranch) {
         // If we are on a fix branch, go back
         await this.git.checkout(originalBranch).catch(() => {})
      }
      
      if (currentBranch.startsWith('uneven-fix-')) {
         // Switch to original if we are still on the fix branch
         const target = originalBranch || 'main'
         await this.git.checkout(target).catch(() => {})
         await this.git.deleteBranch(currentBranch, true).catch(() => {})
      }
    }
  }

  /**
   * Returns true if the project is under Git control.
   */
  isGit(): boolean {
    return this.git.isGitRepo()
  }
}

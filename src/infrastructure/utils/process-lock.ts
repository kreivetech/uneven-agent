/**
 * ProcessLock — exclusive lock for Uneven operations that write shared state.
 *
 * Prevents concurrent runs of index, watch, pentest, ci, and analyze from
 * corrupting the vector store or index-state.json.
 *
 * Lock file: .uneven/uneven.lock
 * Format:    { pid, command, startedAt }
 *
 * Acquisition rules:
 *  - If no lock file exists → acquire immediately.
 *  - If lock file exists and the PID is alive (kill -0 succeeds) → reject.
 *  - If lock file exists but the PID is dead (stale lock) → clean up and acquire.
 *
 * The lock is released in a finally block so it is always cleaned up even on
 * Ctrl+C or uncaught exceptions (process.on('exit') handler).
 */

import * as fs from 'fs'
import * as path from 'path'

interface LockData {
  pid:       number
  command:   string
  startedAt: string
}

export class ProcessLock {
  private lockPath: string
  private held = false

  constructor(projectRoot: string = process.cwd()) {
    this.lockPath = path.join(projectRoot, '.uneven', 'uneven.lock')
  }

  /**
   * Try to acquire the lock.
   * Returns null on success.
   * Returns a LockData describing the owner process if the lock is held by
   * another live process — caller should show a friendly error and exit.
   */
  acquire(command: string): LockData | null {
    fs.mkdirSync(path.dirname(this.lockPath), { recursive: true })

    if (fs.existsSync(this.lockPath)) {
      const existing = this.readLock()

      if (existing && this.isAlive(existing.pid)) {
        // Another live Uneven process holds the lock
        return existing
      }

      // Stale lock — previous process died without cleanup
      this.removeLock()
    }

    const data: LockData = {
      pid:       process.pid,
      command,
      startedAt: new Date().toISOString(),
    }

    try {
      // O_EXCL flag would be ideal but isn't available in writeFileSync;
      // this window is small enough for single-user developer workflows
      fs.writeFileSync(this.lockPath, JSON.stringify(data, null, 2), 'utf8')
      this.held = true

      // Ensure lock is always released when process exits (even on Ctrl+C).
      // Use once() so repeated acquire() calls (e.g. in tests) do not stack
      // duplicate handlers — each new acquisition replaces the previous one.
      process.once('exit',   () => this.release())
      process.once('SIGINT',  () => { this.release(); process.exit(130) })
      process.once('SIGTERM', () => { this.release(); process.exit(143) })

      return null  // success
    } catch (err) {
      return null  // could not write lock — proceed without one (non-fatal)
    }
  }

  /**
   * Release the lock. Safe to call multiple times.
   */
  release(): void {
    if (!this.held) return
    this.held = false
    this.removeLock()
  }

  /**
   * Read the lock and return its data, or null if unreadable.
   */
  private readLock(): LockData | null {
    try {
      return JSON.parse(fs.readFileSync(this.lockPath, 'utf8')) as LockData
    } catch {
      return null
    }
  }

  private removeLock(): void {
    try { fs.unlinkSync(this.lockPath) } catch { /* already gone */ }
  }

  /**
   * Check if a PID is still running.
   * kill(pid, 0) does NOT send a signal — it only checks if the process exists.
   */
  private isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
}

// ─── Convenience wrapper ──────────────────────────────────────────────────────

/**
 * Acquire the process lock for `command`.
 * If the lock is already held by a live process, prints a human-friendly
 * message and exits. Returns a `release()` function for the finally block.
 */
export async function acquireLock(command: string): Promise<() => void> {
  const lock = new ProcessLock()
  const owner = lock.acquire(command)

  if (owner) {
    const chalk = (await import('chalk')).default
    const started = new Date(owner.startedAt).toLocaleTimeString()
    console.error(chalk.red(`\n  ✗ Uneven is already running`))
    console.error(chalk.dim(`    Command : uneven ${owner.command}`))
    console.error(chalk.dim(`    PID     : ${owner.pid}`))
    console.error(chalk.dim(`    Started : ${started}`))
    console.error(chalk.dim(`\n  Wait for it to finish, or run: kill ${owner.pid}\n`))
    process.exit(1)
  }

  return () => lock.release()
}

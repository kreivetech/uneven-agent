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

  /** Stored handler references so a second acquire() can remove the first set. */
  private exitHandler:    (() => void) | null = null
  private sigintHandler:  (() => void) | null = null
  private sigtermHandler: (() => void) | null = null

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

    // Remove stale lock before attempting atomic creation.
    // A live-process check here avoids spending an O_EXCL open only to fail
    // with EEXIST when the file was created by a healthy process.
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
    const content = JSON.stringify(data, null, 2)

    try {
      // O_CREAT | O_EXCL makes the file creation atomic: if another process
      // wins the TOCTOU race between the existsSync check above and this open,
      // the OS returns EEXIST and we treat it the same as the "lock held" path.
      const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY
      const fd = fs.openSync(this.lockPath, flags, 0o600)
      try {
        fs.writeSync(fd, content)
      } finally {
        fs.closeSync(fd)
      }

      this.held = true
      this.registerSignalHandlers()
      return null  // success
    } catch (err: any) {
      if (err.code === 'EEXIST') {
        // Another process created the file in the TOCTOU window — check if live
        const owner = this.readLock()
        if (owner && this.isAlive(owner.pid)) return owner
        // Owner is dead — proceed without a lock (non-fatal for single-user workflows)
      }
      return null  // could not write lock — proceed without one (non-fatal)
    }
  }

  /**
   * Register SIGINT/SIGTERM/exit handlers, removing any previous handlers this
   * instance registered so repeated acquire() calls (e.g. in tests) do not
   * accumulate duplicate entries on the process emitter.
   */
  private registerSignalHandlers(): void {
    if (this.exitHandler)    process.removeListener('exit',    this.exitHandler)
    if (this.sigintHandler)  process.removeListener('SIGINT',  this.sigintHandler)
    if (this.sigtermHandler) process.removeListener('SIGTERM', this.sigtermHandler)

    this.exitHandler    = () => this.release()
    this.sigintHandler  = () => { this.release(); process.exit(130) }
    this.sigtermHandler = () => { this.release(); process.exit(143) }

    process.once('exit',    this.exitHandler)
    process.once('SIGINT',  this.sigintHandler)
    process.once('SIGTERM', this.sigtermHandler)
  }

  /**
   * Release the lock. Safe to call multiple times.
   */
  release(): void {
    if (!this.held) return
    this.held = false
    this.removeLock()

    // Remove signal handlers so they don't accumulate on the process emitter
    // across multiple lock/release cycles (e.g. in tests), which would trigger
    // Node.js's MaxListenersExceededWarning past 10 concurrent instances.
    if (this.exitHandler)    { process.removeListener('exit',    this.exitHandler);    this.exitHandler    = null }
    if (this.sigintHandler)  { process.removeListener('SIGINT',  this.sigintHandler);  this.sigintHandler  = null }
    if (this.sigtermHandler) { process.removeListener('SIGTERM', this.sigtermHandler); this.sigtermHandler = null }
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
export async function acquireLock(command: string, projectRoot?: string): Promise<() => void> {
  const lock = new ProcessLock(projectRoot)
  const owner = lock.acquire(command)

  if (owner) {
    const chalk = (await import('chalk')).default
    const started = new Date(owner.startedAt).toLocaleTimeString()
    
    console.error(chalk.red(`\n  [UE-01000007] ✗ Uneven is already running`))
    
    if (process.env.UNEVEN_DEBUG === '1') {
      console.error(chalk.dim(`    Command : uneven ${owner.command}`))
      console.error(chalk.dim(`    PID     : ${owner.pid}`))
      console.error(chalk.dim(`    Started : ${started}`))
      console.error(chalk.dim(`\n  Wait for it to finish, or run: kill ${owner.pid}\n`))
    } else {
      console.error(chalk.dim('    Another Uneven operation is in progress on this project.'))
      console.error(chalk.dim('    Run with UNEVEN_DEBUG=1 to see technical details.\n'))
    }
    process.exit(1)
  }

  return () => lock.release()
}

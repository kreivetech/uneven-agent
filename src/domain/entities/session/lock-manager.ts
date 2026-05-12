import * as crypto from 'crypto'
import { 
  LOCK_MAX_WAIT_MS, 
  LOCK_POLL_INTERVAL_MS, 
  LOCK_TIMEOUT_MS, 
  LOCK_DEBOUNCE_MS 
} from './constants.js'
import { sleep } from './utils.js'
import { UnevenSession } from './types.js'

export class SessionLockManager {
  private readFn: () => UnevenSession | null
  private patchFn: (updates: any) => Promise<any>
  private lockTimeoutHandle: NodeJS.Timeout | null = null

  constructor(read: () => UnevenSession | null, patch: (updates: any) => Promise<any>) {
    this.readFn = read
    this.patchFn = patch
  }

  async acquireLock(agentName: string): Promise<string> {
    const deadline = Date.now() + LOCK_MAX_WAIT_MS
    while (Date.now() < deadline) {
      const session = this.readFn()
      if (!session?.writeLock.active) break

      if (session.writeLock.pid && !this.isProcessAlive(session.writeLock.pid)) {
        await this.forceReleaseLock()
        break
      }

      if (session.writeLock.lockedAt) {
        const lockAge = Date.now() - new Date(session.writeLock.lockedAt).getTime()
        if (lockAge > (session.writeLock.timeoutMs ?? LOCK_TIMEOUT_MS)) {
          await this.forceReleaseLock()
          break
        }
      }

      await sleep(LOCK_POLL_INTERVAL_MS)
    }

    const sessionAfterWait = this.readFn()
    if (sessionAfterWait?.writeLock.active) {
      throw new Error(
        `[UE-01000007] Could not acquire Uneven write lock within ${LOCK_MAX_WAIT_MS}ms.\n` +
        `Locked by: ${sessionAfterWait.writeLock.lockedBy} (PID ${sessionAfterWait.writeLock.pid}).\n` +
        `Run 'uneven reset' to clear the lock.`
      )
    }

    const lockId = crypto.randomUUID()
    await this.patchFn({
      writeLock: {
        active: true,
        lockedBy: agentName,
        lockedAt: new Date().toISOString(),
        lockId,
        pid: process.pid,
        timeoutMs: LOCK_TIMEOUT_MS,
        debounceMs: LOCK_DEBOUNCE_MS,
      },
    })

    const written = this.readFn()
    if (written?.writeLock.lockId !== lockId) {
      throw new Error('[UE-01000007] Could not acquire Uneven write lock — another agent won the race.')
    }

    this.lockTimeoutHandle = setTimeout(() => {
      this.lockTimeoutHandle = null
      this.forceReleaseLock().catch(err => {
        // Timeout-based emergency release — log and continue; stale-lock detector
        // will clean up on the next acquire() if this fails.
        console.error(`  [UE-01999999] ✗ [SessionLockManager] timeout release failed: ${err}`)
      })
    }, LOCK_TIMEOUT_MS)
    this.lockTimeoutHandle.unref()

    return lockId
  }

  async releaseLock(lockId: string): Promise<void> {
    const session = this.readFn()
    if (!session || session.writeLock.lockId !== lockId) return

    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }

    await this.forceReleaseLock()
  }

  async forceReleaseLock(): Promise<void> {
    await this.patchFn({
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
        pid: null,
      },
    })
  }

  async emergencyReleaseLock(): Promise<void> {
    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }
    await this.forceReleaseLock()
  }

  async withLock<T>(agentName: string, fn: () => Promise<T>): Promise<T> {
    const lockId = await this.acquireLock(agentName)
    try {
      return await fn()
    } finally {
      await this.releaseLock(lockId)
    }
  }

  private isProcessAlive(pid: number): boolean {
    try {
      // Signal 0 checks whether a process exists without killing it
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
}

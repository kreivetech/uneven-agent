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
  private patchFn: (updates: any) => void
  private lockTimeoutHandle: NodeJS.Timeout | null = null

  constructor(read: () => UnevenSession | null, patch: (updates: any) => void) {
    this.readFn = read
    this.patchFn = patch
  }

  async acquireLock(agentName: string): Promise<string> {
    const deadline = Date.now() + LOCK_MAX_WAIT_MS
    while (Date.now() < deadline) {
      const session = this.readFn()
      if (!session?.writeLock.active) break

      if (session.writeLock.lockedAt) {
        const lockAge = Date.now() - new Date(session.writeLock.lockedAt).getTime()
        if (lockAge > (session.writeLock.timeoutMs ?? LOCK_TIMEOUT_MS)) {
          this.forceReleaseLock()
          break
        }
      }

      await sleep(LOCK_POLL_INTERVAL_MS)
    }

    const sessionAfterWait = this.readFn()
    if (sessionAfterWait?.writeLock.active) {
      throw new Error(
        `Could not acquire Uneven write lock within ${LOCK_MAX_WAIT_MS}ms.\n` +
        `Locked by: ${sessionAfterWait.writeLock.lockedBy}.\n` +
        `Run 'uneven reset' to clear the lock.`
      )
    }

    const lockId = crypto.randomUUID()
    this.patchFn({
      writeLock: {
        active: true,
        lockedBy: agentName,
        lockedAt: new Date().toISOString(),
        lockId,
        timeoutMs: LOCK_TIMEOUT_MS,
        debounceMs: LOCK_DEBOUNCE_MS,
      },
    })

    const written = this.readFn()
    if (written?.writeLock.lockId !== lockId) {
      throw new Error('Could not acquire Uneven write lock — another agent won the race.')
    }

    this.lockTimeoutHandle = setTimeout(() => {
      this.lockTimeoutHandle = null
      this.forceReleaseLock()
    }, LOCK_TIMEOUT_MS)

    return lockId
  }

  releaseLock(lockId: string): void {
    const session = this.readFn()
    if (!session || session.writeLock.lockId !== lockId) return

    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }

    this.forceReleaseLock()
  }

  forceReleaseLock(): void {
    this.patchFn({
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
      },
    })
  }

  emergencyReleaseLock(): void {
    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }
    this.forceReleaseLock()
  }

  async withLock<T>(agentName: string, fn: () => Promise<T>): Promise<T> {
    const lockId = await this.acquireLock(agentName)
    try {
      return await fn()
    } finally {
      this.releaseLock(lockId)
    }
  }
}

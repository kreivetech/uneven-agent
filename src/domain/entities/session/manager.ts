import * as fs from 'fs'
import * as fsp from 'fs/promises'
import * as path from 'path'
import * as crypto from 'crypto'
import { 
  UnevenSession, 
  PendingDiff, 
  DeepPartial 
} from './types.js'
import { 
  SESSION_FILE, 
  UNEVEN_VERSION, 
  STALE_THRESHOLD_MS,
  LOCK_TIMEOUT_MS,
  LOCK_DEBOUNCE_MS
} from './constants.js'
import { deepMerge } from './utils.js'
import { SessionLockManager } from './lock-manager.js'

export class SessionManager {
  private sessionPath: string
  private lockManager: SessionLockManager
  private queue: Promise<any> = Promise.resolve()

  constructor(projectRoot: string = process.cwd()) {
    console.log('  [DEBUG] SessionManager root:', projectRoot);
    this.sessionPath = path.join(projectRoot, SESSION_FILE)
    console.log('  [DEBUG] SessionManager path:', this.sessionPath);
    this.lockManager = new SessionLockManager(
      () => this.read(),
      (updates) => this.patch(updates)
    )
  }

  /**
   * Serializes a task to ensure atomic state updates.
   */
  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => {}) // Prevent queue stall on error
    return next
  }

  // ── Read / Write ────────────────────────────────────────────────────────────

  /**
   * Reads the current session. Still synchronous for simple read-only access
   * but uses try/catch to handle corruption during reading.
   */
  read(): UnevenSession | null {
    try {
      if (!fs.existsSync(this.sessionPath)) return null
      const raw = fs.readFileSync(this.sessionPath, 'utf8')
      return JSON.parse(raw) as UnevenSession
    } catch {
      return null
    }
  }

  /**
   * Asynchronous, atomic write using tmp-file and rename.
   * Ensures that if the process dies mid-write, the original file is preserved.
   */
  private async atomicWrite(session: UnevenSession): Promise<void> {
    const tmpPath = `${this.sessionPath}.tmp`
    try {
      console.log('  [DEBUG] SessionManager writing to:', this.sessionPath);
      await fsp.mkdir(path.dirname(this.sessionPath), { recursive: true })
      await fsp.writeFile(tmpPath, JSON.stringify(session, null, 2), 'utf8')
      
      try {
        await fsp.rename(tmpPath, this.sessionPath)
      } catch (err: any) {
        if (err.code === 'EXDEV') {
          // Cross-device link: rename fails across different mount points or /tmp
          await fsp.copyFile(tmpPath, this.sessionPath)
          await fsp.unlink(tmpPath)
        } else {
          throw err
        }
      }
    } catch (error) {
      // Cleanup tmp file if something failed
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
      throw error
    }
  }

  /**
   * Synchronous fallback for critical shutdown paths
   */
  writeSync(session: UnevenSession): void {
    const tmpPath = `${this.sessionPath}.tmp`
    try {
      fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true })
      fs.writeFileSync(tmpPath, JSON.stringify(session, null, 2), 'utf8')
      fs.renameSync(tmpPath, this.sessionPath)
    } catch {
      // Last resort: try direct write if atomic fails
      fs.writeFileSync(this.sessionPath, JSON.stringify(session, null, 2), 'utf8')
    }
  }

  async patch(updates: DeepPartial<UnevenSession>): Promise<UnevenSession> {
    return this.enqueue(async () => {
      const current = this.read() ?? this.defaultSession()
      const merged = deepMerge(current, updates) as UnevenSession
      await this.atomicWrite(merged)
      return merged
    })
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  async create(config: {
    mode?: 'development' | 'production'
    autoFix?: boolean
    confirmBeforeFix?: boolean
    alertOnly?: boolean
    brain?: { provider: string; model: string }
    knowledge?: { dirs?: string[]; files?: string[]; urls?: string[] }
  }): Promise<UnevenSession> {
    return this.enqueue(async () => {
      const session = this.defaultSession()
      session.mode = config.mode ?? 'development'
      session.autoFix = config.autoFix ?? true
      session.confirmBeforeFix = config.confirmBeforeFix ?? false
      session.alertOnly = config.alertOnly ?? false

      if (config.brain) {
        session.brain.provider = config.brain.provider
        session.brain.model = config.brain.model
      }

      if (config.knowledge) {
        session.knowledge.indexedDirs = config.knowledge.dirs ?? []
        session.knowledge.indexedFiles = config.knowledge.files ?? []
        session.knowledge.indexedUrls = config.knowledge.urls ?? []
      }

      await this.atomicWrite(session)
      return session
    })
  }

  async end(): Promise<void> {
    await this.patch({
      watcher: { active: false, pid: null },
      writeLock: { active: false, lockedBy: null, lockedAt: null, lockId: null },
    })
  }

  destroy(): void {
    if (fs.existsSync(this.sessionPath)) {
      fs.unlinkSync(this.sessionPath)
    }
  }

  // ── Updates ─────────────────────────────────────────────────────────────────

  async markIndexed(opts: {
    dirs?: string[]; files?: string[]; urls?: string[]; dbConnected?: boolean
  }): Promise<void> {
    await this.patch({
      knowledge: {
        lastIndexedAt: new Date().toISOString(),
        staleness: 'fresh',
        ...(opts.dirs !== undefined && { indexedDirs: opts.dirs }),
        ...(opts.files !== undefined && { indexedFiles: opts.files }),
        ...(opts.urls !== undefined && { indexedUrls: opts.urls }),
        ...(opts.dbConnected !== undefined && { dbConnected: opts.dbConnected }),
      },
    })
  }

  computeStaleness(): 'fresh' | 'stale' | 'unknown' {
    const session = this.read()
    if (!session?.knowledge.lastIndexedAt) return 'unknown'
    const age = Date.now() - new Date(session.knowledge.lastIndexedAt).getTime()
    return age < STALE_THRESHOLD_MS ? 'fresh' : 'stale'
  }

  async watcherStarted(terminal: string, pid: number): Promise<void> {
    await this.patch({ watcher: { active: true, terminal, pid } })
  }

  async watcherStopped(): Promise<void> {
    await this.patch({ watcher: { active: false, pid: null } })
  }

  async pentesterStarted(mode: 'static' | 'active', target?: string): Promise<void> {
    await this.patch({ pentester: { enabled: true, mode, target: target ?? null } })
  }

  async pentesterDone(): Promise<void> {
    await this.patch({ pentester: { enabled: false, mode: null, target: null } })
  }

  async brainReady(provider: string, model: string): Promise<void> {
    await this.patch({ brain: { provider, model, ready: true } })
  }

  // ── Pending Diffs ───────────────────────────────────────────────────────────

  async addPendingDiff(diff: PendingDiff): Promise<void> {
    await this.enqueue(async () => {
      const session = this.read() ?? this.defaultSession()
      session.pendingDiffs.push(diff)
      await this.atomicWrite(session)
    })
  }

  async resolveDiff(id: string, status: 'approved' | 'rejected' | 'applied'): Promise<void> {
    await this.enqueue(async () => {
      const session = this.read()
      if (!session) return
      const diff = session.pendingDiffs.find(d => d.id === id)
      if (diff) diff.status = status
      await this.atomicWrite(session)
    })
  }

  async updateAutoFix(autoFix: boolean): Promise<void> {
    await this.patch({ autoFix })
  }

  getPendingDiffs(): PendingDiff[] {
    return [...(this.read()?.pendingDiffs ?? [])].reverse()
  }

  async clearResolvedDiffs(): Promise<void> {
    await this.enqueue(async () => {
      const session = this.read()
      if (!session) return
      session.pendingDiffs = session.pendingDiffs.filter(d => d.status === 'pending')
      await this.atomicWrite(session)
    })
  }

  // ── Write Lock (Delegated) ──────────────────────────────────────────────────

  async acquireLock(agentName: string): Promise<string> {
    return this.lockManager.acquireLock(agentName)
  }

  async releaseLock(lockId: string): Promise<void> {
    await this.lockManager.releaseLock(lockId)
  }

  async emergencyReleaseLock(): Promise<void> {
    await this.lockManager.emergencyReleaseLock()
  }

  async withLock<T>(agentName: string, fn: () => Promise<T>): Promise<T> {
    return this.lockManager.withLock(agentName, fn)
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private defaultSession(): UnevenSession {
    return {
      sessionId: crypto.randomUUID(),
      startedAt: new Date().toISOString(),
      unevenVersion: UNEVEN_VERSION,
      projectRoot: process.cwd(),
      mode: 'development',
      autoFix: true,
      confirmBeforeFix: false,
      alertOnly: false,
      knowledge: {
        lastIndexedAt: null,
        indexedDirs: [],
        indexedFiles: [],
        indexedUrls: [],
        dbConnected: false,
        staleness: 'unknown',
      },
      brain: { provider: 'local', model: 'llama3.2', ready: false },
      watcher: { active: false, terminal: null, pid: null },
      pentester: { enabled: false, mode: null, target: null },
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
        pid: null,
        timeoutMs: LOCK_TIMEOUT_MS,
        debounceMs: LOCK_DEBOUNCE_MS,
      },
      pendingDiffs: [],
    }
  }
}

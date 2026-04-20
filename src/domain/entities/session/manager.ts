import * as fs from 'fs'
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

  constructor(projectRoot: string = process.cwd()) {
    this.sessionPath = path.join(projectRoot, SESSION_FILE)
    this.lockManager = new SessionLockManager(
      () => this.read(),
      (updates) => this.patch(updates)
    )
  }

  // ── Read / Write ────────────────────────────────────────────────────────────

  read(): UnevenSession | null {
    try {
      if (!fs.existsSync(this.sessionPath)) return null
      const raw = fs.readFileSync(this.sessionPath, 'utf8')
      return JSON.parse(raw) as UnevenSession
    } catch {
      return null
    }
  }

  private write(session: UnevenSession): void {
    fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true })
    fs.writeFileSync(this.sessionPath, JSON.stringify(session, null, 2), 'utf8')
  }

  private patch(updates: DeepPartial<UnevenSession>): UnevenSession {
    const current = this.read() ?? this.defaultSession()
    const merged = deepMerge(current, updates) as UnevenSession
    this.write(merged)
    return merged
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  create(config: {
    mode?: 'development' | 'production'
    autoFix?: boolean
    confirmBeforeFix?: boolean
    alertOnly?: boolean
    brain?: { provider: string; model: string }
    knowledge?: { dirs?: string[]; files?: string[]; urls?: string[] }
  }): UnevenSession {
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

    this.write(session)
    return session
  }

  end(): void {
    this.patch({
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

  markIndexed(opts: {
    dirs?: string[]; files?: string[]; urls?: string[]; dbConnected?: boolean
  }): void {
    this.patch({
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

  watcherStarted(terminal: string, pid: number): void {
    this.patch({ watcher: { active: true, terminal, pid } })
  }

  watcherStopped(): void {
    this.patch({ watcher: { active: false, pid: null } })
  }

  pentesterStarted(mode: 'static' | 'active', target?: string): void {
    this.patch({ pentester: { enabled: true, mode, target: target ?? null } })
  }

  pentesterDone(): void {
    this.patch({ pentester: { enabled: false, mode: null, target: null } })
  }

  brainReady(provider: string, model: string): void {
    this.patch({ brain: { provider, model, ready: true } })
  }

  // ── Pending Diffs ───────────────────────────────────────────────────────────

  addPendingDiff(diff: PendingDiff): void {
    const session = this.read() ?? this.defaultSession()
    session.pendingDiffs.push(diff)
    this.write(session)
  }

  resolveDiff(id: string, status: 'approved' | 'rejected' | 'applied'): void {
    const session = this.read()
    if (!session) return
    const diff = session.pendingDiffs.find(d => d.id === id)
    if (diff) diff.status = status
    this.write(session)
  }

  updateAutoFix(autoFix: boolean): void {
    this.patch({ autoFix })
  }

  getPendingDiffs(): PendingDiff[] {
    return [...(this.read()?.pendingDiffs ?? [])].reverse()
  }

  clearResolvedDiffs(): void {
    const session = this.read()
    if (!session) return
    session.pendingDiffs = session.pendingDiffs.filter(d => d.status === 'pending')
    this.write(session)
  }

  // ── Write Lock (Delegated) ──────────────────────────────────────────────────

  async acquireLock(agentName: string): Promise<string> {
    return this.lockManager.acquireLock(agentName)
  }

  releaseLock(lockId: string): void {
    this.lockManager.releaseLock(lockId)
  }

  emergencyReleaseLock(): void {
    this.lockManager.emergencyReleaseLock()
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
        timeoutMs: LOCK_TIMEOUT_MS,
        debounceMs: LOCK_DEBOUNCE_MS,
      },
      pendingDiffs: [],
    }
  }
}

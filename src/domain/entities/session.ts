/**
 * Uneven Session Manager
 *
 * Manages .uneven/session.json — machine-readable snapshot of the current
 * Uneven session state. LLM agents read this file before taking any action.
 *
 * Implements UNEVEN_SESSION_PROTOCOL.md and UNEVEN_WRITE_LOCK_PROTOCOL.md
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

// ─── Types ────────────────────────────────────────────────────────────────────
/**
 * A fix suggestion posted to session.json when autoFix=false.
 * The human user reviews and applies it via CLI (uneven-ai diff --apply),
 * or directly in the terminal during a watch session.
 */
export interface PendingDiff {
  id: string                // UUID — used by CLI and agents to reference this diff
  createdAt: string         // ISO 8601
  file: string              // absolute path of the file to be fixed
  errorCode: string         // e.g. "TS2339", "ReferenceError"
  errorMessage: string      // full error message
  errorLine: number         // 1-based line number of the error
  explanation: string       // LLM explanation of why the error occurs
  suggestedFix: string      // short description of the proposed fix
  beforeCode: string        // original code block (captured at detection time)
  afterCode: string         // proposed replacement code block
  confidence: number        // 0–1
  expectedChecksum: string  // SHA-256 of file at detection time — guards against stale applies
  status: 'pending' | 'approved' | 'rejected' | 'applied'
}

export interface UnevenSession {
  sessionId: string
  startedAt: string
  unevenVersion: string
  projectRoot: string

  mode: 'development' | 'production'
  autoFix: boolean
  confirmBeforeFix: boolean
  alertOnly: boolean

  knowledge: {
    lastIndexedAt: string | null
    indexedDirs: string[]
    indexedFiles: string[]
    indexedUrls: string[]
    dbConnected: boolean
    staleness: 'fresh' | 'stale' | 'unknown'
  }

  brain: {
    provider: string
    model: string
    ready: boolean
  }

  watcher: {
    active: boolean
    terminal: string | null
    pid: number | null
  }

  pentester: {
    enabled: boolean
    mode: 'static' | 'active' | null
    target: string | null
  }

  writeLock: {
    active: boolean
    lockedBy: string | null
    lockedAt: string | null
    lockId: string | null
    timeoutMs: number
    debounceMs: number
  }

  pendingDiffs: PendingDiff[]
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SESSION_FILE = '.uneven/session.json'
const UNEVEN_VERSION = '1.0.8'
const STALE_THRESHOLD_MS = 60 * 60 * 1000 // 1 hour
const LOCK_TIMEOUT_MS = 30_000             // 30 seconds
const LOCK_DEBOUNCE_MS = 1_500             // 1.5 seconds
const LOCK_POLL_INTERVAL_MS = 500
const LOCK_MAX_WAIT_MS = 5_000

// ─── Session Manager ──────────────────────────────────────────────────────────

export class SessionManager {
  private sessionPath: string
  private lockTimeoutHandle: NodeJS.Timeout | null = null

  constructor(projectRoot: string = process.cwd()) {
    this.sessionPath = path.join(projectRoot, SESSION_FILE)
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

  /**
   * Create a fresh session. Called by `uneven start`.
   */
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

  /**
   * Mark session as ended. Called on process exit.
   */
  end(): void {
    const session = this.read()
    if (!session) return

    this.patch({
      watcher: { active: false, pid: null },
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
      },
    })
  }

  /**
   * Remove session file entirely.
   */
  destroy(): void {
    if (fs.existsSync(this.sessionPath)) {
      fs.unlinkSync(this.sessionPath)
    }
  }

  // ── Knowledge Updates ───────────────────────────────────────────────────────

  /**
   * Mark knowledge base as freshly indexed. Called after `uneven index`.
   */
  markIndexed(opts: {
    dirs?: string[]
    files?: string[]
    urls?: string[]
    dbConnected?: boolean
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

  /**
   * Compute staleness based on lastIndexedAt timestamp.
   */
  computeStaleness(): 'fresh' | 'stale' | 'unknown' {
    const session = this.read()
    if (!session?.knowledge.lastIndexedAt) return 'unknown'
    const age = Date.now() - new Date(session.knowledge.lastIndexedAt).getTime()
    return age < STALE_THRESHOLD_MS ? 'fresh' : 'stale'
  }

  // ── Watcher Updates ─────────────────────────────────────────────────────────

  /**
   * Mark watcher as active. Called by `uneven watch`.
   */
  watcherStarted(terminal: string, pid: number): void {
    this.patch({ watcher: { active: true, terminal, pid } })
  }

  /**
   * Mark watcher as stopped.
   */
  watcherStopped(): void {
    this.patch({ watcher: { active: false, pid: null } })
  }

  // ── Pentester Updates ───────────────────────────────────────────────────────

  /**
   * Mark pentester as active. Called by `uneven pentest`.
   */
  pentesterStarted(mode: 'static' | 'active', target?: string): void {
    this.patch({
      pentester: {
        enabled: true,
        mode,
        target: target ?? null,
      },
    })
  }

  /**
   * Mark pentester as done.
   */
  pentesterDone(): void {
    this.patch({ pentester: { enabled: false, mode: null, target: null } })
  }

  // ── Brain Updates ───────────────────────────────────────────────────────────

  /**
   * Mark brain as ready.
   */
  brainReady(provider: string, model: string): void {
    this.patch({ brain: { provider, model, ready: true } })
  }

  // ── Pending Diffs ───────────────────────────────────────────────────────────
  /**
   * Post a pending diff to session.json.
   * Called by the engine when autoFix=false — instead of auto-applying, Uneven
   * publishes the suggestion so the user can review and apply it later.
   */
  addPendingDiff(diff: PendingDiff): void {
    const session = this.read() ?? this.defaultSession()
    session.pendingDiffs.push(diff)
    this.write(session)
  }

  /**
   * Resolve a pending diff by ID.
   * Used by the CLI and the internal apply path.
   */
  resolveDiff(id: string, status: 'approved' | 'rejected' | 'applied'): void {
    const session = this.read()
    if (!session) return
    const diff = session.pendingDiffs.find(d => d.id === id)
    if (diff) diff.status = status
    this.write(session)
  }

  /**
   * Update autoFix state in the current session.
   * This allows dynamic toggling via CLI without modifying the main config file.
   */
  updateAutoFix(autoFix: boolean): void {
    this.patch({ autoFix })
  }

  /**
   * Return all pending diffs, newest first.
   */
  getPendingDiffs(): PendingDiff[] {
    return [...(this.read()?.pendingDiffs ?? [])].reverse()
  }

  /**
   * Remove all resolved (approved/rejected/applied) diffs, keeping only pending ones.
   */
  clearResolvedDiffs(): void {
    const session = this.read()
    if (!session) return
    session.pendingDiffs = session.pendingDiffs.filter(d => d.status === 'pending')
    this.write(session)
  }

  // ── Write Lock ──────────────────────────────────────────────────────────────

  /**
   * Acquire write lock. Waits up to LOCK_MAX_WAIT_MS for existing lock to release.
   * Returns the lockId on success, throws on timeout.
   *
   * Implements UNEVEN_WRITE_LOCK_PROTOCOL.md — Acquiring the Lock section.
   */
  async acquireLock(agentName: string): Promise<string> {
    // Wait for existing lock to release
    const deadline = Date.now() + LOCK_MAX_WAIT_MS
    while (Date.now() < deadline) {
      const session = this.read()
      if (!session?.writeLock.active) break

      // Check if existing lock has timed out
      if (session.writeLock.lockedAt) {
        const lockAge = Date.now() - new Date(session.writeLock.lockedAt).getTime()
        if (lockAge > (session.writeLock.timeoutMs ?? LOCK_TIMEOUT_MS)) {
          this.forceReleaseLock(session.writeLock.lockedBy ?? 'unknown', session.writeLock.lockId ?? '')
          break
        }
      }

      await sleep(LOCK_POLL_INTERVAL_MS)
    }

    // Check if still locked after wait
    const sessionAfterWait = this.read()
    if (sessionAfterWait?.writeLock.active) {
      const lockedBy = sessionAfterWait.writeLock.lockedBy
      const lockedAt = sessionAfterWait.writeLock.lockedAt
      throw new Error(
        `Could not acquire Uneven write lock within ${LOCK_MAX_WAIT_MS}ms.\n` +
        `Locked by: ${lockedBy} since ${lockedAt}.\n` +
        `Run 'uneven reset' to clear the lock.`
      )
    }

    // Acquire lock — write then immediately verify our lockId won the race.
    // A concurrent process may have written its own lockId in the same window;
    // if so, our lockId will not be in the file and we throw instead of
    // silently proceeding with a lock we do not actually hold.
    const lockId = crypto.randomUUID()
    this.patch({
      writeLock: {
        active: true,
        lockedBy: agentName,
        lockedAt: new Date().toISOString(),
        lockId,
        timeoutMs: LOCK_TIMEOUT_MS,
        debounceMs: LOCK_DEBOUNCE_MS,
      },
    })
    const written = this.read()
    if (written?.writeLock.lockId !== lockId) {
      throw new Error(
        'Could not acquire Uneven write lock — another agent won the race. ' +
        'Retry or run \'uneven reset\' to clear the lock.'
      )
    }

    // Set auto-release timeout. Nullify handle before calling forceReleaseLock so
    // that a concurrent acquireLock's emergencyReleaseLock cannot cancel the new handle.
    this.lockTimeoutHandle = setTimeout(() => {
      this.lockTimeoutHandle = null
      this.forceReleaseLock(agentName, lockId)
    }, LOCK_TIMEOUT_MS)

    return lockId
  }

  /**
   * Release write lock. Must present matching lockId.
   * Implements UNEVEN_WRITE_LOCK_PROTOCOL.md — Releasing the Lock section.
   */
  releaseLock(lockId: string): void {
    const session = this.read()
    if (!session) return

    if (session.writeLock.lockId !== lockId) {
      // Lock was taken by someone else or already released — ignore
      return
    }

    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }

    this.patch({
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
      },
    })
  }

  /**
   * Force-release a lock (timeout or emergency). Logs [lock-timeout] event.
   */
  private forceReleaseLock(lockedBy: string, lockId: string): void {
    this.patch({
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
      },
    })
    // Log is written by the caller (Logger) — we just update state here
  }

  /**
   * Emergency lock release. Called by `uneven reset`.
   */
  emergencyReleaseLock(): void {
    const session = this.read()
    if (!session?.writeLock.active) return

    if (this.lockTimeoutHandle) {
      clearTimeout(this.lockTimeoutHandle)
      this.lockTimeoutHandle = null
    }

    this.patch({
      writeLock: {
        active: false,
        lockedBy: null,
        lockedAt: null,
        lockId: null,
      },
    })
  }

  /**
   * Execute a function with write lock held. Always releases in finally.
   * Implements the agent pseudocode from UNEVEN_WRITE_LOCK_PROTOCOL.md.
   */
  async withLock<T>(agentName: string, fn: () => Promise<T>): Promise<T> {
    const lockId = await this.acquireLock(agentName)
    try {
      return await fn()
    } finally {
      this.releaseLock(lockId)
    }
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
      brain: {
        provider: 'local',
        model: 'llama3.2',
        ready: false,
      },
      watcher: {
        active: false,
        terminal: null,
        pid: null,
      },
      pentester: {
        enabled: false,
        mode: null,
        target: null,
      },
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

// ─── Utilities ────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K]
}

function deepMerge(target: any, source: any): any {
  const result = { ...target }
  for (const key of Object.keys(source)) {
    if (
      source[key] !== null &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] !== null &&
      typeof target[key] === 'object'
    ) {
      result[key] = deepMerge(target[key], source[key])
    } else {
      result[key] = source[key]
    }
  }
  return result
}

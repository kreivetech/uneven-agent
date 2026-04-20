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
    pid: number | null
    timeoutMs: number
    debounceMs: number
  }

  pendingDiffs: PendingDiff[]
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K]
}

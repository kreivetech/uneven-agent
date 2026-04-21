import type { Logger } from '../../../infrastructure/io/logger/index.js'
import type { SnapshotManager } from '../../../domain/entities/snapshot.js'
import type { GitManager } from '../../../infrastructure/io/git-manager.js'
import type { TestRunner } from '../test-runner.js'
import type { KnowledgeRetriever } from '../../orchestration/knowledge-retriever.js'
import type { SafetyGuard } from '../../../domain/services/safety-guard.js'
import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'

export interface FixSuggestion {
  error: ParsedError
  explanation: string
  suggestedFix: string
  beforeCode: string
  afterCode: string
  confidence: number
  groundedInKB?: boolean
  kbSources?: string[]
}

export interface FixOptions {
  createBranch?: boolean
  commitFix?: boolean
  runTests?: boolean
  revertOnFailure?: boolean
  expectedChecksum?: string
}

export interface LockCallbacks {
  acquire: (name: string) => Promise<string>
  release: (lockId: string) => void
}

export interface FixApplyResult {
  applied: boolean
  snapshotId: string | null
  branch: string | null
  commitHash: string | null
  testResult: import('../test-runner.js').TestResult | null
  testValidated: boolean
  revertedDueToFailure: boolean
}

export interface FixCtx {
  logger: Logger
  snapshots: SnapshotManager
  git: GitManager
  testRunner: TestRunner
  retriever: KnowledgeRetriever | null
  safetyGuard: SafetyGuard
  lock: LockCallbacks | null
  fixAttempts: Map<string, number>
  MAX_RETRIES: number
  projectRoot: string
}

import type { Logger, SecurityFinding } from './index.js'
import type { ParsedError } from '../infrastructure/utils/error-parser/index.js'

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

import type { TestResult } from './testing.js'

export interface FixApplyResult {
  applied: boolean
  checkpoint?: any
  snapshotId: string | null
  branch: string | null
  commitHash: string | null
  testResult: TestResult | null
  testValidated: boolean
  revertedDueToFailure: boolean
}

export interface FixCtx {
  logger: Logger
  config: any
  checkpoints: any
  snapshots: any
  git: any
  testRunner: any
  retriever: any | null
  safetyGuard: any
  lock: LockCallbacks | null
  fixAttempts: Map<string, number>
  MAX_RETRIES: number
  projectRoot: string
}

/**
 * Heuristic fix strategy for a specific ecosystem or error type.
 */
export interface FixStrategy {
  name: string
  canHandle(error: ParsedError): boolean
  suggest(error: ParsedError): FixSuggestion | null
}

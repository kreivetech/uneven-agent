import { Logger } from '../../../infrastructure/io/logger/index.js'
import { SnapshotManager } from '../../../domain/entities/snapshot.js'
import { GitManager } from '../../../infrastructure/io/git-manager.js'
import { TestRunner } from '../test-runner.js'
import type { KnowledgeRetriever } from '../../orchestration/knowledge-retriever.js'
import { SafetyGuard } from '../../../domain/services/safety-guard.js'
import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import type { FixSuggestion, FixOptions, FixApplyResult, LockCallbacks, FixCtx } from './context.js'
import { doSuggestFix } from './suggest.js'
import { doApplyFix } from './apply.js'

export type { FixSuggestion, FixOptions, FixApplyResult, LockCallbacks }

export class FixEngine implements FixCtx {
  logger: Logger
  snapshots: SnapshotManager
  git: GitManager
  testRunner: TestRunner
  retriever: KnowledgeRetriever | null
  safetyGuard: SafetyGuard
  lock: LockCallbacks | null
  fixAttempts: Map<string, number> = new Map()
  readonly MAX_RETRIES = 5

  projectRoot: string

  constructor(logger: Logger, projectRoot: string = process.cwd(), retriever?: KnowledgeRetriever, lock?: LockCallbacks) {
    this.logger = logger
    this.projectRoot = projectRoot
    this.snapshots = new SnapshotManager()
    this.git = new GitManager(logger)
    this.testRunner = new TestRunner(logger)
    this.retriever = retriever ?? null
    this.safetyGuard = new SafetyGuard(this.logger)
    this.lock = lock ?? null
  }

  suggestFix(error: ParsedError): Promise<FixSuggestion | null> {
    return doSuggestFix(this, error)
  }

  applyFix(fix: FixSuggestion, filePath: string, opts?: FixOptions): Promise<FixApplyResult> {
    return doApplyFix(this, fix, filePath, opts)
  }
}

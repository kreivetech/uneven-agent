import type { UnevenConfig, EventType } from '../../../../types/index.js'
import type { Logger } from '../../../infrastructure/io/logger/index.js'
import type { SessionManager } from '../../../domain/entities/session/index.js'
import type { IncrementalIndex } from '../incremental-index.js'
import type { SafetyGuard } from '../../../domain/services/safety-guard.js'
import type { HardwareDetector } from '../../../domain/services/hardware-detector.js'
import type { DataSecurityContext } from '../../analysis/data-security/context.js'
import { IGNORED_DIRS, SUPPORTED_EXTENSIONS, IGNORED_EXTENSIONS } from '../../../infrastructure/utils/file-constants.js'

export { IGNORED_DIRS, SUPPORTED_EXTENSIONS, IGNORED_EXTENSIONS }

/**
 * EngineCtx — The global execution context for the Uneven AI engine.
 * Holds references to core services, session state, and configuration.
 */
export interface EngineCtx {
  config: UnevenConfig
  logger: Logger
  session: SessionManager
  incrementalIndex: IncrementalIndex
  initialized: boolean
  running: boolean
  activeFixes: Set<string>
  unloadTimer: NodeJS.Timeout | null
  sessionFixAttempts: Map<string, number>
  fileFixQueue: Map<string, Promise<void>>
  debounceTimers: Map<string, NodeJS.Timeout>
  safetyGuard: SafetyGuard
  dataSecurity: DataSecurityContext
  hardwareDetector: HardwareDetector
  stopSignal: (() => void) | null
  projectRoot: string
  emitEvent(type: EventType, data: unknown): void
  lastTokensUsed?: number
  totalTokensUsed?: number
}

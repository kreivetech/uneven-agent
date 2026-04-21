import type { UnevenConfig, EventType } from '../../../../types/index.js'
import type { Logger } from '../../../infrastructure/io/logger/index.js'
import type { SessionManager } from '../../../domain/entities/session/index.js'
import type { IncrementalIndex } from '../incremental-index.js'
import type { SafetyGuard } from '../../../domain/services/safety-guard.js'
import type { HardwareDetector } from '../../../domain/services/hardware-detector.js'
import type { DataSecurityContext } from '../../analysis/data-security/context.js'

export const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', 'target', 'bin', 'obj',
  'venv', 'env', '__pycache__', '.git', '.svn', '.hg', '.uneven',
  'tests', 'test', 'spec', 'mocks', '__tests__',
])

export const SUPPORTED_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx',
  '.json', '.md', '.txt', '.yaml', '.yml',
  '.rs', '.py', '.go', '.java', '.cpp', '.c', '.toml',
  '.xls', '.xlsx', '.csv', '.docx', '.pdf',
  '.cbl', '.cob', '.asm', '.s',
])

export const IGNORED_EXTENSIONS = new Set(['.env', '.pem', '.key', '.crt', '.pfx', '.db-shm', '.db-wal'])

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
}

import { EventEmitter } from 'events'
import * as path from 'path'
import type { UnevenConfig, UnevenEvent, UnevenEventHandler, EventType } from '../../../../types/index.js'
import { Logger } from '../../../infrastructure/io/logger/index.js'
import { SessionManager } from '../../../domain/entities/session/index.js'
import { IncrementalIndex } from '../incremental-index.js'
import { SafetyGuard } from '../../../domain/services/safety-guard.js'
import { HardwareDetector } from '../../../domain/services/hardware-detector.js'
import { DataSecurityContext } from '../../analysis/data-security/context.js'
import { doInit, doStop } from './lifecycle.js'
import { doPlanIndex, doIndex } from './indexer.js'
import { doAsk } from './ask.js'
import { doExplain } from './explain.js'
import { doWatch } from './watcher.js'
import { doPentest } from './pentest.js'
import type { EngineCtx } from './context.js'

export class Uneven extends EventEmitter implements EngineCtx {
  config: UnevenConfig
  logger: Logger
  session: SessionManager
  incrementalIndex: IncrementalIndex
  initialized: boolean = false
  running: boolean = false
  activeFixes: Set<string> = new Set()
  unloadTimer: NodeJS.Timeout | null = null
  sessionFixAttempts: Map<string, number> = new Map()
  fileFixQueue: Map<string, Promise<void>> = new Map()
  debounceTimers: Map<string, NodeJS.Timeout> = new Map()
  safetyGuard: SafetyGuard
  dataSecurity: DataSecurityContext
  hardwareDetector: HardwareDetector
  stopSignal: (() => void) | null = null
  projectRoot!: string
  lastTokensUsed?: number
  totalTokensUsed: number = 0

  constructor(config: UnevenConfig, projectRoot: string = process.cwd()) {
    super()
    this.config = config
    this.projectRoot = projectRoot
    if (!this.config.projectRoot) {
      this.config.projectRoot = projectRoot
    }
    if (!this.config.projectRoot) {
      this.config.projectRoot = projectRoot
    }
    
    let logPath = config.log?.path || '.uneven/logs/main.md'
    if (!path.isAbsolute(logPath)) {
      logPath = path.resolve(projectRoot, logPath)
    }
    
    this.logger = new Logger(logPath)
    this.session = new SessionManager(projectRoot)
    this.incrementalIndex = new IncrementalIndex(projectRoot)
    this.safetyGuard = new SafetyGuard(this.logger)
    this.dataSecurity = new DataSecurityContext(config.security || {})
    this.hardwareDetector = new HardwareDetector(this.logger)
  }

  async init(): Promise<void>                                                                { return doInit(this) }
  async planIndex(maxFileBytes?: number)                                                     { return doPlanIndex(this, maxFileBytes) }
  async index(skipPaths?: Set<string>): Promise<void>                                        { return doIndex(this, skipPaths) }
  async ask(q: string, onToken?: (t: string) => void, history?: Array<{role:'user'|'assistant';content:string}>, sysInstructionsOverride?: string): Promise<string> { return doAsk(this, q, onToken, history, undefined, sysInstructionsOverride) }
  async explain(filePath: string, focus?: string, onToken?: (t: string) => void, options?: import('./explain.js').ExplainOptions): Promise<string> { return doExplain(this, filePath, focus, onToken, options) }
  async watch(options?: import('./watcher.js').WatchOptions): Promise<void>                  { return doWatch(this, options) }
  async stop(): Promise<void>                                                                { return doStop(this) }
  async pentest(): Promise<void>                                                             { return doPentest(this) }

  emitEvent(type: EventType, data: unknown): void {
    const event: UnevenEvent = { type, timestamp: new Date(), data }
    this.emit(type, event)
  }

  on(event: EventType | string, handler: UnevenEventHandler | ((...args: any[]) => void)): this {
    return super.on(event, handler)
  }

  getConfig(): UnevenConfig  { return this.config }
  getLogger(): Logger        { return this.logger }
  isInitialized(): boolean   { return this.initialized }
  isRunning(): boolean       { return this.running }
}

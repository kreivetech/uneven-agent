/**
 * Uneven public API
 *
 * Main entry point for using Uneven programmatically
 */

import { Uneven } from './application/index.js'
import { Logger } from './infrastructure/index.js'
import { getNativeVersion, isNativeAvailable } from './infrastructure/index.js'
import { FileWatcher } from './infrastructure/index.js'

export { Uneven, Logger, getNativeVersion, isNativeAvailable, FileWatcher }

export type {
  BrainConfig,
  KnowledgeConfig,
  WatchConfig,
  PentesterConfig,
  LogConfig,
  UnevenConfig,
  ErrorEvent,
  FixSuggestion,
  SecurityFinding,
  IndexStats,
  RetrievalResult,
  EventType,
  UnevenEvent,
  UnevenEventHandler,
} from '../types/index.js'

export type { FileEvent, FileWatcherOptions } from './infrastructure/index.js'

/**
 * Timoro public API
 *
 * Main entry point for using Timoro programmatically
 */

export { Timoro } from './core/engine.js'
export { Logger } from './core/logger/index.js'
export type {
  BrainConfig,
  KnowledgeConfig,
  WatchConfig,
  PentesterConfig,
  LogConfig,
  TimoroConfig,
  ErrorEvent,
  FixSuggestion,
  SecurityFinding,
  IndexStats,
  RetrievalResult,
  EventType,
  TimoroEvent,
  TimoroEventHandler,
} from '../types/index.js'

// Re-export commonly used classes and types
export { getNativeVersion, isNativeAvailable } from './core/bridge.js'
export { FileWatcher } from './core/file-watcher.js'
export type { FileEvent, FileWatcherOptions } from './core/file-watcher.js'

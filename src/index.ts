/**
 * Timoro public API
 *
 * Main entry point for using Timoro programmatically
 */

export { Timoro } from './core/engine'
export { Logger } from './core/logger'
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
} from '../types'

// Re-export commonly used classes and types
export { getNativeVersion, isNativeAvailable } from './core/bridge'

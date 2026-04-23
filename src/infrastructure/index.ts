export { 
  interruptLocalInference, 
  resetLocalInterrupt, 
  getNativeVersion, 
  isNativeAvailable,
  initNativeEngine,
  initLlmEngine,
  unloadLocalModel,
  llmEmbed,
  llmBatchEmbed,
  llmInfer,
  llmInferStream,
  externalInfer,
  getDeviceInfo,
  retrievalSearch,
  storeDocument,
  storeDocumentsBatch,
  flushVectorStore
} from './adapters/bridge.js'
export * from './adapters/providers/index.js'
export * from './io/file-watcher.js'
export * from './io/process-watcher.js'
export * from './io/db-loader.js'
export * from './io/git-manager.js'
export * from './io/web-scraper.js'
export * from './io/logger/index.js'
export * from './utils/config-loader.js'
export * from './utils/migration.js'
export * from './utils/timeout.js'
export * from './utils/error-parser/index.js'
export * from './utils/process-lock.js'

// Sub-modules
export * as license from './license/index.js'

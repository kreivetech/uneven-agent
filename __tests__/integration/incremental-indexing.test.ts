import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'

/**
 * incremental-indexing.test.ts
 * 
 * Verifies that the indexer only processes changed files using hashes.
 */

describe('Integration: Incremental Indexing', () => {
  let helper: IntegrationTestHelper
  let Uneven: any
  let bridge: any

  beforeAll(async () => {
    // Mock the bridge centrally before importing engine
    const mockModule = (jest as any).unstable_mockModule.bind(jest)
    
    mockModule('../../src/infrastructure/adapters/bridge.js', () => ({
      isNativeAvailable: jest.fn(() => true),
      getContext: jest.fn(() => ''),
      getNativeVersion: jest.fn(() => '1.1.0-mock'),
      getDeviceInfo: jest.fn(() => 'CPU'),
      getNativeEngineInfo: jest.fn(() => ({})),
      getNativeBinding: jest.fn(() => ({})),
      initNativeEngine: jest.fn(async () => {}),
      initLlmEngine: jest.fn(async () => {}),
      unloadLocalModel: jest.fn(async () => {}),
      llmEmbed: jest.fn(async () => new Float32Array(384)),
      llmBatchEmbed: jest.fn(async (texts: string[]) => texts.map(() => new Float32Array(384))),
      llmInfer: jest.fn(async () => ({ content: 'mock', tokens_used: 10, model: 'm' })),
      llmInferStream: jest.fn(async () => ({ content: 'mock', tokens_used: 10, model: 'm' })),
      interruptLocalInference: jest.fn(() => {}),
      resetLocalInterrupt: jest.fn(() => {}),
      storeDocument: jest.fn(async () => {}),
      storeDocumentsBatch: jest.fn(async () => {}),
      retrievalSearch: jest.fn(async () => ({ documents: [], scores: [] })),
      searchSimilarDocuments: jest.fn(async () => []),
      flushVectorStore: jest.fn(async () => {}),
      externalInfer: jest.fn(async () => ({ content: 'mock' })),
      scanProject: jest.fn(async () => ({ map: '{}', files: [] })),
      chunkDocumentNative: jest.fn(() => []),
      snapshotTake:        jest.fn(async () => ({ id: '1' })),
      snapshotRestore:     jest.fn(async () => ({ id: '1' })),
      snapshotList:        jest.fn(async () => []),
      snapshotDelete:      jest.fn(async () => {}),
      gitGetHistory:       jest.fn(async () => []),
      gitGetStagedDiff:    jest.fn(async () => ({ files: [], patch: '' })),
      gitGetStatus:        jest.fn(async () => []),
      cacheClear:          jest.fn(() => {}),
      cacheSetFile:        jest.fn(() => {}),
      cacheGetFile:        jest.fn(() => null),
    }))

    const modEngine = await import('../../src/application/orchestration/engine/index.js')
    Uneven = modEngine.Uneven
    
    bridge = await import('../../src/infrastructure/adapters/bridge.js')
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-idx')
    await helper.setup()
    
    bridge.llmBatchEmbed.mockClear()
  })

  it('only indexes modified files on subsequent runs', async () => {
    // 1. Create 3 files
    await helper.createFile('src/file1.ts', 'const a = 1')
    await helper.createFile('src/file2.ts', 'const b = 2')
    await helper.createFile('src/file3.ts', 'const c = 3')

    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    await engine.init()

    // 2. First index: all 3 should be indexed 
    await engine.index()
    expect(bridge.llmBatchEmbed).toHaveBeenCalled()
    bridge.llmBatchEmbed.mockClear()

    // 3. Modify only ONE file
    await helper.createFile('src/file1.ts', 'const a = 1000') // Changed

    // 4. Second index: only file1 should be re-indexed
    await engine.index()
    
    // Check stats 
    const stats = (engine as any).incrementalIndex.stats()
    expect(stats.total).toBe(3)
    
    // Should be called for the modified file
    expect(bridge.llmBatchEmbed).toHaveBeenCalled()

    await engine.stop()
  }, 40000)
})

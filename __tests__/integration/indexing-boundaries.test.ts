import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

/**
 * indexing-boundaries.test.ts
 * 
 * Objectives:
 * 1. Verify engine handles high file counts (1000+).
 * 2. Verify engine enforces file size limits (50MB).
 */

describe('Integration: Indexing Boundaries', () => {
  let helper: IntegrationTestHelper
  let Uneven: any

  beforeAll(async () => {
    // Redireciona console para stderr
    jest.spyOn(console, 'log').mockImplementation((...args) => {
        process.stderr.write(`[TEST-LOG] ${args.join(' ')}\n`)
    })
    jest.spyOn(console, 'error').mockImplementation((...args) => {
        process.stderr.write(`[TEST-ERROR] ${args.join(' ')}\n`)
    })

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
      llmBatchEmbed: jest.fn(async () => [new Float32Array(384)]),
      llmInfer: jest.fn(async () => ({ content: '{}', tokens_used: 1, model: 'm' })),
      llmInferStream: jest.fn(async () => ({ content: '{}', tokens_used: 1, model: 'm' })),
      interruptLocalInference: jest.fn(() => {}),
      resetLocalInterrupt: jest.fn(() => {}),
      storeDocument: jest.fn(async () => {}),
      storeDocumentsBatch: jest.fn(async () => {}),
      retrievalSearch: jest.fn(async () => ({ documents: [], scores: [] })),
      searchSimilarDocuments: jest.fn(async () => []),
      flushVectorStore: jest.fn(async () => {}),
      externalInfer: jest.fn(async () => ({ content: '{}' })),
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
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-bound')
    await helper.setup()
  })

  it('handles 1000+ small files without crashing', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()

    // Create 1000 files
    const srcDir = path.join(helper.workspace, 'src')
    if (!fs.existsSync(srcDir)) fs.mkdirSync(srcDir, { recursive: true })
    
    for (let i = 0; i < 1000; i++) {
        fs.writeFileSync(path.join(srcDir, `file_${i}.ts`), `export const v_${i} = ${i};`)
    }

    // Measure time/success
    const start = Date.now()
    await engine.index()
    const duration = Date.now() - start

    process.stderr.write(`[TEST-LOG] Indexed 1000 files in ${duration}ms\n`)

    const indexPath = path.join(helper.workspace, '.uneven/index-state.json')
    const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf-8'))
    
    // Check that at least many are indexed
    expect(Object.keys(indexData.files).length).toBeGreaterThanOrEqual(1000)

    await engine.stop()
  }, 120000)

  it('skips files over 49.9MB', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()

    // 48MB file (should be indexed)
    const bigFile = path.resolve(helper.workspace, 'big.txt')
    const bigBuf = Buffer.alloc(48 * 1024 * 1024, 'a')
    fs.writeFileSync(bigFile, bigBuf)

    // 51MB file (should be skipped) - Use 51 instead of 50.1 to be safe
    const hugeFile = path.resolve(helper.workspace, 'huge.txt')
    const hugeBuf = Buffer.alloc(51 * 1024 * 1024, 'b')
    fs.writeFileSync(hugeFile, hugeBuf)

    await engine.index()

    const indexPath = path.join(helper.workspace, '.uneven/index-state.json')
    const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf-8'))
    
    expect(indexData.files[bigFile]).toBeDefined()
    expect(indexData.files[hugeFile]).toBeUndefined()

    await engine.stop()
  }, 60000)
})

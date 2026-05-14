import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

/**
 * lifecycle-resilience.test.ts
 * 
 * Objectives:
 * 1. Verify engine.stop() interrupts active tasks gracefully.
 * 2. Verify state persistence during sudden stops.
 */

describe('Integration: Lifecycle Resilience', () => {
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
      llmInfer: jest.fn(async () => {
          // Simulate a long-running inference that should be interrupted
          await new Promise(r => setTimeout(r, 5000))
          return { content: '{"explanation": "fix", "suggestedFix": "fix"}', tokens_used: 10, model: 'm' }
      }),
      llmInferStream: jest.fn(async () => ({ content: '{}', tokens_used: 10, model: 'm' })),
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
    helper = new IntegrationTestHelper('un-life')
    await helper.setup()
  })

  it('stops gracefully during inference', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()

    const { handleErrorFix } = await import('../../src/application/orchestration/engine/error-handler.js')
    const { FixEngine } = await import('../../src/application/development/fix/index.js')
    const fixEngine = new FixEngine(engine.logger, engine.config, helper.workspace)

    const mathPath = path.resolve(helper.workspace, 'res.ts')
    await helper.createFile('res.ts', 'export const x = 1;')
    
    const err = { 
        file: mathPath, 
        line: 1, 
        message: 'foo', 
        type: 'compiler' as const, 
        column: 0,
        code: 'RES-001',
        context: [], 
        severity: 'error' as const,
        fullOutput: 'foo'
    }

    // Start fix
    handleErrorFix(engine, err, fixEngine, false)
    
    // Give a bit more time for the async handleErrorFix to start the task
    await new Promise(r => setTimeout(r, 500))
    
    console.log(`[DIAG] Active fixes: ${engine.activeFixes.size}`)

    // Stop the engine
    const stopPromise = engine.stop()
    
    const start = Date.now()
    await stopPromise
    const duration = Date.now() - start
    
    expect(duration).toBeLessThan(4500) // Less than the 5s mock
    expect(engine.running).toBe(false)
    expect(engine.initialized).toBe(false)
  }, 10000)

  it('persists indexing state before stopping', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()

    await helper.createFile('src/data.txt', 'some content')
    
    await engine.index()

    await engine.stop()

    // Corrected filename: index-state.json
    const indexPath = path.join(helper.workspace, '.uneven/index-state.json')
    expect(fs.existsSync(indexPath)).toBe(true)
    
    const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf-8'))
    expect(indexData.files).toBeDefined()
  })
})

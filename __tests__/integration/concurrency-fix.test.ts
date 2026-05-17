import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

/**
 * concurrency-fix.test.ts
 * 
 * Objectives:
 * 1. Verify fileFixQueue serializes concurrent fix requests.
 * 2. Verify FixEngine preserves logical integrity of the code.
 */

describe('Integration: Concurrency & Logic Preservation', () => {
  let helper: IntegrationTestHelper
  let Uneven: any
  let FixEngine: any
  let handleErrorFix: any
  let bridge: any

  beforeAll(async () => {
    // Redireciona console para stderr para visibilidade total no Jest
    jest.spyOn(console, 'log').mockImplementation((...args) => {
        process.stderr.write(`[TEST-LOG] ${args.join(' ')}\n`)
    })
    jest.spyOn(console, 'error').mockImplementation((...args) => {
        process.stderr.write(`[TEST-ERROR] ${args.join(' ')}\n`)
    })

    const mockModule = (jest as any).unstable_mockModule.bind(jest)
    
    mockModule('../../src/infrastructure/adapters/bridge.js', () => ({
      isNativeAvailable: jest.fn(() => true),
      nativeApplyFix: jest.fn(async (filePath: string, original: string, fixed: string) => {
          const fs = await import('fs')
          fs.writeFileSync(filePath, fixed, 'utf-8')
      }),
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
      llmInfer: jest.fn(async (prompt: string) => {
          // Robust mock for any "add" or "sub" code fix
          if (prompt.includes('add(a, b)')) {
              return {
                  content: JSON.stringify({
                      explanation: 'Removed markers.',
                      suggestedFix: 'Clean',
                      afterCode: 'export function add(a, b) { return a + b; }',
                      confidence: 0.95
                  }), 
                  tokens_used: 100,
                  model: 'mock-logic-preserver'
              }
          }
          if (prompt.includes('sub(a, b)')) {
              return {
                  content: JSON.stringify({
                      explanation: 'Removed markers.',
                      suggestedFix: 'Clean',
                      afterCode: 'export function sub(a, b) { return a - b; }',
                      confidence: 0.95
                  }), 
                  tokens_used: 100,
                  model: 'mock-logic-preserver'
              }
          }
          return {
              content: JSON.stringify({
                  explanation: 'none',
                  suggestedFix: 'none',
                  afterCode: '',
                  confidence: 0.5
              }),
              tokens_used: 10,
              model: 'm'
          }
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
    
    const modFix = await import('../../src/application/development/fix/index.js')
    FixEngine = modFix.FixEngine

    const modHandler = await import('../../src/application/orchestration/engine/error-handler.js')
    handleErrorFix = modHandler.handleErrorFix

    bridge = await import('../../src/infrastructure/adapters/bridge.js')
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-conc')
    await helper.setup()
  })

  it('serializes fixes on multiple files and preserves logic', async () => {
    // 1. Create 2 different files with logic
    const code1 = `export function add(a, b) { return a + b; }`
    const code2 = `export function sub(a, b) { return a - b; }`
    
    await helper.createFile('src/add.ts', code1)
    await helper.createFile('src/sub.ts', code2)

    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()
    ;(engine as any).running = true
    const fixEngine = new FixEngine(engine.logger, engine.config, helper.workspace, { retrieveForError: jest.fn(async () => ({ hasRelevantDocs: true, avgScore: 0.9, chunks: [{content: 'fix', source: 'kb', score: 0.9}], sources: ['kb'] })) } as any)

    // 2. Simulate 2 concurrent errors on DIFFERENT files
    const err1 = { file: path.join(helper.workspace, 'src/add.ts'), line: 1, column: 0, code: 'X01', message: 'err', type: 'compiler' as const, context: [], severity: 'error' as const, fullOutput: 'err' }
    const err2 = { file: path.join(helper.workspace, 'src/sub.ts'), line: 1, column: 0, code: 'X02', message: 'err', type: 'compiler' as const, context: [], severity: 'error' as const, fullOutput: 'err' }

    fs.writeFileSync(err1.file, code1 + ' @@@')
    fs.writeFileSync(err2.file, code2 + ' @@@')

    // Start concurrent fixes
    handleErrorFix(engine, err1, fixEngine, false)
    handleErrorFix(engine, err2, fixEngine, false)

    // Wait loop
    let waited = 0
    while (engine.activeFixes.size > 0 && waited < 40) {
        await new Promise(r => setTimeout(r, 500))
        waited++
    }

    // 3. Verify both files are fixed and logic is preserved
    const final1 = fs.readFileSync(err1.file, 'utf-8')
    const final2 = fs.readFileSync(err2.file, 'utf-8')
    
    expect(final1.trim()).toBe(code1.trim())
    expect(final2.trim()).toBe(code2.trim())
    
    expect(final1).toContain('return a + b')
    expect(final2).toContain('return a - b')

    await engine.stop()
  }, 40000)
})

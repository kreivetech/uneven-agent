import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

// Mock top-level before anything else
jest.unstable_mockModule('../../src/infrastructure/adapters/bridge.js', () => ({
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
  llmInfer: jest.fn<any>().mockImplementation(async (prompt: string) => {
    if (prompt.includes('PROJECT FILES')) {
      return { content: '["src/controllers/user.ts"]', tokens_used: 10, model: 'm' }
    }
    return { content: 'Final answer.', tokens_used: 100, model: 'm' }
  }),
  llmInferStream: jest.fn(),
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
  snapshotTake: jest.fn(async () => ({ id: '1' })),
  snapshotRestore: jest.fn(async () => ({ id: '1' })),
  snapshotList: jest.fn(async () => []),
  snapshotDelete: jest.fn(async () => {}),
}))

describe('Integration: Knowledge Map Routing (Simple)', () => {
  let helper: IntegrationTestHelper
  let Uneven: any

  beforeAll(async () => {
    const modEngine = await import('../../src/application/orchestration/engine/index.js')
    Uneven = modEngine.Uneven
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-km-simple')
    await helper.setup()
  })

  it('runs ask with knowledge map', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    // Minimal init
    await engine.init()

    const ctrlDir = path.join(helper.workspace, 'src/controllers')
    if (!fs.existsSync(ctrlDir)) fs.mkdirSync(ctrlDir, { recursive: true })
    fs.writeFileSync(path.join(ctrlDir, 'user.ts'), 'content')

    await engine.index()

    const answer = await engine.ask('hello')
    expect(answer).toBe('Final answer.')

    await engine.stop()
  }, 30000)
})

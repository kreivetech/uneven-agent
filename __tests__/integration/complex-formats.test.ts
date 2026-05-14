import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

/**
 * complex-formats.test.ts
 * 
 * Objectives:
 * 1. Verify DataSecurityContext identifies sensitive CSV/Excel headers.
 * 2. Verify malformed binary formats don't crash the engine.
 */

describe('Integration: Complex Formats & Data Security', () => {
  let helper: IntegrationTestHelper
  let Uneven: any
  let DataSecurityContext: any

  beforeAll(async () => {
    // Redireciona console para stderr
    jest.spyOn(console, 'log').mockImplementation((...args) => {
        process.stderr.write(`[TEST-LOG] ${args.join(' ')}\n`)
    })
    jest.spyOn(console, 'error').mockImplementation((...args) => {
        process.stderr.write(`[TEST-ERROR] ${args.join(' ')}\n`)
    })

    const mockModule = (jest as any).unstable_mockModule.bind(jest)
    
    // Mock general bridge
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

    const modSec = await import('../../src/application/analysis/data-security/context.js')
    DataSecurityContext = modSec.DataSecurityContext
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-fmt')
    await helper.setup()
  })

  it('identifies sensitive headers in CSV schemas', async () => {
    const ds = new DataSecurityContext()
    
    // Mock Table Schema (representing a CSV structure detected by engine)
    const schema = [
      {
        name: 'users.csv',
        columns: [
          { name: 'id', type: 'integer' },
          { name: 'full_name', type: 'string' },
          { name: 'password', type: 'string' }, // SENSITIVE
          { name: 'cpf', type: 'string' },      // SENSITIVE
          { name: 'user_token', type: 'string' } // SENSITIVE (wildcard *_token)
        ]
      }
    ]

    const { filtered, audit } = ds.filterSchema(schema as any)

    expect(audit.wasBlocked).toBe(true)
    expect(audit.reasons.length).toBe(3)
    
    const usersTable = filtered.find((t: any) => t.name === 'users.csv')
    expect(usersTable).toBeDefined()
    expect(usersTable?.columns.find((c: any) => c.name === 'password')).toBeUndefined()
    expect(usersTable?.columns.find((c: any) => c.name === 'user_token')).toBeUndefined()
    expect(usersTable?.columns.find((c: any) => c.name === 'full_name')).toBeDefined()
  })

  it('masks sensitive values in query results using default policies', async () => {
    const ds = new DataSecurityContext()
    
    const result = {
      columns: ['id', 'email', 'secret_key'],
      rows: [
        { id: 1, email: 'user@example.com', secret_key: 'sk_live_123' },
        { id: 2, email: 'admin@uneven.ai', secret_key: 'supersecret_password' }
      ]
    }

    const { masked, audit } = ds.maskResult(result as any)

    expect(audit.wasBlocked).toBe(true)
    // Matches '*_password' and '*_key' suffixes in defaults.ts
    expect(masked.rows[0].secret_key).toBe('***REDACTED***')
    expect(masked.rows[1].secret_key).toBe('***REDACTED***')
  })

  it('handles malformed excel extension safely', async () => {
    const config = helper.makeConfig()
    const engine = new Uneven(config, helper.workspace)
    
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    engine.logger = new Logger(path.join(helper.workspace, '.uneven/logs/main.md'))
    
    await engine.init()

    // Create a dummy binary file with .xlsx extension
    const xlsxPath = path.join(helper.workspace, 'corrupt.xlsx')
    fs.writeFileSync(xlsxPath, Buffer.from([0x00, 0xFF, 0xDE, 0xAD, 0xBE, 0xEF]))

    // Measure success - should skip or handle as binary safely
    await expect(engine.index()).resolves.not.toThrow()

    await engine.stop()
  }, 30000)
})

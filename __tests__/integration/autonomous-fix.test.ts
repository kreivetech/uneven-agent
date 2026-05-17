import { jest, describe, it, expect, beforeAll, beforeEach } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'

/**
 * autonomous-fix.test.ts
 * 
 * Verifies the full autonomous cycle: 
 * Real File Change -> Error Detection -> LLM Suggestion -> File Application
 */

describe('Integration: Autonomous Fix Cycle', () => {
  let helper: IntegrationTestHelper
  let Uneven: any
  let handleErrorFix: any
  let FixEngine: any
  let bridge: any

  beforeAll(async () => {
    // Mock chokidar 
    const mockModule = (jest as any).unstable_mockModule.bind(jest)
    mockModule('chokidar', () => ({
      watch: jest.fn(() => ({
        on: jest.fn().mockReturnThis(),
        close: jest.fn(() => Promise.resolve()),
      }))
    }))

    const modEngine = await import('../../src/application/orchestration/engine/index.js')
    Uneven = modEngine.Uneven

    const modHandler = await import('../../src/application/orchestration/engine/error-handler.js')
    handleErrorFix = modHandler.handleErrorFix

    const modFix = await import('../../src/application/development/fix/index.js')
    FixEngine = modFix.FixEngine

    bridge = await import('../../src/infrastructure/adapters/bridge.js')
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-fix')
    await helper.setup()
    
    ;(bridge.isNativeAvailable as any).mockReturnValue(true)
    ;(bridge.storeDocumentsBatch as any).mockClear()
    if ((bridge.llmInfer as any).mockClear) (bridge.llmInfer as any).mockClear()
  })

  it('detects an error and applies a fix to a real file', async () => {
    // Persistent console spy for the duration of the test
    const logs: string[] = []
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation((...args) => {
        const msg = args.join(' ')
        logs.push(msg)
        process.stderr.write(`[TEST-LOG] ${msg}\n`)
    })

    // 1. Create a "broken" file
    const filePath = await helper.createFile('src/index.ts', 'const x: number = "not a number"')

    // 2. Setup Uneven
    const engine = new Uneven(helper.makeConfig(), helper.workspace)
    await engine.init()
    ;(engine as any).running = true

    // 3. Mock Error
    const mockError = {
      type: 'compiler',
      severity: 'error',
      file: filePath,
      line: 1,
      column: 7,
      message: "Type 'string' is not assignable to type 'number'",
      code: 'TS2322',
      context: ['const x: number = "not a number"']
    }

    // Capture events
    let fixApplied = false
    let fixFailed = false
    let failureMsg = ''
    
    engine.on('fix-applied', () => { fixApplied = true })
    engine.on('fix-reverted', (ev: any) => { fixFailed = true; failureMsg = 'reverted' })
    engine.on('warning', (ev: any) => { if (ev.message.includes('suspended')) { fixFailed = true; failureMsg = ev.message } })

    // 4. Setup FixEngine with Mocked Retriever
    const mockFixEngine = new FixEngine(engine.logger, engine.config, helper.workspace)
    
    mockFixEngine.retriever = {
        retrieveForError: jest.fn(() => Promise.resolve({
            hasRelevantDocs: true,
            chunks: [{ content: 'Typescript type mismatch guide...', source: 'docs.md', score: 0.9 }],
            sources: ['docs.md'],
            avgScore: 0.9
        }))
    } as any

    // Mock LLM Inference
    ;(bridge.llmInfer as any).mockResolvedValue({
      content: JSON.stringify({
        explanation: 'Fixing type mismatch',
        suggestedFix: 'Use correct type',
        afterCode: 'const x: string = "not a number"',
        confidence: 0.95
      }),
      tokens_used: 50,
      model: 'mock'
    })

    // Mock Test Runner validation
    jest.spyOn(mockFixEngine.testRunner, 'validateFix').mockResolvedValue({
        validated: true,
        result: { passed: true, total: 1, passing: 1, failedTests: [], duration: 10, framework: 'jest', output: 'OK' }
    } as any)

    // 5. Run the fix logic
    handleErrorFix(engine, mockError as any, mockFixEngine, false)
    
    // Poll for the result (max 12 seconds)
    for (let i = 0; i < 60; i++) {
        if (fixApplied || fixFailed) break
        await new Promise(resolve => setTimeout(resolve, 200))
    }

    // Give it a tiny bit more time for file writes to flush
    await new Promise(resolve => setTimeout(resolve, 500))

    if (fixFailed) {
        consoleSpy.mockRestore()
        throw new Error(`Auto-fix failed asynchronously: ${failureMsg}. Logs: ${logs.join('\n')}`)
    }

    if (!fixApplied) {
        consoleSpy.mockRestore()
        throw new Error(`Auto-fix timed out. Logs:\n${logs.join('\n')}`)
    }

    // 6. Verify result
    const updatedContent = await helper.readFile('src/index.ts')
    
    try {
        expect(updatedContent).toBe('const x: string = "not a number"')
        expect(fixApplied).toBe(true)
    } catch (err) {
        process.stderr.write(`FAIL. Logs:\n${logs.join('\n')}\n`)
        throw err
    } finally {
        await engine.stop()
        consoleSpy.mockRestore()
    }
  }, 50000)
})

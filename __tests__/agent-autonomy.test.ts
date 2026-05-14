import { jest } from '@jest/globals'

// 1. Define mocks using unstable_mockModule for absolute ESM isolation
jest.unstable_mockModule('fs/promises', () => ({
  readFile: jest.fn<any>().mockResolvedValue('const x = 1;'),
  mkdtemp: jest.fn<any>().mockImplementation(async (p: string) => p + 'fake-tmp'),
  mkdir: jest.fn<any>().mockResolvedValue(undefined),
  writeFile: jest.fn<any>().mockResolvedValue(undefined),
  rm: jest.fn<any>().mockResolvedValue(undefined),
}))

jest.unstable_mockModule('fs', () => ({
  existsSync: jest.fn<any>().mockReturnValue(true),
  mkdirSync: jest.fn<any>(),
  writeFileSync: jest.fn<any>(),
}))

jest.unstable_mockModule('../src/infrastructure/adapters/bridge.js', () => ({
  isNativeAvailable: () => true,
  getContext: () => '',
  llmEmbed: jest.fn<any>().mockResolvedValue([0.1, 0.2]),
  llmInfer: jest.fn<any>().mockResolvedValue({ content: 'I found bugs!' }),
  llmInferStream: jest.fn<any>(),
  retrievalSearch: jest.fn<any>().mockResolvedValue({ documents: [], scores: [] }),
  getNativeVersion: () => '1.1.3',
  getNativeEngineInfo: () => ({}),
  getDeviceInfo: () => 'CPU',
  externalInfer: jest.fn<any>().mockResolvedValue({ content: 'External response' }),
  initNativeEngine: jest.fn<any>().mockResolvedValue(undefined),
  initLlmEngine: jest.fn<any>().mockResolvedValue('ok'),
  unloadLocalModel: jest.fn<any>().mockResolvedValue(undefined),
  llmBatchEmbed: jest.fn<any>().mockResolvedValue([[0.1]]),
  storeDocumentsBatch: jest.fn<any>().mockResolvedValue(undefined),
  flushVectorStore: jest.fn<any>().mockResolvedValue(undefined),
  storeDocument: jest.fn<any>().mockResolvedValue(undefined),
  interruptLocalInference: jest.fn<any>(),
  resetLocalInterrupt: jest.fn<any>(),
  scanProject: jest.fn<any>().mockResolvedValue({ 
    map: 'src/index.ts', 
    files: ['src/index.ts'] 
  }),
  chunkDocumentNative: jest.fn<any>().mockReturnValue([]),
}))

jest.unstable_mockModule('../src/application/development/fix/index.js', () => ({
  FixEngine: jest.fn<any>().mockImplementation(() => ({
    suggestFix: jest.fn<any>(),
    applyFix: jest.fn<any>(),
  }))
}))

jest.unstable_mockModule('../src/application/orchestration/knowledge-retriever.js', () => ({
  KnowledgeRetriever: jest.fn<any>(),
}))

// 2. Dynamically import modules after mocks are set
const { describe, it, expect, beforeEach } = await import('@jest/globals')
const { doAsk } = await import('../src/application/orchestration/engine/ask.js')
const bridge = await import('../src/infrastructure/adapters/bridge.js')

describe('Maria Agent Autonomy (Audit Loop)', () => {
  let ctx: any

  beforeEach(async () => {
    ctx = {
      initialized: true,
      projectRoot: '/test/project',
      logger: {
        info: jest.fn(),
        debug: jest.fn(),
        warning: jest.fn(),
        error: jest.fn(),
      },
      incrementalIndex: {
        getFilesMap: jest.fn().mockReturnValue('src/index.ts'),
      },
      safetyGuard: {
        validateIntent: jest.fn().mockReturnValue({ safe: true }),
        sanitizeResponse: (t: string) => t,
        constructor: { SYSTEM_INSTRUCTIONS: 'Be a good agent' }
      },
      config: {
        brain: { provider: 'local', model: 'llama3.2' },
        knowledge: { dirs: ['/test/project'] }
      },
      emitEvent: jest.fn(),
    }
  })

  it('should trigger proactive scan when the question implies an audit', async () => {
    const suggestFixMock = jest.fn<any>().mockResolvedValue({
      explanation: 'Found a potential bug',
      suggestedFix: 'Use const instead of let',
      afterCode: 'const x = 1;',
      confidence: 0.9,
    })
    
    const fixEngineMock = {
      suggestFix: suggestFixMock,
      applyFix: jest.fn<any>(),
    }

    const { llmInfer } = bridge as any
    ;(llmInfer as any)
      .mockResolvedValueOnce({ content: '["src/index.ts"]' }) // Phase 1: Router
      .mockResolvedValueOnce({ content: 'Audit report...' })   // Phase 2: Final Answer

    await doAsk(ctx, 'Maria, scan src/index.ts for bugs', undefined, [], fixEngineMock as any)

    expect(suggestFixMock).toHaveBeenCalled()
    const secondCallPrompt = (llmInfer as any).mock.calls[1][0] as string
    expect(secondCallPrompt).toContain('SNATCHY AUDIT FINDING')
  })

  it('should NOT trigger proactive scan for regular questions', async () => {
    const suggestFixMock = jest.fn<any>()
    const fixEngineMock = {
      suggestFix: suggestFixMock,
      applyFix: jest.fn<any>(),
    }

    const { llmInfer } = bridge as any
    ;(llmInfer as any)
      .mockResolvedValueOnce({ content: '[]' }) // No relevant paths
      .mockResolvedValueOnce({ content: 'Hello there!' })

    await doAsk(ctx, 'How are you today, Maria?', undefined, [], fixEngineMock as any)

    expect(suggestFixMock).not.toHaveBeenCalled()
  })
})

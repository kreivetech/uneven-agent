/**
 * engine.test.ts
 *
 * Unit tests for the Uneven orchestration engine.
 *
 * Covered behaviours:
 *   init()            — initialization lifecycle, event emission, double-init guard
 *   stop()            — clean shutdown, debounce timer cancellation, event emission
 *   handleErrorFix()  — anti-loop (max 5 attempts), in-progress deduplication
 *   _runFixForError() — running guard, confidence gate, autoFix paths, events
 *
 * All filesystem and native-binding I/O is mocked so the suite runs
 * without disk access or native binaries.
 *
 * Uses jest.unstable_mockModule() + dynamic import inside beforeAll — required
 * for ESM (--experimental-vm-modules). In ESM mode jest must be imported
 * explicitly from '@jest/globals'; it is not injected as a bare global.
 */

import { jest, describe, it, expect, beforeAll, beforeEach, afterEach } from '@jest/globals'

// ── Helpers (no jest deps, safe at module top level) ─────────────────────────

const makeConfig = (overrides: Record<string, any> = {}): any => ({
  brain: {
    provider: 'local',
    model:    'test-model',
    local:    { threads: 2 },
  },
  watch: { terminal: 'echo ok', autoFix: true },
  log:   { path: '/dev/null' },
  ...overrides,
})

const makeError = (overrides: Record<string, any> = {}) => ({
  type:       'compiler',
  severity:   'error',
  code:       'TS2339',
  message:    "Property 'foo' does not exist on type 'Bar'",
  file:       '/tmp/uneven-test.ts',
  line:       42,
  column:     5,
  context:    [],
  fullOutput: '',
  ...overrides,
})

const makeSuggestion = (confidence = 0.9) => ({
  error:        makeError(),
  explanation:  'The property does not exist on the type',
  suggestedFix: "Add 'foo' to the Bar interface",
  beforeCode:   'const x = bar.foo',
  afterCode:    'const x = (bar as any).foo',
  confidence,
})

// ── Module under test (assigned in beforeAll after mocks are registered) ──────

let Uneven: any
let handleErrorFix: any
let runFixForError: any

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('Uneven Engine', () => {
  let engine: any

  // jest.unstable_mockModule() must be called before the dynamic import of the
  // module under test. jest is only available inside lifecycle callbacks in ESM
  // mode, so both the mock registration and the dynamic import live here.
  beforeAll(async () => {
    // jest.unstable_mockModule exists at runtime but is absent from @types/jest
    const mockModule: (path: string, factory: () => Record<string, unknown>) => void =
      (jest as any).unstable_mockModule.bind(jest)

    mockModule('../src/infrastructure/adapters/bridge.js', () => ({
      isNativeAvailable:   jest.fn(() => false),
      getContext:          jest.fn(() => ''),
      getNativeVersion:    jest.fn(() => '0.1.0-test'),
      getNativeBinding:    jest.fn(() => null),
      initNativeEngine:    jest.fn(async () => {}),
      initLlmEngine:       jest.fn(async () => {}),
      llmEmbed:            jest.fn(async () => new Array(1024).fill(0.1)),
      llmBatchEmbed:       jest.fn(async (texts: string[]) => texts.map(() => new Array(1024).fill(0.1))),
      llmInfer:            jest.fn(async () => JSON.stringify({ content: 'mock', tokens_used: 10, model: 'mock' })),
      llmInferStream:      jest.fn(async () => ({ content: 'mock', tokens_used: 10, model: 'mock' })),
      unloadLocalModel:    jest.fn(async () => {}),
      retrievalSearch:     jest.fn(async () => ({ documents: [], scores: [] })),
      storeDocument:       jest.fn(async () => {}),
      storeDocumentsBatch: jest.fn(async () => {}),
      flushVectorStore:    jest.fn(async () => {}),
      externalInfer:       jest.fn(async () => ({ content: 'mock', tokens_used: 10, model: 'mock', provider: 'mock' })),
      scanProject:         jest.fn(async () => ({ map: '{}', files: [] })),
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
      supplyChainAudit:    jest.fn(async () => []),
      generateSbom:        jest.fn(async () => ''),
      loadFileContent:     jest.fn(async () => ''),
      dbConnect:           jest.fn(async () => ''),
      dbListTables:        jest.fn(async () => []),
    }))

    mockModule('../src/infrastructure/utils/migration.js', () => ({
      migrateLegacyStructure: jest.fn(async () => {}),
    }))

    mockModule('../src/domain/entities/session/index.js', () => ({
      SessionManager: jest.fn().mockImplementation(() => ({
        create:               jest.fn(),
        read:                 jest.fn(() => ({ autoFix: true, confirmBeforeFix: false })),
        brainReady:           jest.fn(),
        watcherStarted:       jest.fn(),
        watcherStopped:       jest.fn(),
        pentesterStarted:     jest.fn(),
        addSecurityFinding:   jest.fn(),
        addPendingDiff:       jest.fn(),
        resolveDiff:          jest.fn(),
        acquireLock:          jest.fn(async () => 'mock-lock-id'),
        releaseLock:          jest.fn(async () => {}),
        getPendingDiffs:      jest.fn(() => []),
        clearResolvedDiffs:   jest.fn(),
      })),
    }))

    mockModule('../src/application/orchestration/incremental-index.js', () => ({
      IncrementalIndex: jest.fn().mockImplementation(() => ({
        has:                 jest.fn(() => false),
        markIndexed:         jest.fn(),
        markIndexedWithHash: jest.fn(),
        getHash:             jest.fn(() => undefined),
        save:                jest.fn(async () => {}),
        load:                jest.fn(async () => {}),
        stats:               jest.fn(() => ({ total: 0, stale: 0 })),
        diff:                jest.fn(async () => ({ toIndex: [], toRemove: [] })),
      })),
    }))

    mockModule('../src/infrastructure/io/file-watcher.js', () => ({
      FileWatcher: jest.fn().mockImplementation(() => ({
        start: jest.fn(async () => {}),
        stop:  jest.fn(async () => {}),
        on:    jest.fn(),
      })),
    }))

    mockModule('../src/infrastructure/io/process-watcher.js', () => ({
      ProcessWatcher: jest.fn().mockImplementation(() => ({
        start: jest.fn(async () => {}),
        stop:  jest.fn(async () => {}),
        on:    jest.fn(),
      })),
    }))

    mockModule('../src/application/development/fix/index.js', () => ({
      FixEngine: jest.fn().mockImplementation(() => ({
        suggestFix: jest.fn(async () => null),
        applyFix:   jest.fn(async () => ({ applied: false, revertedDueToFailure: false })),
      })),
    }))

    mockModule('../src/application/orchestration/knowledge-retriever.js', () => ({
      KnowledgeRetriever: jest.fn().mockImplementation(() => ({})),
    }))

    mockModule('../src/application/analysis/security/index.js',           () => ({ SecurityAnalyzer:      jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/analysis/active/index.js',             () => ({ ActiveScanner:          jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/analysis/pentest-security-context.js', () => ({ PentestSecurityContext: jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/analysis/llm-security-reviewer.js',    () => ({ LLMSecurityReviewer:    jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/analysis/supply-chain-auditor.js',     () => ({ SupplyChainAuditor:     jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/analysis/sbom-generator.js',           () => ({ SBOMGenerator:          jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/infrastructure/adapters/providers/index.js',       () => ({ ExternalProviders:      jest.fn().mockImplementation(() => ({})) }))
    mockModule('../src/application/orchestration/engine/fix/user-prompter.js', () => ({ UserPrompter: { confirmFix: jest.fn(async () => false) } }))

    const mod = await import('../src/application/orchestration/engine/index.js')
    Uneven = mod.Uneven

    const errMod = await import('../src/application/orchestration/engine/error-handler.js')
    handleErrorFix = errMod.handleErrorFix
    runFixForError = errMod.runFixForError
  })

  beforeEach(() => {
    jest.clearAllMocks()
    engine = new Uneven(makeConfig())
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  // ── init() ──────────────────────────────────────────────────────────────────

  describe('init()', () => {
    it('completes without throwing and sets initialized = true', async () => {
      await expect(engine.init()).resolves.toBeUndefined()
      expect((engine as any).initialized).toBe(true)
    })

    it('throws "Uneven already initialized" on second call', async () => {
      await engine.init()
      await expect(engine.init()).rejects.toThrow('Uneven already initialized')
    })

    it('emits brain-ready event with provider and model', async () => {
      const events: any[] = []
      engine.on('brain-ready', (e: any) => events.push(e))
      await engine.init()

      expect(events).toHaveLength(1)
      expect(events[0].data.provider).toBe('local')
      expect(events[0].data.model).toBe('test-model')
    })

    it('emits info event with native version', async () => {
      const events: any[] = []
      engine.on('info', (e: any) => events.push(e))
      await engine.init()

      const versionEvent = events.find((e: any) => e.data?.version !== undefined)
      expect(versionEvent).toBeDefined()
    })

    it('calls session.create() and session.brainReady() on successful init', async () => {
      await engine.init()
      const session = (engine as any).session
      expect(session.create).toHaveBeenCalledTimes(1)
      expect(session.brainReady).toHaveBeenCalledTimes(1)
    })
  })

  // ── stop() ──────────────────────────────────────────────────────────────────

  describe('stop()', () => {
    it('sets running = false', async () => {
      ;(engine as any).running = true
      await engine.stop()
      expect((engine as any).running).toBe(false)
    })

    it('clears all pending debounce timers', async () => {
      jest.useFakeTimers()
      const t1 = setTimeout(() => {}, 500)
      const t2 = setTimeout(() => {}, 500)
      ;(engine as any).debounceTimers.set('file1:10', t1)
      ;(engine as any).debounceTimers.set('file2:20', t2)

      await engine.stop()

      expect((engine as any).debounceTimers.size).toBe(0)
    })

    it('emits info event with "Uneven stopped" message', async () => {
      const events: any[] = []
      engine.on('info', (e: any) => events.push(e))
      await engine.stop()

      const stopped = events.find((e: any) => e.data?.message === 'Uneven stopped')
      expect(stopped).toBeDefined()
    })

    it('resolves the stopSignal if set', async () => {
      let resolved = false
      ;(engine as any).stopSignal = () => { resolved = true }
      await engine.stop()
      expect(resolved).toBe(true)
      expect((engine as any).stopSignal).toBeNull()
    })
  })

  // ── handleErrorFix() ────────────────────────────────────────────────────────

  describe('handleErrorFix()', () => {
    let mockFixEngine: any

    beforeEach(() => {
      jest.useFakeTimers()
      mockFixEngine = {
        suggestFix: jest.fn(async () => makeSuggestion()),
        applyFix:   jest.fn(async () => ({ applied: true, revertedDueToFailure: false })),
      }
      ;(engine as any).running = true
    })

    it('emits warning and returns after 5 attempts for the same error', () => {
      const error  = makeError()
      const fixKey = `${error.file}:${error.line}`
      ;(engine as any).sessionFixAttempts.set(fixKey, 5)

      const warnings: any[] = []
      engine.on('warning', (e: any) => warnings.push(e))

      handleErrorFix(engine, error, mockFixEngine, false)

      expect(warnings).toHaveLength(1)
      expect(warnings[0].data.message).toContain('Auto-fix suspended')
      expect(warnings[0].data.message).toContain(fixKey)
    })

    it('increments the attempt counter on each call', () => {
      const error  = makeError({ file: '/tmp/counter.ts', line: 1 })
      const fixKey = `${error.file}:${error.line}`

      handleErrorFix(engine, error, mockFixEngine, false)
      expect((engine as any).sessionFixAttempts.get(fixKey)).toBe(1)

      // Reset activeFixes to allow a second call to pass the dedup guard
      ;(engine as any).activeFixes.delete(fixKey)
      handleErrorFix(engine, error, mockFixEngine, false)
      expect((engine as any).sessionFixAttempts.get(fixKey)).toBe(2)
    })

    it('deduplicates: logs debug and returns if a fix for the same key is in progress', () => {
      const error  = makeError()
      const fixKey = `${error.file}:${error.line}`
      ;(engine as any).activeFixes.add(fixKey)

      const debugSpy = jest.spyOn((engine as any).logger, 'debug')
      handleErrorFix(engine, error, mockFixEngine, false)

      expect(debugSpy).toHaveBeenCalledWith(expect.stringMatching(/skipping duplicate/i))
    })

    it('marks fixKey as active immediately (before async fix resolves)', () => {
      const error  = makeError({ file: '/tmp/active.ts', line: 5 })
      const fixKey = `${error.file}:${error.line}`

      handleErrorFix(engine, error, mockFixEngine, false)

      expect((engine as any).activeFixes.has(fixKey)).toBe(true)
    })

    it('queues fix into fileFixQueue for the error file', () => {
      const error   = makeError({ file: '/tmp/queue.ts', line: 3 })
      const fileKey = error.file

      handleErrorFix(engine, error, mockFixEngine, false)

      expect((engine as any).fileFixQueue.has(fileKey)).toBe(true)
    })
  })

  // ── _runFixForError() ────────────────────────────────────────────────────────

  describe('_runFixForError()', () => {
    let mockFixEngine: any

    beforeEach(() => {
      mockFixEngine = {
        suggestFix: jest.fn(async () => makeSuggestion()),
        applyFix:   jest.fn(async () => ({ applied: true, revertedDueToFailure: false })),
      }
      ;(engine as any).running = true
      ;(engine as any).initialized = true
    })

    it('returns immediately without calling suggestFix if engine is stopped', async () => {
      ;(engine as any).running = false
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.suggestFix).not.toHaveBeenCalled()
    })

    it('returns immediately after LLM if engine stopped during inference', async () => {
      mockFixEngine.suggestFix.mockImplementation(async () => {
        ;(engine as any).running = false
        return makeSuggestion()
      })
      const debugSpy = jest.spyOn((engine as any).logger, 'debug')
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.applyFix).not.toHaveBeenCalled()
      expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('Stopped during inference'))
    })

    it('does not apply fix when suggestFix returns null', async () => {
      mockFixEngine.suggestFix.mockResolvedValue(null)
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.applyFix).not.toHaveBeenCalled()
    })

    it('does not apply fix when confidence < 0.5', async () => {
      mockFixEngine.suggestFix.mockResolvedValue(makeSuggestion(0.49))
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.applyFix).not.toHaveBeenCalled()
    })

    it('emits fix-suggested for any suggestion above confidence 0.5', async () => {
      ;(engine as any).session.read.mockReturnValue({ autoFix: false })
      mockFixEngine.suggestFix.mockResolvedValue(makeSuggestion(0.6))

      const events: any[] = []
      engine.on('fix-suggested', (e: any) => events.push(e))

      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)

      expect(events).toHaveLength(1)
    })

    // ── autoFix = false path ───────────────────────────────────────────────────

    describe('when autoFix = false', () => {
      beforeEach(() => {
        ;(engine as any).session.read.mockReturnValue({ autoFix: false })
      })

      it('posts a pendingDiff to the session', async () => {
        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
        expect((engine as any).session.addPendingDiff).toHaveBeenCalledTimes(1)
      })

      it('emits fix-pending event with the diff id and file', async () => {
        const events: any[] = []
        engine.on('fix-pending', (e: any) => events.push(e))

        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)

        expect(events).toHaveLength(1)
        expect(events[0].data.file).toBe('/tmp/uneven-test.ts')
        expect(events[0].data.id).toBeDefined()
      })

      it('does NOT call applyFix', async () => {
        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
        expect(mockFixEngine.applyFix).not.toHaveBeenCalled()
      })
    })

    // ── autoFix = true path ───────────────────────────────────────────────────

    describe('when autoFix = true', () => {
      beforeEach(() => {
        ;(engine as any).session.read.mockReturnValue({ autoFix: true })
      })

      it('calls applyFix with the fix suggestion', async () => {
        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
        expect(mockFixEngine.applyFix).toHaveBeenCalledTimes(1)
      })

      it('emits fix-applied event when the fix is successfully written', async () => {
        const events: any[] = []
        engine.on('fix-applied', (e: any) => events.push(e))

        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)

        expect(events).toHaveLength(1)
      })

      it('emits fix-reverted when apply succeeds but tests fail', async () => {
        mockFixEngine.applyFix.mockResolvedValue({
          applied: false,
          revertedDueToFailure: true,
        })
        const events: any[] = []
        engine.on('fix-reverted', (e: any) => events.push(e))

        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)

        expect(events).toHaveLength(1)
      })

      it('does NOT emit fix-pending event', async () => {
        const events: any[] = []
        engine.on('fix-pending', (e: any) => events.push(e))

        await runFixForError(engine, makeError(), 'key', mockFixEngine, false)

        expect(events).toHaveLength(0)
      })
    })

    // ── guard edge cases ──────────────────────────────────────────────────────

    it('returns immediately if initialized = false even when running = true', async () => {
      ;(engine as any).initialized = false
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.suggestFix).not.toHaveBeenCalled()
    })

    it('applies fix when confidence is exactly 0.5 (boundary — < 0.5 rejected, = 0.5 allowed)', async () => {
      ;(engine as any).session.read.mockReturnValue({ autoFix: true })
      mockFixEngine.suggestFix.mockResolvedValue(makeSuggestion(0.5))
      await runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      expect(mockFixEngine.applyFix).toHaveBeenCalledTimes(1)
    })

    it('propagates rejection when suggestFix throws', async () => {
      mockFixEngine.suggestFix.mockRejectedValue(new Error('inference crash'))
      await expect(
        runFixForError(engine, makeError(), 'key', mockFixEngine, false)
      ).rejects.toThrow('inference crash')
    })
  })
})

import { jest, describe, it, expect, beforeAll, beforeEach, afterEach } from '@jest/globals'

let FixDispatcher: any

const makeCtx = () => ({
  running: true,
  initialized: true,
  activeFixes: new Set<string>(),
  debounceTimers: new Map<string, ReturnType<typeof setTimeout>>(),
  fileFixQueue: new Map<string, Promise<void>>(),
  sessionFixAttempts: new Map<string, number>(),
  logger: { debug: jest.fn(), warn: jest.fn(), info: jest.fn() },
  config: {},
  emitEvent: jest.fn(),
})

const makeFixEngine = () => ({
  suggestFix: jest.fn(async () => null),
  applyFix:   jest.fn(async () => ({ applied: false, revertedDueToFailure: false })),
})

describe('FixDispatcher', () => {
  let runFixForErrorMock: ReturnType<typeof jest.fn>

  beforeAll(async () => {
    const mockModule = (jest as any).unstable_mockModule.bind(jest)

    runFixForErrorMock = jest.fn(async () => {})

    mockModule('../src/application/orchestration/engine/error-handler.js', () => ({
      runFixForError: runFixForErrorMock,
    }))

    const mod = await import('../src/application/orchestration/engine/fix/fix-dispatcher.js')
    FixDispatcher = mod.FixDispatcher
  })

  beforeEach(() => {
    jest.useFakeTimers()
    runFixForErrorMock.mockReset()
    runFixForErrorMock.mockResolvedValue(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  // ── dispatchErrorFix ──────────────────────────────────────────────────────

  describe('dispatchErrorFix()', () => {
    it('emits warning and stops after 5 attempts for same key', () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/f.ts', line: 1, code: 'E01', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      const key = `${error.file}:${error.line}`
      ctx.sessionFixAttempts.set(key, 5)
      d.dispatchErrorFix(error, false)
      expect(ctx.emitEvent).toHaveBeenCalledWith('warning', expect.objectContaining({ message: expect.stringContaining('suspended') }))
    })

    it('skips duplicate in-progress fix for same key', () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/dup.ts', line: 2, code: 'E02', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      ctx.activeFixes.add(`${error.file}:${error.line}`)
      const debugSpy = jest.spyOn(ctx.logger, 'debug')
      d.dispatchErrorFix(error, false)
      expect(debugSpy).toHaveBeenCalledWith(expect.stringMatching(/skipping duplicate/i))
    })

    it('marks fix as active immediately before async work starts', () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/act.ts', line: 3, code: 'E03', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      d.dispatchErrorFix(error, false)
      expect(ctx.activeFixes.has(`${error.file}:${error.line}`)).toBe(true)
    })

    it('clears activeFixes after fix resolves', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/clr.ts', line: 4, code: 'E04', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      d.dispatchErrorFix(error, false)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(ctx.activeFixes.has(`${error.file}:${error.line}`)).toBe(false)
    })

    it('clears activeFixes even when runFixForError throws', async () => {
      runFixForErrorMock.mockRejectedValue(new Error('boom'))
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/err.ts', line: 5, code: 'E05', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      d.dispatchErrorFix(error, false)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(ctx.activeFixes.has(`${error.file}:${error.line}`)).toBe(false)
    })

    it('increments attempt counter on each dispatch', () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const error = { file: '/cnt.ts', line: 6, code: 'E06', message: 'm', type: 'compiler', context: [], severity: 'error', fullOutput: '' }
      const key = `${error.file}:${error.line}`
      d.dispatchErrorFix(error, false)
      ctx.activeFixes.delete(key)
      d.dispatchErrorFix(error, false)
      expect(ctx.sessionFixAttempts.get(key)).toBe(2)
    })
  })

  // ── dispatchProactiveFix ──────────────────────────────────────────────────

  describe('dispatchProactiveFix()', () => {
    it('does not dispatch immediately — waits for debounce window', () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      d.dispatchProactiveFix('/watch.ts', false)
      expect(runFixForErrorMock).not.toHaveBeenCalled()
    })

    it('dispatches after debounce window expires', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      d.dispatchProactiveFix('/watch2.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      expect(runFixForErrorMock).toHaveBeenCalledTimes(1)
    })

    it('second call within debounce window cancels the first', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      d.dispatchProactiveFix('/debounce.ts', false)
      jest.advanceTimersByTime(500)
      d.dispatchProactiveFix('/debounce.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      expect(runFixForErrorMock).toHaveBeenCalledTimes(1)
    })

    it('skips when proactive key is already in activeFixes (duplicate guard)', async () => {
      const ctx = makeCtx()
      ctx.activeFixes.add('proactive:/busy.ts')
      const d = new FixDispatcher(ctx, makeFixEngine())
      d.dispatchProactiveFix('/busy.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(runFixForErrorMock).not.toHaveBeenCalled()
    })

    it('runs after a queued terminal fix on the same file completes (fileFixQueue serialization)', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())

      let resolveTerminal!: () => void
      const terminalPromise = new Promise<void>(res => { resolveTerminal = res })
      ctx.fileFixQueue.set('/serial.ts', terminalPromise)

      d.dispatchProactiveFix('/serial.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      expect(runFixForErrorMock).not.toHaveBeenCalled()

      resolveTerminal()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(runFixForErrorMock).toHaveBeenCalledTimes(1)
    })

    it('catches error from runFixForError and logs warn instead of unhandled rejection', async () => {
      runFixForErrorMock.mockRejectedValue(new Error('proactive-crash'))
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const warnSpy = jest.spyOn(ctx.logger, 'warn')
      d.dispatchProactiveFix('/crash.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('proactive-crash'))
    })

    it('clears activeFixes after proactive fix completes', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      d.dispatchProactiveFix('/done.ts', false)
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(ctx.activeFixes.has('proactive:/done.ts')).toBe(false)
    })

    it('handles an aggressive flurry of changes across multiple files', async () => {
      const ctx = makeCtx()
      const d = new FixDispatcher(ctx, makeFixEngine())
      const files = ['/a.ts', '/b.ts', '/c.ts', '/d.ts', '/e.ts']
      
      // Simulate 50 changes distributed across 5 files over 2 seconds
      for (let i = 0; i < 50; i++) {
        const file = files[i % files.length]
        d.dispatchProactiveFix(file, false)
        jest.advanceTimersByTime(40) // fast typing
      }
      
      // At this point, no fixes should have started because 40ms < 1500ms
      expect(runFixForErrorMock).not.toHaveBeenCalled()
      
      // Wait for debounce
      jest.advanceTimersByTime(1600)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      
      // Each of the 5 files should have triggered exactly ONE fix
      expect(runFixForErrorMock).toHaveBeenCalledTimes(5)
      files.forEach(f => {
        expect(runFixForErrorMock).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ file: f }),
          expect.stringContaining(f),
          expect.anything(),
          expect.anything()
        )
      })
    })

  })
})

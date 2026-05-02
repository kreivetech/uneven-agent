import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import * as path from 'path'
import { handleProactiveFix } from '../src/application/orchestration/engine/error-handler.js'

describe('handleProactiveFix', () => {
  let ctx: any
  let fixEngine: any

  beforeEach(() => {
    jest.useFakeTimers()
    ctx = {
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      },
      activeFixes: new Set(),
      debounceTimers: new Map(),
      fileFixQueue: new Map(),
      sessionFixAttempts: new Map(),
      initialized: true,
      running: true,
      emitEvent: jest.fn(),
      config: {
        watch: { autoFix: true }
      },
      session: {
        read: jest.fn().mockReturnValue({ autoFix: true })
      }
    }
    fixEngine = {
      suggestFix: jest.fn<any>().mockResolvedValue(null),
      applyFix: jest.fn<any>().mockResolvedValue({ applied: true }),
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('should debounce multiple changes to the same file', async () => {
    const filePath = '/path/to/file.ts'

    handleProactiveFix(ctx, filePath, fixEngine, true)
    handleProactiveFix(ctx, filePath, fixEngine, true)
    handleProactiveFix(ctx, filePath, fixEngine, true)

    // Should only have one timer active
    expect(ctx.debounceTimers.size).toBe(1)

    jest.runAllTimers()
    // The debug log fires inside the fileFixQueue .then() microtask
    await Promise.resolve()
    await Promise.resolve()

    expect(ctx.logger.debug).toHaveBeenCalledWith(
      expect.stringContaining(`FixDispatcher: Proactive analysis for ${path.basename(filePath)}`)
    )
  })

  it('should run proactive fix after a queued terminal fix on the same file', async () => {
    const filePath = '/path/to/file.ts'

    // Simulate a terminal fix already in progress via fileFixQueue
    let resolveTerminal!: () => void
    const terminalPromise = new Promise<void>(res => { resolveTerminal = res })
    ctx.fileFixQueue.set(filePath, terminalPromise)

    handleProactiveFix(ctx, filePath, fixEngine, true)
    jest.runAllTimers()
    await Promise.resolve()
    await Promise.resolve()

    // Proactive has not run yet — still waiting for the terminal fix
    expect(ctx.logger.debug).not.toHaveBeenCalledWith(
      expect.stringContaining('FixDispatcher: Proactive analysis')
    )

    resolveTerminal()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    // Now proactive should have run (debug log fires before runFixForError I/O)
    expect(ctx.logger.debug).toHaveBeenCalledWith(
      expect.stringContaining(`FixDispatcher: Proactive analysis for ${path.basename(filePath)}`)
    )
  })

  it('should prevent concurrent proactive scans for the same file', () => {
    const filePath = '/path/to/file.ts'
    const fixKey = `proactive:${filePath}`
    
    ctx.activeFixes.add(fixKey)
    
    handleProactiveFix(ctx, filePath, fixEngine, true)
    
    // Should not even create a timer if already active
    expect(ctx.debounceTimers.has(fixKey)).toBe(false)
  })
})

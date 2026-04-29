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

  it('should debounce multiple changes to the same file', () => {
    const filePath = '/path/to/file.ts'
    
    handleProactiveFix(ctx, filePath, fixEngine, true)
    handleProactiveFix(ctx, filePath, fixEngine, true)
    handleProactiveFix(ctx, filePath, fixEngine, true)

    // Should only have one timer active
    expect(ctx.debounceTimers.size).toBe(1)
    
    jest.runAllTimers()

    // Should have attempted to analyze once (FixDispatcher prefix)
    expect(ctx.logger.debug).toHaveBeenCalledWith(
      expect.stringContaining(`FixDispatcher: Proactive analysis for ${path.basename(filePath)}`)
    )
  })

  it('should skip proactive scan if a terminal fix is already active for the file', () => {
    const filePath = '/path/to/file.ts'
    
    // Simulate an active terminal fix
    ctx.activeFixes.add(filePath)
    
    handleProactiveFix(ctx, filePath, fixEngine, true)
    jest.runAllTimers()

    expect(ctx.logger.debug).toHaveBeenCalledWith(
      expect.stringContaining('FixDispatcher: Skipping proactive scan')
    )
    // Should NOT have started a proactive scan
    expect(ctx.activeFixes.has(`proactive:${filePath}`)).toBe(false)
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

import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { DataAnalyst } from '../../../src/application/analysis/data-analyst/analyzer.js'
import { Logger } from '../../../src/infrastructure/io/logger/index.js'
import chalk from 'chalk'

// Mock dependencies
jest.mock('ora', () => () => ({
  start: jest.fn().mockReturnThis(),
  succeed: jest.fn().mockReturnThis(),
  fail: jest.fn().mockReturnThis(),
  stop: jest.fn().mockReturnThis()
}))

describe('DataAnalyst Whitelist Tests (Pillar 1)', () => {
  let logger: Logger
  let analyst: DataAnalyst

  beforeEach(() => {
    logger = {
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn()
    } as any
    
    // Silence console logs during tests
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('should block execution with [UE-03000012] if allowedTables is empty', async () => {
    const config = {
      knowledge: {
        db: {
          allowedTables: [] // Empty whitelist
        }
      }
    }
    
    analyst = new DataAnalyst(logger, config)
    
    // @ts-ignore - access private method for testing
    const result = await analyst._doConnect('sqlite://test.db')
    
    expect(result).toBeUndefined()
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[UE-03000012]'))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[UE-03000012]'))
  })

  it('should block execution if allowedTables is missing entirely', async () => {
    const config = {
      knowledge: {
        db: {} // Missing allowedTables
      }
    }
    
    analyst = new DataAnalyst(logger, config)
    
    // @ts-ignore
    const result = await analyst._doConnect('sqlite://test.db')
    
    expect(result).toBeUndefined()
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[UE-03000012]'))
  })

  it('should proceed if allowedTables has items', async () => {
    const config = {
      knowledge: {
        db: {
          allowedTables: ['users', 'products']
        }
      }
    }
    
    analyst = new DataAnalyst(logger, config)
    
    // Mock the adapter
    const mockAdapter = {
      introspect: (jest.fn() as any).mockResolvedValue([{ name: 'users', columns: [] }]),
      connect: (jest.fn() as any).mockResolvedValue(undefined)
    }
    
    // @ts-ignore
    jest.spyOn(analyst, '_createAdapter').mockReturnValue(mockAdapter)
    
    // @ts-ignore
    const result = await analyst._doConnect('sqlite://test.db')
    
    expect(result).toBe('sqlite')
    expect(mockAdapter.introspect).toHaveBeenCalledWith(['users', 'products'])
  })

  it('should support legacy "tables" key as a fallback', async () => {
    const config = {
      knowledge: {
        db: {
          tables: ['orders'] // Legacy key
        }
      }
    }
    
    analyst = new DataAnalyst(logger, config)
    
    const mockAdapter = {
      introspect: (jest.fn() as any).mockResolvedValue([]),
      connect: (jest.fn() as any).mockResolvedValue(undefined)
    }
    
    // @ts-ignore
    jest.spyOn(analyst, '_createAdapter').mockReturnValue(mockAdapter)
    
    // @ts-ignore
    await analyst._doConnect('sqlite://test.db')
    
    expect(mockAdapter.introspect).toHaveBeenCalledWith(['orders'])
  })
})

import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { DataAnalyst } from '../../../src/application/analysis/data-analyst/analyzer.js'
import { Logger } from '../../../src/infrastructure/io/logger/index.js'

// Mock the bridge
jest.mock('../../../src/infrastructure/adapters/bridge.js', () => ({
  dbConnect: jest.fn(),
  dbListTables: jest.fn(),
  dbExecuteQuery: jest.fn(),
  isNativeAvailable: jest.fn(() => true)
}))

// Mock Knex
jest.mock('knex', () => {
  const mockKnex: any = jest.fn(() => ({
    raw: jest.fn().mockImplementation(() => Promise.resolve({ rows: [1] })),
    destroy: jest.fn().mockImplementation(() => Promise.resolve()),
    select: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis()
  }))
  return { default: mockKnex }
})

describe('DataAnalyst Unit Tests', () => {
  let logger: Logger
  let analyst: DataAnalyst

  beforeEach(() => {
    logger = {
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      warning: jest.fn(),
      error: jest.fn(),
      critical: jest.fn()
    } as any
    
    analyst = new DataAnalyst(logger, {
      security: {
        blockedColumns: ['password', 'secret'],
        blockedTables: ['users']
      }
    })
  })

  describe('Connection & Inference', () => {
    it('should infer sqlite type from URL', async () => {
      const type = (analyst as any)._inferDbType('sqlite://test.db')
      expect(type).toBe('sqlite')
    })

    it('should infer postgresql type from URL', async () => {
      const type = (analyst as any)._inferDbType('postgres://user:pass@localhost:5432/db')
      expect(type).toBe('postgresql')
    })

    it('should throw on unsupported scheme', () => {
      expect(() => (analyst as any)._inferDbType('ftp://test.com')).toThrow('Unsupported database URL scheme')
    })
  })

  describe('Security & Execution', () => {
    it('should block non-SELECT queries', async () => {
      const { isNativeAvailable } = await import('../../../src/infrastructure/adapters/bridge.js')
      ;(isNativeAvailable as jest.Mock).mockReturnValue(true)
      
      // Fake connection
      ;(analyst as any).adapter = { type: 'sqlite', execute: jest.fn() }
      
      await expect(analyst.executeQuery('DROP TABLE users')).rejects.toThrow('BLOCKED: Only SELECT statements are permitted')
    })

    it('should block queries with sensitive columns via DataSecurityContext', async () => {
      // Fake connection
      ;(analyst as any).adapter = { type: 'sqlite', execute: jest.fn() }
      
      await expect(analyst.executeQuery('SELECT password FROM accounts')).rejects.toThrow('Security policy blocked this query')
    })

    it('should mask results correctly', async () => {
      const mockExecute = jest.fn().mockImplementation(() => Promise.resolve([
        { id: 1, username: 'alice', credit_card: '1234-5678', salary: 5000 },
        { id: 2, username: 'bob', credit_card: '8765-4321', salary: 6000 }
      ]))
      
      // Force an adapter with masked columns (credit_card is usually sensitive)
      const secureAnalyst = new DataAnalyst(logger, {
        security: {
          blockedColumns: ['credit_card']
        }
      })
      ;(secureAnalyst as any).adapter = { type: 'sqlite', execute: mockExecute }
      
      const result = await secureAnalyst.executeQuery('SELECT * FROM employees')
      
      expect(result.rows[0].credit_card).toBe('***REDACTED***')
      expect(result.rows[1].credit_card).toBe('***REDACTED***')
      expect(result.rows[0].username).toBe('alice') // Non-sensitive remains same
      expect(result.securityAudit).toContain("Column 'credit_card' redacted (security policy)")
    })
  })

  describe('Adapter Selection', () => {
    it('should prefer NativeDbAdapter when available', async () => {
      const { isNativeAvailable } = await import('../../../src/infrastructure/adapters/bridge.js')
      ;(isNativeAvailable as jest.Mock).mockReturnValue(true)
      
      const adapter = (analyst as any)._createAdapter('postgresql')
      expect(adapter.constructor.name).toBe('NativeDbAdapter')
    })

    it('should fallback to KnexAdapter when native is unavailable', async () => {
      const { isNativeAvailable } = await import('../../../src/infrastructure/adapters/bridge.js')
      ;(isNativeAvailable as jest.Mock).mockReturnValue(false)
      
      const adapter = (analyst as any)._createAdapter('postgresql')
      expect(adapter.constructor.name).toBe('KnexAdapter')
    })
  })
})

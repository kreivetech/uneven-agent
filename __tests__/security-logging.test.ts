import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { SecurityGuard } from '../src/infrastructure/security/guard.js'
import { Logger } from '../src/infrastructure/io/logger/index.js'
import * as fs from 'fs/promises'
import * as path from 'path'

describe('Security & Logging Infrastructure', () => {
  const logPath = './.uneven/test-security.log.md'

  beforeEach(async () => {
    // Limpa logs de teste anteriores
    try { await fs.unlink(logPath) } catch {}
    jest.clearAllMocks()
    // Reset internal static states of SecurityGuard for clean tests
    ;(SecurityGuard as any).rateLimits.clear()
    ;(SecurityGuard as any).lockouts.clear()
  })

  describe('SecurityGuard', () => {
    it('should enforce rate limits using token bucket', () => {
      const sessionId = 'test-session'
      const config = { requestsPerMinute: 60, burst: 2 }

      expect(SecurityGuard.checkRateLimit(sessionId, config)).toBe(true)
      expect(SecurityGuard.checkRateLimit(sessionId, config)).toBe(true)
      // Burst is 2, third request should fail
      expect(SecurityGuard.checkRateLimit(sessionId, config)).toBe(false)
    })

    it('should block IP after multiple auth failures (Brute Force)', () => {
      const ip = '1.2.3.4'
      
      for (let i = 0; i < 4; i++) {
        SecurityGuard.recordAuthFailure(ip)
        expect(SecurityGuard.isIpLocked(ip)).toBe(false)
      }

      SecurityGuard.recordAuthFailure(ip) // 5th failure
      expect(SecurityGuard.isIpLocked(ip)).toBe(true)
    })

    it('should block unsafe URLs (SSRF Protection)', () => {
      expect(SecurityGuard.isSafeUrl('http://localhost:3000')).toBe(false)
      expect(SecurityGuard.isSafeUrl('http://127.0.0.1/admin')).toBe(false)
      expect(SecurityGuard.isSafeUrl('http://192.168.1.1/config')).toBe(false)
      expect(SecurityGuard.isSafeUrl('http://169.254.169.254/latest/meta-data')).toBe(false)
      expect(SecurityGuard.isSafeUrl('https://api.github.com')).toBe(true)
    })
  })

  describe('Security Logging', () => {
    it('should log security warnings to the project log file', async () => {
      const logger = new Logger(logPath)
      await logger.warn('[SECURITY] Rate limit triggered')
      await logger.flush()

      const content = await fs.readFile(logPath, 'utf-8')
      expect(content).toContain('[SECURITY] Rate limit triggered')
      expect(content).toContain('⚠️ Warning')
    })

    it('should sanitize messages to hide system paths in logs', async () => {
      const logger = new Logger(logPath)
      await logger.info('Error in /home/kreive/Documentos/secret.ts')
      await logger.flush()

      const content = await fs.readFile(logPath, 'utf-8')
      expect(content).not.toContain('/home/kreive/')
      expect(content).toContain('~/')
    })
  })
})

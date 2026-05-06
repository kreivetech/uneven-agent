import { timingSafeEqual } from 'crypto'
import type { RemoteShellConfig, NotificationsConfig } from '../../../types/index.d.ts'

/**
 * SecurityGuard — O porteiro de segurança da Uneven AI.
 * Implementa Rate Limiting, Anti-Brute Force e Proteção SSRF.
 */
export class SecurityGuard {
  // Rate limiting states: sessionId -> { tokens, lastRefill }
  private static rateLimits = new Map<string, { tokens: number; lastRefill: number }>()
  
  // Brute force states: ip -> { failures, lockoutUntil }
  private static lockouts = new Map<string, { failures: number; lockoutUntil: number }>()

  /**
   * Valida se uma requisição excedeu o Rate Limit.
   * Implementa o algoritmo de Token Bucket.
   */
  static checkRateLimit(sessionId: string, config?: RemoteShellConfig['rateLimit']): boolean {
    const rpm = config?.requestsPerMinute ?? 30
    const burst = config?.burst ?? 5
    const now = Date.now()
    
    let state = this.rateLimits.get(sessionId)
    if (!state) {
      state = { tokens: burst, lastRefill: now }
      this.rateLimits.set(sessionId, state)
    }

    // Refill tokens based on time passed
    const elapsedMs = now - state.lastRefill
    const refillAmount = (elapsedMs * rpm) / 60_000
    state.tokens = Math.min(burst, state.tokens + refillAmount)
    state.lastRefill = now

    if (state.tokens < 1) return false
    
    state.tokens -= 1
    return true
  }

  /**
   * Verifica se um IP está bloqueado por Brute Force.
   */
  static isIpLocked(ip: string): boolean {
    const state = this.lockouts.get(ip)
    if (!state || state.lockoutUntil === 0) return false
    
    if (Date.now() > state.lockoutUntil) {
      this.lockouts.delete(ip)
      return false
    }
    return true
  }

  /**
   * Registra uma falha de autenticação e aplica lockout se necessário.
   */
  static recordAuthFailure(ip: string): void {
    const state = this.lockouts.get(ip) || { failures: 0, lockoutUntil: 0 }
    state.failures += 1
    
    if (state.failures >= 5) {
      state.lockoutUntil = Date.now() + 5 * 60_000 // 5 minutos de ban
    }
    
    this.lockouts.set(ip, state)
  }

  /**
   * Valida se uma URL é segura para Webhooks (Prevenção de SSRF).
   * Bloqueia IPs privados, reservados e loopback.
   */
  static isSafeUrl(url: string): boolean {
    try {
      const u = new URL(url)
      const host = u.hostname.toLowerCase()

      // Bloqueio de localhost e loopback
      if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return false

      // Bloqueio de ranges de IP privado (RFC 1918) e Link-Local
      const privateRanges = [
        /^10\./,
        /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
        /^192\.168\./,
        /^169\.254\./
      ]
      
      if (privateRanges.some(r => r.test(host))) return false

      return true
    } catch {
      return false
    }
  }

  /**
   * Valida o token de autorização de forma segura contra timing attacks.
   */
  static validateSecret(provided: string, expected: string): boolean {
    if (!provided || !expected) return false
    
    const a = Buffer.from(provided)
    const b = Buffer.from(expected.padEnd(provided.length))
    
    return provided.length === expected.length && timingSafeEqual(a, b)
  }
}

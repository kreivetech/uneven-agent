import { Severity, Logger, SecurityContext } from './common.js'

/**
 * Definitions for network port security audits.
 */
export interface PortDef {
  port: number
  service: string
  dangerous: boolean
  severity: Severity
  cvss: number
  message: string
  recommendation: string
}

/**
 * Definitions for required security headers.
 */
export interface RequiredHeader {
  header: string
  key: string
  severity: Severity
  cvss: number
  staticKeyword?: string
  messageBuilder: (host: string) => string
  recommendation: string
}

/**
 * Orchestration context for active security scanning.
 * Decoupled from infrastructure and application implementation.
 */
export interface ActiveCtx {
  logger: Logger
  ctx: SecurityContext
  auditLog: string[]
  /** Record an audit event during scan */
  audit(msg: string): void
  /** Persist the audit log to storage */
  flushAuditLog(): Promise<void>
}

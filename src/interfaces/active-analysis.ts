import type { Logger } from '../infrastructure/index.js'
import type { PentestSecurityContext } from '../application/analysis/pentest-security-context.js'
import type { SecurityFinding } from '../application/analysis/security/index.js'

export interface PortDef {
  port: number
  service: string
  dangerous: boolean
  severity: SecurityFinding['severity']
  message: string
  recommendation: string
  cvss: number
}

export interface RequiredHeader {
  header: string
  key: string
  severity: SecurityFinding['severity']
  cvss: number
  message: (host: string) => string
  recommendation: string
}

export interface ActiveCtx {
  logger: Logger
  ctx: PentestSecurityContext
  auditLog: string[]
  audit(msg: string): void
  flushAuditLog(): Promise<void>
}

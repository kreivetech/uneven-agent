import * as fs from 'fs/promises'
import * as path from 'path'
import type { Logger } from '../../../infrastructure/index.js'
import type { PentestSecurityContext } from '../pentest-security-context.js'
import type { SecurityFinding } from '../../../interfaces/index.js'
import type { ActiveCtx } from '../../../interfaces/active-analysis.js'
import { doScanPorts, doAuditTLS } from './network.js'
import { doAuditHeaders, doTestCORS, doTestDangerousMethods } from './http.js'

export class ActiveScanner implements ActiveCtx {
  logger: Logger
  ctx: PentestSecurityContext
  auditLog: string[] = []

  constructor(logger: Logger, ctx: PentestSecurityContext) {
    this.logger = logger
    this.ctx = ctx
  }

  audit(msg: string): void {
    const ts = new Date().toISOString()
    this.auditLog.push(`[${ts}] ${msg}`)
  }

  async flushAuditLog(): Promise<void> {
    try {
      const logPath = path.join(this.ctx.projectRoot, '.uneven', 'pentest-audit.log')
      await fs.mkdir(path.dirname(logPath), { recursive: true })
      await fs.appendFile(logPath, this.auditLog.join('\n') + '\n', 'utf-8')
      this.auditLog = []
    } catch { /* non-fatal */ }
  }

  scanPorts(target: string): Promise<SecurityFinding[]>           { return doScanPorts(this, target) }
  auditHeaders(target: string): Promise<SecurityFinding[]>        { return doAuditHeaders(this, target) }
  auditTLS(target: string): Promise<SecurityFinding[]>            { return doAuditTLS(this, target) }
  testCORS(target: string): Promise<SecurityFinding[]>            { return doTestCORS(this, target) }
  testDangerousMethods(target: string): Promise<SecurityFinding[]>{ return doTestDangerousMethods(this, target) }

  async runAgainstTarget(target: string): Promise<SecurityFinding[]> {
    await this.logger.info(`ActiveScan: full active scan → ${target}`)
    this.audit(`BEGIN active scan: ${target}`)

    const [ports, headers, tls_, cors, methods] = await Promise.all([
      this.scanPorts(target),
      this.auditHeaders(target),
      this.auditTLS(target),
      this.testCORS(target),
      this.testDangerousMethods(target),
    ])

    const all = [...ports, ...headers, ...tls_, ...cors, ...methods]
    const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
    all.sort((a, b) => order[a.severity] - order[b.severity])

    this.audit(`END active scan: ${target} — ${all.length} findings`)
    await this.flushAuditLog()
    return all
  }
}

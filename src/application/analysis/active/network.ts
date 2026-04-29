import type { SecurityFinding } from '../../../interfaces/index.js'
import type { ActiveCtx } from '../../../interfaces/active-analysis.js'
import { CONNECT_TIMEOUT_MS } from '../../../utils/security-definitions.js'
import { PORTS } from '../../../utils/ports.js'
import { tcpConnect, parseTlsInfo, resolveHostPort } from './helpers.js'

/**
 * Ensures target is allowed and logs the operation
 */
async function ensureTargetAllowed(ctx: ActiveCtx, target: string, op: string): Promise<boolean> {
  const { host, port } = resolveHostPort(target)
  await ctx.logger.info(`ActiveScan: ${op} → ${host}${port ? `:${port}` : ''}`)

  const check = await ctx.ctx.checkTarget(target)
  if (check.blocked) {
    ctx.audit(`BLOCKED ${op} ${target} — ${check.reason}`)
    return false
  }
  return true
}

/**
 * Performs a stealthy port scan and generates security findings
 */
export async function doScanPorts(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  const { host } = resolveHostPort(target)
  if (!await ensureTargetAllowed(ctx, host, 'Port Scan')) return []

  const scanResults = await Promise.all(PORTS.map(async def => {
    // Check if individual port is blocked (granularity)
    const check = await ctx.ctx.checkTarget(`${host}:${def.port}`)
    if (check.blocked) return null

    const isOpen = await tcpConnect(host, def.port, CONNECT_TIMEOUT_MS)
    ctx.audit(`Port ${host}:${def.port} (${def.service}) — ${isOpen ? 'OPEN' : 'closed'}`)

    if (!isOpen) return null

    return {
      severity: def.dangerous ? def.severity : (def.severity !== 'info' ? def.severity : null),
      type: `ActiveScan: ${def.dangerous ? 'Exposed' : 'Open'} Port (${def.service})`,
      message: def.message,
      recommendation: def.recommendation,
      cvss: def.cvss,
      match: `${host}:${def.port}`,
    }
  }))

  const findings = scanResults.filter((f): f is any => f !== null && f.severity !== null) as SecurityFinding[]
  const openCount = scanResults.filter(r => r !== null).length

  await ctx.logger.info(`ActiveScan: ${openCount} open ports found on ${host}`)
  return findings
}

/**
 * Audits TLS certificate and protocol version
 */
export async function doAuditTLS(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  if (!await ensureTargetAllowed(ctx, target, 'TLS Audit')) return []

  const { host, port } = resolveHostPort(target)
  const info = await parseTlsInfo(host, port)

  if (!info) {
    ctx.audit(`TLS Audit ${host}:${port} — No TLS or unreachable`)
    return []
  }

  ctx.audit(`TLS ${host}:${port} — protocol=${info.protocol} expired=${info.expired} selfSigned=${info.selfSigned}`)
  const findings: SecurityFinding[] = []

  // 1. Expiration check
  if (info.expired) {
    findings.push({
      severity: 'critical', cvss: 9.8,
      type: 'ActiveScan: Expired TLS Certificate',
      message: `TLS certificate on ${host}:${port} expired ${Math.abs(info.daysToExpiry)} day(s) ago — browsers will block the site`,
      recommendation: "Renew the certificate immediately. Use Let's Encrypt for automatic renewal.",
      match: `${host}:${port}`,
    })
  } else if (info.daysToExpiry < 30) {
    findings.push({
      severity: 'high', cvss: 7.5,
      type: 'ActiveScan: TLS Certificate Expiring Soon',
      message: `TLS certificate on ${host}:${port} expires in ${info.daysToExpiry} day(s)`,
      recommendation: 'Renew the certificate before it expires. Set up auto-renewal with certbot.',
      match: `${host}:${port}`,
    })
  }

  // 2. Trust check
  if (info.selfSigned) {
    findings.push({
      severity: 'high', cvss: 7.4,
      type: 'ActiveScan: Self-Signed Certificate',
      message: `${host}:${port} uses a self-signed certificate — not trusted by browsers, vulnerable to MITM`,
      recommendation: "Replace with a certificate from a trusted CA. Let's Encrypt provides free certificates.",
      match: info.subject,
    })
  }

  // 3. Protocol strength check
  const isLegacy = ['TLSv1', 'TLSv1.1'].includes(info.protocol)
  if (isLegacy) {
    findings.push({
      severity: 'high', cvss: 7.4,
      type: `ActiveScan: Deprecated TLS (${info.protocol})`,
      message: `${host}:${port} negotiated ${info.protocol} — deprecated and vulnerable to POODLE/BEAST attacks`,
      recommendation: 'Disable TLS 1.0 and 1.1. Require TLS 1.2 minimum, prefer TLS 1.3.',
      match: info.protocol,
    })
  }

  if (info.protocol !== 'TLSv1.3' && !info.expired) {
    findings.push({
      severity: 'info', cvss: 0,
      type: 'ActiveScan: TLS 1.3 Not Negotiated',
      message: `${host}:${port} did not negotiate TLS 1.3 (got ${info.protocol}) — modern clients prefer TLS 1.3`,
      recommendation: 'Enable TLS 1.3 support on the server for better security and performance.',
      match: info.protocol,
    })
  }

  return findings
}


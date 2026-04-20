import type { SecurityFinding } from '../security/index.js'
import type { ActiveCtx } from './context.js'
import { PORTS, CONNECT_TIMEOUT_MS } from './context.js'
import { tcpConnect, parseTlsInfo, resolveHostPort } from './helpers.js'

export async function doScanPorts(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  const { host } = resolveHostPort(target)
  await ctx.logger.info(`ActiveScan: port scan → ${host}`)
  const findings: SecurityFinding[] = []
  const openPorts: number[] = []

  await Promise.all(PORTS.map(async def => {
    const check = await ctx.ctx.checkTarget(`${host}:${def.port}`)
    if (check.blocked) {
      ctx.audit(`BLOCKED port scan ${host}:${def.port} — ${check.reason}`)
      return
    }

    const open = await tcpConnect(host, def.port, CONNECT_TIMEOUT_MS)
    ctx.audit(`port ${host}:${def.port} (${def.service}) — ${open ? 'OPEN' : 'closed'}`)

    if (!open) return
    openPorts.push(def.port)

    if (def.dangerous) {
      findings.push({
        severity: def.severity,
        type: `ActiveScan: Exposed Port (${def.service})`,
        message: def.message,
        recommendation: def.recommendation,
        cvss: def.cvss,
        match: `${host}:${def.port}`,
      })
    } else if (def.severity !== 'info') {
      findings.push({
        severity: def.severity,
        type: `ActiveScan: Open Port (${def.service})`,
        message: def.message,
        recommendation: def.recommendation,
        cvss: def.cvss,
        match: `${host}:${def.port}`,
      })
    }
  }))

  await ctx.logger.info(`ActiveScan: ${openPorts.length} open ports on ${host}`)
  return findings
}

export async function doAuditTLS(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  const { host, port } = resolveHostPort(target)
  await ctx.logger.info(`ActiveScan: TLS audit → ${host}:${port}`)
  const findings: SecurityFinding[] = []

  const check = await ctx.ctx.checkTarget(target)
  if (check.blocked) { ctx.audit(`BLOCKED TLS audit ${target} — ${check.reason}`); return [] }

  const info = await parseTlsInfo(host, port)
  if (!info) { ctx.audit(`TLS audit ${host}:${port} — no TLS or unreachable`); return [] }

  ctx.audit(`TLS ${host}:${port} — protocol=${info.protocol} expired=${info.expired} selfSigned=${info.selfSigned} daysLeft=${info.daysToExpiry}`)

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

  if (info.selfSigned) {
    findings.push({
      severity: 'high', cvss: 7.4,
      type: 'ActiveScan: Self-Signed Certificate',
      message: `${host}:${port} uses a self-signed certificate — not trusted by browsers, vulnerable to MITM`,
      recommendation: "Replace with a certificate from a trusted CA. Let's Encrypt provides free certificates.",
      match: info.subject,
    })
  }

  if (info.protocol === 'TLSv1' || info.protocol === 'TLSv1.1') {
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

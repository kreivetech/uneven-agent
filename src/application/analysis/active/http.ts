import type { SecurityFinding } from '../../../interfaces/index.js'
import type { ActiveCtx } from '../../../interfaces/active-analysis.js'
import { REQUIRED_HEADERS } from '../../../utils/security-definitions.js'
import { httpRequest, resolveHostPort } from './helpers.js'

/**
 * Checks if the target is allowed and logs the operation
 */
async function ensureTargetAllowed(ctx: ActiveCtx, target: string, op: string): Promise<boolean> {
  const { host, port } = resolveHostPort(target)
  await ctx.logger.info(`ActiveScan: ${op} → ${host}:${port}`)

  const check = await ctx.ctx.checkTarget(target)
  if (check.blocked) {
    ctx.audit(`BLOCKED ${op} ${target} — ${check.reason}`)
    return false
  }
  return true
}

/**
 * Audits HTTP headers for missing security controls and info disclosure
 */
export async function doAuditHeaders(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  if (!await ensureTargetAllowed(ctx, target, 'Header Audit')) return []

  const { host, port, https: useHttps } = resolveHostPort(target)
  let res: Awaited<ReturnType<typeof httpRequest>>

  try {
    res = await httpRequest({ host, port, path: '/', method: 'GET' }, useHttps)
  } catch {
    return []
  }

  ctx.audit(`HTTP Header Audit ${host}:${port} — ${res.statusCode}`)
  const h = res.headers
  const findings: SecurityFinding[] = []

  // 1. Missing Security Headers
  const missingHeaders = REQUIRED_HEADERS
    .filter(rule => !h[rule.key])
    .map(rule => ({
      severity: rule.severity,
      type: `ActiveScan: Missing ${rule.header}`,
      message: rule.messageBuilder(host),
      recommendation: rule.recommendation,
      cvss: rule.cvss,
      match: host,
    }))
  findings.push(...missingHeaders)

  // 2. Information Disclosure: Server version
  const server = h['server'] as string | undefined
  if (server && /\/\d+\.\d+/.test(server)) {
    findings.push({
      severity: 'low', cvss: 3.7,
      type: 'ActiveScan: Server Version Disclosure',
      message: `Server header reveals version: "${server}" — aids fingerprinting attacks`,
      recommendation: 'Remove version from Server header. Use a generic value or remove it entirely.',
      match: server,
    })
  }

  // 3. Information Disclosure: X-Powered-By
  const powered = h['x-powered-by'] as string | undefined
  if (powered) {
    findings.push({
      severity: 'low', cvss: 3.1,
      type: 'ActiveScan: X-Powered-By Disclosure',
      message: `X-Powered-By header reveals technology: "${powered}"`,
      recommendation: "Remove X-Powered-By header: app.disable('x-powered-by') or use helmet().",
      match: powered,
    })
  }

  return findings
}

/**
 * Tests CORS configuration for common misconfigurations
 */
export async function doTestCORS(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  if (!await ensureTargetAllowed(ctx, target, 'CORS Test')) return []

  const { host, port, https: useHttps } = resolveHostPort(target)
  const EVIL_ORIGIN = 'https://evil.attacker-example.com'
  let res: Awaited<ReturnType<typeof httpRequest>>

  try {
    res = await httpRequest({ host, port, path: '/', method: 'GET', headers: { Origin: EVIL_ORIGIN } }, useHttps)
  } catch {
    return []
  }

  const acao = res.headers['access-control-allow-origin'] as string | undefined
  const acac = res.headers['access-control-allow-credentials'] as string | undefined
  ctx.audit(`CORS Test ${host}:${port} — ACAO=${acao ?? 'none'}`)

  const findings: SecurityFinding[] = []

  if (acao === EVIL_ORIGIN) {
    findings.push({
      severity: 'high', cvss: 8.1,
      type: 'ActiveScan: CORS Origin Reflection',
      message: `${host} reflects any Origin header in Access-Control-Allow-Origin — any website can make credentialed cross-origin requests`,
      recommendation: 'Replace origin reflection with an explicit allowlist. Never echo Origin without validation.',
      match: acao,
    })
  } else if (acao === 'null') {
    findings.push({
      severity: 'high', cvss: 7.4,
      type: 'ActiveScan: CORS Null Origin Allowed',
      message: `${host} allows Origin: null — can be exploited from sandboxed iframes and local files`,
      recommendation: 'Remove null from the CORS origin allowlist.',
      match: 'null',
    })
  }

  if (acao === '*' && acac === 'true') {
    findings.push({
      severity: 'critical', cvss: 9.8,
      type: 'ActiveScan: CORS Wildcard + Credentials',
      message: `${host} sends Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true — browsers reject this, but it indicates a server misconfiguration`,
      recommendation: "Replace '*' with an explicit origin. You cannot use wildcard with credentials: true.",
      match: `${acao} + credentials`,
    })
  }

  return findings
}

/**
 * Tests for dangerous HTTP methods allowed by the server
 */
export async function doTestDangerousMethods(ctx: ActiveCtx, target: string): Promise<SecurityFinding[]> {
  if (!await ensureTargetAllowed(ctx, target, 'Methods Test')) return []

  const { host, port, https: useHttps } = resolveHostPort(target)
  const DANGEROUS = [
    { method: 'TRACE',   severity: 'medium' as const, cvss: 4.8, reason: 'Cross-Site Tracing (XST) — can steal cookies/headers via JavaScript' },
    { method: 'PUT',     severity: 'high'   as const, cvss: 7.5, reason: 'PUT method allowed — may permit arbitrary file upload' },
    { method: 'DELETE',  severity: 'high'   as const, cvss: 7.5, reason: 'DELETE method allowed — may permit resource deletion' },
    { method: 'CONNECT', severity: 'medium' as const, cvss: 5.8, reason: 'CONNECT method allowed — server may be used as HTTP proxy' },
  ]

  const results = await Promise.all(DANGEROUS.map(async ({ method, severity, cvss, reason }) => {
    try {
      const res = await httpRequest({ host, port, path: '/', method }, useHttps)
      ctx.audit(`${method} ${host}:${port} — ${res.statusCode}`)

      if (res.statusCode !== 405 && res.statusCode !== 501 && res.statusCode !== 0) {
        return {
          severity,
          type: `ActiveScan: HTTP ${method} Method Allowed`,
          message: `${host} accepts HTTP ${method} requests (${res.statusCode}) — ${reason}`,
          recommendation: `Disable the ${method} method in your web server / API framework unless explicitly required.`,
          cvss,
          match: `${method} ${res.statusCode}`,
        } as SecurityFinding
      }
    } catch {
      // Quietly ignore network errors during method probe
    }
    return null
  }))

  return results.filter((f): f is SecurityFinding => f !== null)
}


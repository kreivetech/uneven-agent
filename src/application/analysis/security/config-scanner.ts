import * as path from 'path'
import { SecurityFinding } from './types.js'
import { readFileSafe, shannonEntropy, dedup } from './utils.js'
import { Logger } from '../../../infrastructure/index.js'

/**
 * Scans directories for insecure logic and configurations (Cookies, JWT, Session, Rate Limiting).
 */
export async function scanConfigurations(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Config: scanning ${files.length} files for insecure configurations`)
  const findings: SecurityFinding[] = []

  for (const filePath of files) {
    const ext = path.extname(filePath)
    if (!['.ts','.js','.mjs','.cjs','.jsx','.tsx','.py','.rb'].includes(ext)) continue

    const content = await readFileSafe(filePath)
    if (!content) continue

    // Cookie security flags
    const COOKIE_CALL = /(?:res\.cookie|\bcookie\b|setCookie)\s*\([^,]+,[^,]+,\s*(\{[^}]*\})\s*\)/gs
    let mc: RegExpExecArray | null
    COOKIE_CALL.lastIndex = 0
    while ((mc = COOKIE_CALL.exec(content)) !== null) {
      const opts = mc[1] ?? ''
      const line = content.slice(0, mc.index).split('\n').length

      if (!/httpOnly\s*:\s*true/i.test(opts)) {
        findings.push({
          severity: 'medium', cvss: 5.4,
          type: 'Config: Cookie Missing httpOnly',
          file: filePath, line,
          message: 'Cookie set without httpOnly: true — accessible via JavaScript (XSS theft risk)',
          recommendation: "Always set cookies with { httpOnly: true } to prevent client-side script access.",
          match: opts.slice(0, 60),
        })
      }
      if (!/secure\s*:\s*true/i.test(opts)) {
        findings.push({
          severity: 'medium', cvss: 5.9,
          type: 'Config: Cookie Missing secure',
          file: filePath, line,
          message: 'Cookie set without secure: true — transmitted over HTTP in plain text',
          recommendation: "Set { secure: true } to restrict cookies to HTTPS connections.",
          match: opts.slice(0, 60),
        })
      }
      if (!/sameSite\s*:/i.test(opts)) {
        findings.push({
          severity: 'low', cvss: 3.5,
          type: 'Config: Cookie Missing sameSite',
          file: filePath, line,
          message: 'Cookie set without sameSite — may be vulnerable to CSRF attacks',
          recommendation: "Set { sameSite: 'strict' } or 'lax' depending on cross-site requirements.",
          match: opts.slice(0, 60),
        })
      }
    }

    // Express-session weak secret
    const SESSION_WEAK = /session\s*\(\s*\{[^}]*secret\s*:\s*['"]([^'"]{1,20})['"]/gi
    let ms: RegExpExecArray | null
    SESSION_WEAK.lastIndex = 0
    while ((ms = SESSION_WEAK.exec(content)) !== null) {
      const secret = ms[1]
      if (shannonEntropy(secret) < 3.5 || secret.length < 16) {
        findings.push({
          severity: 'high', cvss: 7.5,
          type: 'Config: Weak Session Secret',
          file: filePath,
          line: content.slice(0, ms.index).split('\n').length,
          message: `Session secret is weak or short ("${secret.slice(0, 6)}…") — session tokens can be forged`,
          recommendation: 'Use a cryptographically random secret of at least 32 characters from a secrets manager.',
          match: secret.slice(0, 8) + '…',
        })
      }
    }

    // JWT: sign() without expiry
    const JWT_NO_EXPIRY = /(?:jwt|jsonwebtoken)\.sign\s*\(\s*[^,]+,\s*[^,)]+\s*\)/g
    let mj: RegExpExecArray | null
    JWT_NO_EXPIRY.lastIndex = 0
    while ((mj = JWT_NO_EXPIRY.exec(content)) !== null) {
      const call = mj[0]
      if ((call.match(/,/g) ?? []).length === 1) {
        findings.push({
          severity: 'high', cvss: 7.3,
          type: 'Config: JWT Without Expiry',
          file: filePath,
          line: content.slice(0, mj.index).split('\n').length,
          message: 'JWT signed without expiresIn option — tokens never expire, permanent breach if leaked',
          recommendation: "Pass options: jwt.sign(payload, secret, { expiresIn: '1h', algorithm: 'HS256' })",
          match: call.slice(0, 60),
        })
      }
    }

    // JWT: HS256 with short secret
    const JWT_WEAK_SECRET = /(?:jwt|jsonwebtoken)\.sign\s*\(\s*[^,]+,\s*['"]([^'"]{1,15})['"]/gi
    let mjw: RegExpExecArray | null
    JWT_WEAK_SECRET.lastIndex = 0
    while ((mjw = JWT_WEAK_SECRET.exec(content)) !== null) {
      const secret = mjw[1]
      findings.push({
        severity: 'critical', cvss: 9.1,
        type: 'Config: JWT Weak Secret',
        file: filePath,
        line: content.slice(0, mjw.index).split('\n').length,
        message: `JWT signed with short secret ("${secret.slice(0,6)}…") — brute-force attack feasible`,
        recommendation: 'Use a random secret ≥32 bytes, or switch to RS256/ES256 (asymmetric).',
        match: secret.slice(0, 8) + '…',
      })
    }

    // Debug mode left on
    const DEBUG_ON = /(?:debug|DEBUG)\s*[=:]\s*true(?!\s*\/\/\s*test|.*test\s*\?)/g
    let md: RegExpExecArray | null
    DEBUG_ON.lastIndex = 0
    while ((md = DEBUG_ON.exec(content)) !== null) {
      if (/\.(test|spec)\.[tj]s$/.test(filePath)) continue
      findings.push({
        severity: 'low', cvss: 3.1,
        type: 'Config: Debug Mode Enabled',
        file: filePath,
        line: content.slice(0, md.index).split('\n').length,
        message: 'debug: true found in non-test file — may expose stack traces or internal data in production',
        recommendation: 'Set debug: false in production. Use process.env.NODE_ENV === "development" guard.',
        match: md[0],
      })
    }

    // NODE_ENV check
    if (/\.listen\s*\(/.test(content) && !/NODE_ENV/.test(content)) {
      findings.push({
        severity: 'info', cvss: 0,
        type: 'Config: No NODE_ENV Check',
        file: filePath,
        message: 'Server file starts but does not check NODE_ENV — production-specific configs may not apply',
        recommendation: 'Guard production-only settings with: if (process.env.NODE_ENV === "production") { ... }',
      })
    }

    // Rate limiting
    const hasAuthRoute = /(?:router|app)\s*\.(?:post|put)\s*\(\s*['"`][^'"`]*(?:login|auth|signup|register|password)/i.test(content)
    const hasRateLimit = /rateLimit|rate[-_]?limit|express-rate|slowDown|throttle/i.test(content)
    if (hasAuthRoute && !hasRateLimit) {
      findings.push({
        severity: 'high', cvss: 7.5,
        type: 'Config: No Rate Limiting on Auth Routes',
        file: filePath,
        message: 'Authentication route detected without rate limiting — brute force attack possible',
        recommendation: 'Add express-rate-limit or similar middleware to /login, /auth, /register routes.',
      })
    }

    // CORS credentials + wildcard
    const CORS_BLOCK = /cors\s*\(\s*\{([^}]{0,500})\}/gs
    let mc2: RegExpExecArray | null
    CORS_BLOCK.lastIndex = 0
    while ((mc2 = CORS_BLOCK.exec(content)) !== null) {
      const block = mc2[1]
      if (/credentials\s*:\s*true/i.test(block) && /origin\s*:\s*['"]?\*/i.test(block)) {
        findings.push({
          severity: 'high', cvss: 8.1,
          type: 'Config: CORS credentials + wildcard',
          file: filePath,
          line: content.slice(0, mc2.index).split('\n').length,
          message: 'cors() called with credentials: true AND origin: * in the same options object — browsers reject this combination and it exposes cookies/auth to any origin',
          recommendation: "Replace origin: '*' with an explicit allowlist when credentials: true is needed.",
          match: block.slice(0, 60),
        })
      }
    }
  }

  const result = dedup(findings)
  await logger.info(`Config: ${result.length} findings`)
  return result
}

import * as path from 'path'
import { SecurityFinding } from './types.js'
import { readFileSafe, dedup } from './utils.js'
import { Logger } from '../../../infrastructure/index.js'

/**
 * Scans directories for OWASP Top 10 vulnerabilities using pattern matching.
 */
export async function scanOWASP(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`OWASP: scanning ${files.length} files`)

  const findings: SecurityFinding[] = []

  type OWASPRule = {
    name: string
    pattern: RegExp
    severity: SecurityFinding['severity']
    cvss: number
    message: string
    recommendation: string
    confirmPattern?: RegExp
    extensions?: string[]
  }

  const rules: OWASPRule[] = [
    // A01 - Injection
    {
      name: 'SQL Injection Risk',
      pattern: /(?:db|pool|client|conn|connection|knex|sequelize|prisma)\s*\.\s*(?:query|execute|raw)\s*\(\s*[`'"]/gi,
      severity: 'high', cvss: 8.1,
      message: 'Dynamic SQL query built with string interpolation — possible injection point',
      recommendation: 'Use parameterized queries or an ORM query builder. Never concatenate user input into SQL.',
      extensions: ['.ts', '.js', '.mjs', '.py', '.php', '.rb'],
    },
    {
      name: 'SQL Injection Risk',
      pattern: /[`'"]\s*\+\s*(?:req|request|params|query|body|input|user)/gi,
      severity: 'high', cvss: 8.1,
      message: 'User input concatenated directly into a string — likely injection point',
      recommendation: 'Use parameterized queries or input sanitization.',
    },
    // A02 - Crypto failures
    {
      name: 'Weak Hash Algorithm (MD5)',
      pattern: /\bmd5\s*\(|createHash\s*\(\s*['"]md5['"]\)/gi,
      severity: 'high', cvss: 7.4,
      message: 'MD5 is cryptographically broken — do not use for passwords or security tokens',
      recommendation: 'Use SHA-256+ for checksums, bcrypt/argon2 for passwords.',
    },
    {
      name: 'Weak Hash Algorithm (SHA-1)',
      pattern: /\bsha1\s*\(|createHash\s*\(\s*['"]sha1['"]\)|hashlib\.sha1/gi,
      severity: 'medium', cvss: 5.9,
      message: 'SHA-1 is deprecated for security purposes',
      recommendation: 'Replace with SHA-256 or stronger.',
    },
    {
      name: 'Weak Cipher (DES/RC4)',
      pattern: /\b(?:DES|RC4|Blowfish)\b|createCipheriv\s*\(\s*['"]des/gi,
      severity: 'high', cvss: 7.5,
      message: 'Deprecated symmetric cipher in use',
      recommendation: 'Use AES-256-GCM or ChaCha20-Poly1305.',
    },
    // A03 - XSS
    {
      name: 'XSS: innerHTML Assignment',
      pattern: /\.innerHTML\s*[+]?=/g,
      severity: 'high', cvss: 7.2,
      message: 'Direct innerHTML assignment can introduce XSS vulnerabilities',
      recommendation: 'Use textContent, innerText, or a sanitization library (DOMPurify).',
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.html'],
    },
    {
      name: 'XSS: dangerouslySetInnerHTML',
      pattern: /dangerouslySetInnerHTML\s*=\s*\{\s*\{/g,
      severity: 'high', cvss: 7.2,
      message: 'dangerouslySetInnerHTML bypasses React XSS protection',
      recommendation: 'Sanitize content with DOMPurify before passing to dangerouslySetInnerHTML.',
      extensions: ['.tsx', '.jsx'],
    },
    {
      name: 'XSS: v-html Directive',
      pattern: /v-html\s*=/g,
      severity: 'high', cvss: 7.2,
      message: 'v-html renders raw HTML — XSS risk if content is user-controlled',
      recommendation: 'Sanitize with DOMPurify or avoid v-html with user data.',
      extensions: ['.vue'],
    },
    // A04 - Insecure Design
    {
      name: 'Unsafe eval()',
      pattern: /\beval\s*\(/g,
      severity: 'high', cvss: 8.8,
      message: 'eval() executes arbitrary code — severe security risk',
      recommendation: 'Replace with JSON.parse(), Function constructor, or restructure the logic.',
    },
    {
      name: 'Command Injection: exec/spawn with string concat',
      pattern: /(?:exec|execSync|spawn|spawnSync)\s*\(\s*[`"'][^)]*\$\{/gi,
      severity: 'critical', cvss: 9.8,
      message: 'Shell command built with template literal interpolation — command injection risk',
      recommendation: 'Use spawn with argument arrays, never shell: true with user input. Sanitize all inputs.',
    },
    // A05 - Security Misconfiguration
    {
      name: 'CORS Wildcard Origin',
      pattern: /(?:origin|Access-Control-Allow-Origin)\s*[=:]\s*['"]?\*/gi,
      severity: 'medium', cvss: 5.4,
      message: 'CORS allows all origins (*) — may expose API to cross-site requests',
      recommendation: 'Specify an explicit allowlist of origins instead of *.',
    },
    {
      name: 'Disabled SSL Verification',
      pattern: /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureRequestWarning/gi,
      severity: 'high', cvss: 7.4,
      message: 'SSL/TLS certificate verification is disabled — man-in-the-middle attack possible',
      recommendation: 'Never disable SSL verification in production. Fix the certificate instead.',
    },
    // A07 - Auth failures
    {
      name: 'Hardcoded Credentials',
      pattern: /(?:username|user|login)\s*[=:]\s*['"](?:admin|root|administrator|test|demo|guest)['"].*(?:password|pass|pwd)\s*[=:]\s*['"][^'"]{3,}['"]/gi,
      severity: 'critical', cvss: 9.8,
      message: 'Hardcoded credentials detected — default admin/test credentials in code',
      recommendation: 'Remove hardcoded credentials. Use environment variables and strong unique passwords.',
    },
    {
      name: 'JWT: Algorithm None',
      pattern: /algorithm\s*[=:]\s*['"]none['"]|alg\s*[=:]\s*['"]none['"]/gi,
      severity: 'critical', cvss: 9.1,
      message: 'JWT algorithm set to "none" disables signature verification',
      recommendation: 'Always verify JWT signatures. Use RS256 or ES256 for asymmetric verification.',
    },
    // A08 - Software integrity
    {
      name: 'Path Traversal',
      pattern: /(?:readFile|readFileSync|createReadStream|require)\s*\([^)]*(?:\.\.\/)|\.\.\//g,
      severity: 'high', cvss: 7.5,
      message: 'Path traversal sequence detected — may allow access to files outside intended directory',
      recommendation: 'Validate and sanitize file paths. Use path.resolve() and verify the result stays within the allowed base directory.',
    },
    // A10 - SSRF
    {
      name: 'SSRF Risk',
      pattern: /(?:fetch|axios|got|request|http\.get|https\.get)\s*\(\s*(?:req\.|request\.|params\.|query\.|body\.|user\.)/gi,
      severity: 'high', cvss: 8.6,
      message: 'HTTP request made to a URL derived from user input — Server-Side Request Forgery risk',
      recommendation: 'Validate the URL against an allowlist of permitted hosts. Block requests to internal addresses.',
    },
  ]

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase()
    const content = await readFileSafe(filePath)
    if (!content) continue
    const lines = content.split('\n')

    for (const rule of rules) {
      if (rule.extensions && !rule.extensions.includes(ext)) continue

      rule.pattern.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = rule.pattern.exec(content)) !== null) {
        if (rule.confirmPattern) {
          const lineIdx = content.slice(0, m.index).split('\n').length - 1
          const lineText = lines[lineIdx] ?? ''
          if (!rule.confirmPattern.test(lineText)) continue
        }

        const lineNum = content.slice(0, m.index).split('\n').length
        findings.push({
          severity: rule.severity,
          type: `OWASP: ${rule.name}`,
          file: filePath,
          line: lineNum,
          message: rule.message,
          recommendation: rule.recommendation,
          cvss: rule.cvss,
          match: m[0].slice(0, 60),
        })
      }
    }
  }

  const result = dedup(findings)
  await logger.info(`OWASP: ${result.length} findings`)
  return result
}

/**
 * Scans directories for generic injection patterns (OS, Template, Regex, Log).
 */
export async function scanInjections(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Injections: scanning ${files.length} files`)

  const findings: SecurityFinding[] = []

  const rules = [
    {
      name: 'OS Command Injection',
      pattern: /(?:exec|execSync|spawn|spawnSync)\s*\([^)]*(?:req\.|params\.|query\.|body\.|\$\{req|\$\{params|\$\{query|\$\{body)/gi,
      severity: 'critical' as const, cvss: 9.8,
      message: 'OS command constructed from HTTP request data — command injection risk',
      recommendation: 'Avoid exec with user input. Use spawn with an array of arguments and shell: false.',
    },
    {
      name: 'Template Injection (SSTI)',
      pattern: /(?:render|compile|template)\s*\([^)]*(?:req\.|params\.|query\.|body\.)/gi,
      severity: 'high' as const, cvss: 8.1,
      message: 'Template rendered with user-controlled data — possible SSTI',
      recommendation: 'Sanitize all inputs passed to template engines. Disable dangerous template features.',
    },
    {
      name: 'Regex Injection (ReDoS)',
      pattern: /new RegExp\s*\(\s*(?:req\.|params\.|query\.|body\.)/gi,
      severity: 'medium' as const, cvss: 5.9,
      message: 'User input used to construct a RegExp — ReDoS or injection risk',
      recommendation: 'Escape user input before using it in RegExp, or use a fixed pattern.',
    },
    {
      name: 'Log Injection',
      pattern: /(?:console\.log|logger\.|log\.info|log\.warn|log\.error)\s*\([^)]*(?:req\.|params\.|query\.|body\.)/gi,
      severity: 'low' as const, cvss: 3.7,
      message: 'User input written directly to logs — log injection / log forging risk',
      recommendation: 'Sanitize or escape user data before logging. Avoid logging raw request data.',
    },
  ]

  for (const filePath of files) {
    const content = await readFileSafe(filePath)
    if (!content) continue

    for (const rule of rules) {
      rule.pattern.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = rule.pattern.exec(content)) !== null) {
        const lineNum = content.slice(0, m.index).split('\n').length
        findings.push({
          severity: rule.severity,
          type: `Injection: ${rule.name}`,
          file: filePath,
          line: lineNum,
          message: rule.message,
          recommendation: rule.recommendation,
          cvss: rule.cvss,
          match: m[0].slice(0, 60),
        })
      }
    }
  }

  const result = dedup(findings)
  await logger.info(`Injections: ${result.length} findings`)
  return result
}

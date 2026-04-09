/**
 * Security Analyzer — Phase 1 rewrite
 *
 * Real file-based static analysis:
 *   - Secrets: regex patterns + Shannon entropy for high-randomness strings
 *   - OWASP Top 10: context-aware pattern matching per language
 *   - Dependencies: reads package.json/Cargo.toml/requirements.txt, checks known CVE list
 *   - Headers: scans Express/Fastify/Koa/Next/Nuxt config files for missing security headers
 *   - Injections: SQL, command, path traversal, SSRF patterns
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import { Logger } from './logger/index.js'

// ─── Unified finding type ─────────────────────────────────────────────────────

export interface SecurityFinding {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
  type: string
  file?: string
  line?: number
  message: string
  recommendation: string
  cvss?: number
  /** Raw matched text (truncated) — used for dedup */
  match?: string
}

// ─── File extensions to scan ──────────────────────────────────────────────────

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx',
  '.py', '.rb', '.go', '.rs', '.java', '.php',
  '.env', '.env.local', '.env.development', '.env.production',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.conf',
  '.sh', '.bash', '.zsh',
])

const MAX_FILE_SIZE = 500 * 1024  // skip files > 500 KB

// ─── File walker ──────────────────────────────────────────────────────────────

async function walkDir(dir: string, found: string[] = []): Promise<string[]> {
  let entries: import('fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return found
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const skip = ['node_modules', '.git', 'dist', 'build', '.next', '.nuxt',
                    'coverage', '__pycache__', 'target', 'vendor']
      if (!skip.includes(entry.name)) await walkDir(full, found)
    } else if (entry.isFile() && CODE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      found.push(full)
    }
  }
  return found
}

async function readFileSafe(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath)
    if (stat.size > MAX_FILE_SIZE) return null
    return await fs.readFile(filePath, 'utf-8')
  } catch {
    return null
  }
}

// ─── Shannon entropy — flags high-randomness strings (tokens, keys) ──────────

function shannonEntropy(s: string): number {
  const freq: Record<string, number> = {}
  for (const c of s) freq[c] = (freq[c] ?? 0) + 1
  let entropy = 0
  for (const count of Object.values(freq)) {
    const p = count / s.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/** True if the string looks like a real high-entropy secret (not a placeholder) */
function isHighEntropy(value: string): boolean {
  if (value.length < 16) return false
  const entropy = shannonEntropy(value)
  // Typical real tokens: entropy > 3.5 (base64/hex)
  // Placeholders like "your-api-key-here": entropy < 3.2
  return entropy > 3.5
}

// ─── Dedup helper ─────────────────────────────────────────────────────────────

function dedup(findings: SecurityFinding[]): SecurityFinding[] {
  const seen = new Set<string>()
  return findings.filter(f => {
    const key = `${f.type}|${f.file ?? ''}|${f.line ?? 0}|${f.match ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ─── Main class ───────────────────────────────────────────────────────────────

export class SecurityAnalyzer {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  // ── Secrets scanning ────────────────────────────────────────────────────────

  async scanSecrets(dirs: string[]): Promise<SecurityFinding[]> {
    const files = await this.collectFiles(dirs)
    await this.logger.info(`Secrets: scanning ${files.length} files`)

    const findings: SecurityFinding[] = []

    // Pattern rules — each has optional entropy check
    const rules: Array<{
      name: string
      pattern: RegExp
      severity: SecurityFinding['severity']
      cvss: number
      captureGroup?: number  // which group holds the secret value for entropy check
      alwaysFlag?: boolean   // skip entropy check (e.g. AWS key format is always real)
    }> = [
      {
        name: 'AWS Access Key',
        pattern: /\b(AKIA[0-9A-Z]{16})\b/g,
        severity: 'critical', cvss: 9.8,
        alwaysFlag: true,
      },
      {
        name: 'AWS Secret Key',
        pattern: /aws[_-]?secret[_-]?(?:access[_-]?)?key\s*[=:]\s*['"]?([A-Za-z0-9/+=]{40})['"]?/gi,
        severity: 'critical', cvss: 9.8,
        captureGroup: 1,
      },
      {
        name: 'Private Key (PEM)',
        pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
        severity: 'critical', cvss: 9.5,
        alwaysFlag: true,
      },
      {
        name: 'Anthropic API Key',
        pattern: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g,
        severity: 'critical', cvss: 9.0,
        alwaysFlag: true,
      },
      {
        name: 'OpenAI API Key',
        pattern: /\b(sk-[A-Za-z0-9]{20,})\b/g,
        severity: 'critical', cvss: 9.0,
        alwaysFlag: true,
      },
      {
        name: 'Google API Key',
        pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/g,
        severity: 'high', cvss: 8.5,
        alwaysFlag: true,
      },
      {
        name: 'GitHub Token',
        pattern: /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})\b/g,
        severity: 'high', cvss: 8.0,
        alwaysFlag: true,
      },
      {
        name: 'Generic API Key',
        pattern: /(?:api[_-]?key|apikey|api[_-]?token)\s*[=:]\s*['"]([A-Za-z0-9_\-]{20,})['"]?/gi,
        severity: 'high', cvss: 7.5,
        captureGroup: 1,
      },
      {
        name: 'Database Password',
        pattern: /(?:password|passwd|db[_-]?pass)\s*[=:]\s*['"]([^'"]{8,})['"]?/gi,
        severity: 'high', cvss: 7.5,
        captureGroup: 1,
      },
      {
        name: 'Database Connection String',
        pattern: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:]+:([^@\s]+)@/gi,
        severity: 'critical', cvss: 9.0,
        captureGroup: 1,
      },
      {
        name: 'JWT Token (hardcoded)',
        pattern: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
        severity: 'medium', cvss: 6.0,
        alwaysFlag: true,
      },
      {
        name: 'Slack Token',
        pattern: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
        severity: 'high', cvss: 7.5,
        alwaysFlag: true,
      },
      {
        name: 'Stripe Secret Key',
        pattern: /\b(sk_live_[A-Za-z0-9]{24,})\b/g,
        severity: 'critical', cvss: 9.5,
        alwaysFlag: true,
      },
    ]

    for (const filePath of files) {
      // Skip test fixture files
      if (/\.(test|spec)\.[tj]s$/.test(filePath)) continue

      const content = await readFileSafe(filePath)
      if (!content) continue
      const lines = content.split('\n')

      for (const rule of rules) {
        rule.pattern.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = rule.pattern.exec(content)) !== null) {
          const secretValue = rule.captureGroup ? (m[rule.captureGroup] ?? '') : m[0]

          // Entropy check for patterns without alwaysFlag
          if (!rule.alwaysFlag && !isHighEntropy(secretValue)) continue

          // Skip obvious placeholders
          if (/your[-_]?|example|placeholder|xxx|changeme|replace/i.test(secretValue)) continue

          // Find line number
          const before = content.slice(0, m.index)
          const lineNum = before.split('\n').length

          findings.push({
            severity: rule.severity,
            type: `Secret: ${rule.name}`,
            file: filePath,
            line: lineNum,
            message: `${rule.name} found in source file`,
            recommendation: `Remove from source. Use environment variables or a secrets manager. Rotate immediately if already committed.`,
            cvss: rule.cvss,
            match: secretValue.slice(0, 8) + '…',
          })
        }
      }
    }

    const result = dedup(findings)
    await this.logger.info(`Secrets: ${result.length} findings`)
    return result
  }

  // ── OWASP Top 10 ────────────────────────────────────────────────────────────

  async scanOWASP(dirs: string[]): Promise<SecurityFinding[]> {
    const files = await this.collectFiles(dirs)
    await this.logger.info(`OWASP: scanning ${files.length} files`)

    const findings: SecurityFinding[] = []

    type OWASPRule = {
      name: string
      pattern: RegExp
      severity: SecurityFinding['severity']
      cvss: number
      message: string
      recommendation: string
      /** Optional: only flag if a second confirming pattern is also present on the same line */
      confirmPattern?: RegExp
      /** Extensions this rule applies to (undefined = all) */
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
      // A06 - Vulnerable Components (handled separately in scanDependencies)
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
    await this.logger.info(`OWASP: ${result.length} findings`)
    return result
  }

  // ── Dependency CVE check ─────────────────────────────────────────────────────

  async scanDependencies(): Promise<SecurityFinding[]> {
    await this.logger.info('Dependencies: scanning package manifests')
    const findings: SecurityFinding[] = []

    // ── npm / package.json ───────────────────────────────────────────────────
    const packageJsonPath = path.join(process.cwd(), 'package.json')
    let installedDeps: Record<string, string> = {}

    try {
      const raw = await fs.readFile(packageJsonPath, 'utf-8')
      const pkg = JSON.parse(raw)
      installedDeps = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
      }
    } catch { /* no package.json */ }

    // Known CVE list — (name, affected versions prefix, CVE, severity, cvss, message, fix)
    type CveEntry = {
      name: string
      affectedPrefix: string   // semver prefix — e.g. "<4.17.21" encoded as "4.17.1" to "4.17.20"
      maxAffected: string      // version <= this is affected
      cve: string
      severity: SecurityFinding['severity']
      cvss: number
      message: string
      fix: string
    }

    const CVE_DB: CveEntry[] = [
      {
        name: 'lodash', maxAffected: '4.17.20', cve: 'CVE-2021-23337',
        affectedPrefix: '4.', severity: 'high', cvss: 7.2,
        message: 'lodash ≤4.17.20: prototype pollution via _.template and _.set',
        fix: 'Upgrade to lodash ≥4.17.21',
      },
      {
        name: 'minimist', maxAffected: '1.2.5', cve: 'CVE-2021-44906',
        affectedPrefix: '1.', severity: 'critical', cvss: 9.8,
        message: 'minimist ≤1.2.5: prototype pollution allows arbitrary code execution',
        fix: 'Upgrade to minimist ≥1.2.6',
      },
      {
        name: 'ua-parser-js', maxAffected: '0.7.28', cve: 'CVE-2021-27292',
        affectedPrefix: '0.', severity: 'high', cvss: 7.5,
        message: 'ua-parser-js ≤0.7.28: supply chain attack — malicious npm package published',
        fix: 'Upgrade to ua-parser-js ≥0.7.29',
      },
      {
        name: 'node-fetch', maxAffected: '2.6.6', cve: 'CVE-2022-0235',
        affectedPrefix: '2.', severity: 'high', cvss: 8.8,
        message: 'node-fetch ≤2.6.6: exposure of sensitive information to an unauthorized actor',
        fix: 'Upgrade to node-fetch ≥2.6.7 or ≥3.1.1',
      },
      {
        name: 'follow-redirects', maxAffected: '1.14.7', cve: 'CVE-2022-0536',
        affectedPrefix: '1.', severity: 'medium', cvss: 6.5,
        message: 'follow-redirects ≤1.14.7: exposure of sensitive information via Authorization header',
        fix: 'Upgrade to follow-redirects ≥1.14.8',
      },
      {
        name: 'axios', maxAffected: '0.21.1', cve: 'CVE-2021-3749',
        affectedPrefix: '0.', severity: 'high', cvss: 7.5,
        message: 'axios ≤0.21.1: server-side request forgery (SSRF) via crafted URLs',
        fix: 'Upgrade to axios ≥0.21.2',
      },
      {
        name: 'jsonwebtoken', maxAffected: '8.5.1', cve: 'CVE-2022-23539',
        affectedPrefix: '8.', severity: 'high', cvss: 7.6,
        message: 'jsonwebtoken ≤8.5.1: algorithm confusion — allows JWT forgery',
        fix: 'Upgrade to jsonwebtoken ≥9.0.0',
      },
      {
        name: 'express', maxAffected: '4.17.2', cve: 'CVE-2022-24999',
        affectedPrefix: '4.', severity: 'high', cvss: 7.5,
        message: 'express ≤4.17.2: open redirect via malformed URLs (via qs prototype pollution)',
        fix: 'Upgrade to express ≥4.18.0',
      },
      {
        name: 'marked', maxAffected: '4.0.9', cve: 'CVE-2022-21681',
        affectedPrefix: '4.', severity: 'high', cvss: 7.5,
        message: 'marked ≤4.0.9: ReDoS via malformed link labels',
        fix: 'Upgrade to marked ≥4.0.10',
      },
      {
        name: 'tar', maxAffected: '6.1.10', cve: 'CVE-2021-37713',
        affectedPrefix: '6.', severity: 'high', cvss: 8.6,
        message: 'tar ≤6.1.10: arbitrary file creation via crafted tar archive (path traversal)',
        fix: 'Upgrade to tar ≥6.1.11',
      },
    ]

    for (const [depName, depVersion] of Object.entries(installedDeps)) {
      const version = depVersion.replace(/^[^0-9]*/, '') // strip ^, ~, etc.
      const entry = CVE_DB.find(e => e.name === depName && e.affectedPrefix && version.startsWith(e.affectedPrefix))
      if (!entry) continue

      // Simple semver comparison: only flag if version <= maxAffected
      if (semverLte(version, entry.maxAffected)) {
        findings.push({
          severity: entry.severity,
          type: `CVE: ${entry.cve}`,
          file: 'package.json',
          message: entry.message,
          recommendation: entry.fix,
          cvss: entry.cvss,
        })
      }
    }

    // ── npm audit integration ────────────────────────────────────────────────
    // If npm audit --json is available, also surface its findings
    try {
      const { execSync } = await import('child_process')
      const auditOutput = execSync('npm audit --json 2>/dev/null', {
        cwd: process.cwd(),
        timeout: 15000,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const audit = JSON.parse(auditOutput)
      const vulnerabilities = audit.vulnerabilities ?? audit.advisories ?? {}

      for (const [, vuln] of Object.entries(vulnerabilities as Record<string, any>)) {
        const severity = vuln.severity as SecurityFinding['severity']
        if (!['critical', 'high', 'medium', 'low'].includes(severity)) continue

        // Avoid duplicates with our static list
        const alreadyFound = findings.some(f => f.type.includes(vuln.name ?? ''))
        if (alreadyFound) continue

        findings.push({
          severity,
          type: `npm audit: ${vuln.name ?? 'Unknown'}`,
          file: 'package.json',
          message: vuln.title ?? vuln.overview ?? `Vulnerability in ${vuln.name}`,
          recommendation: vuln.recommendation ?? 'Run npm audit fix',
          cvss: vuln.cvss?.score,
        })
      }
    } catch { /* npm audit not available or no vulnerabilities */ }

    await this.logger.info(`Dependencies: ${findings.length} findings`)
    return findings
  }

  // ── Security header check ─────────────────────────────────────────────────

  async scanHeaders(): Promise<SecurityFinding[]> {
    await this.logger.info('Headers: scanning server configuration files')
    const findings: SecurityFinding[] = []

    // Collect all JS/TS files that might configure HTTP servers
    const dirs = [process.cwd()]
    const files = await this.collectFiles(dirs)
    const serverFiles = files.filter(f => {
      const base = path.basename(f).toLowerCase()
      return base.includes('server') || base.includes('app') || base.includes('main') ||
             base.includes('index') || base.includes('middleware') || base.includes('route')
    })

    type HeaderRule = {
      header: string
      pattern: RegExp           // pattern that shows the header IS set
      missingPattern: RegExp    // if this matches but header pattern doesn't — flag it
      severity: SecurityFinding['severity']
      cvss: number
      message: string
      recommendation: string
    }

    // Detect server frameworks and check header patterns
    const frameworkPatterns = [
      /express\s*\(\)|fastify\s*\(\)|new Koa\s*\(\)|createServer\s*\(/,
      /from ['"]express['"]|require\(['"]express['"]\)/,
      /from ['"]fastify['"]|require\(['"]fastify['"]\)/,
    ]

    // Security headers that should be present
    const REQUIRED_HEADERS = [
      {
        header: 'X-Content-Type-Options',
        keyword: 'nosniff',
        severity: 'medium' as const, cvss: 4.3,
        message: 'Missing X-Content-Type-Options: nosniff header — browsers may MIME-sniff responses',
        recommendation: "Set response header: res.setHeader('X-Content-Type-Options', 'nosniff')",
      },
      {
        header: 'X-Frame-Options',
        keyword: 'SAMEORIGIN|DENY',
        severity: 'medium' as const, cvss: 4.3,
        message: 'Missing X-Frame-Options header — site may be vulnerable to clickjacking',
        recommendation: "Set response header: res.setHeader('X-Frame-Options', 'SAMEORIGIN')",
      },
      {
        header: 'Strict-Transport-Security',
        keyword: 'max-age',
        severity: 'high' as const, cvss: 6.5,
        message: 'Missing Strict-Transport-Security (HSTS) header — users may be downgraded to HTTP',
        recommendation: "Set: res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')",
      },
      {
        header: 'Content-Security-Policy',
        keyword: 'default-src|script-src|content-security-policy',
        severity: 'high' as const, cvss: 6.1,
        message: 'Missing Content-Security-Policy header — XSS attacks have no defense-in-depth',
        recommendation: "Define a CSP appropriate for your app. Start with: default-src 'self'",
      },
      {
        header: 'X-Powered-By removal',
        keyword: 'disable.*x-powered-by|removeHeader.*x-powered-by|helmet',
        severity: 'low' as const, cvss: 2.6,
        message: 'X-Powered-By header not explicitly removed — reveals server technology stack',
        recommendation: "app.disable('x-powered-by') or use helmet()",
      },
    ]

    for (const filePath of serverFiles) {
      const content = await readFileSafe(filePath)
      if (!content) continue

      // Only check files that look like Express/Fastify/Koa apps
      const isServerFile = frameworkPatterns.some(p => p.test(content))
      // Also check helmet presence (means headers are handled)
      const hasHelmet = /require\(['"]helmet['"]\)|from ['"]helmet['"]/i.test(content)
      if (hasHelmet) continue  // helmet handles all headers — no findings

      if (!isServerFile) continue

      for (const rule of REQUIRED_HEADERS) {
        const keywordRe = new RegExp(rule.keyword, 'i')
        const headerRe = new RegExp(rule.header.replace(/-/g, '[_-]'), 'i')

        // Header is set — no finding
        if (keywordRe.test(content) || headerRe.test(content)) continue

        findings.push({
          severity: rule.severity,
          type: `Header: ${rule.header}`,
          file: filePath,
          message: rule.message,
          recommendation: rule.recommendation,
          cvss: rule.cvss,
        })
      }
    }

    // Also check Next.js / Nuxt config
    const nextConfig = await readFileSafe(path.join(process.cwd(), 'next.config.js'))
      ?? await readFileSafe(path.join(process.cwd(), 'next.config.ts'))
      ?? await readFileSafe(path.join(process.cwd(), 'next.config.mjs'))

    if (nextConfig && !/headers\s*\(\s*\)/.test(nextConfig)) {
      findings.push({
        severity: 'medium',
        type: 'Header: Next.js security headers',
        file: 'next.config.js',
        message: 'Next.js config does not define custom security headers',
        recommendation: 'Add a headers() async function to next.config.js with X-Frame-Options, CSP, and HSTS.',
        cvss: 5.0,
      })
    }

    await this.logger.info(`Headers: ${findings.length} findings`)
    return dedup(findings)
  }

  // ── Injection patterns (separate check) ───────────────────────────────────

  async scanInjections(dirs: string[]): Promise<SecurityFinding[]> {
    const files = await this.collectFiles(dirs)
    await this.logger.info(`Injections: scanning ${files.length} files`)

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
    await this.logger.info(`Injections: ${result.length} findings`)
    return result
  }

  // ── Full audit ──────────────────────────────────────────────────────────────

  async runFullAudit(dirs: string[]): Promise<SecurityFinding[]> {
    await this.logger.info('Security: running full audit')
    const [secrets, owasp, deps, headers, injections] = await Promise.all([
      this.scanSecrets(dirs),
      this.scanOWASP(dirs),
      this.scanDependencies(),
      this.scanHeaders(),
      this.scanInjections(dirs),
    ])

    const all = dedup([...secrets, ...owasp, ...deps, ...headers, ...injections])
    const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
    all.sort((a, b) => order[a.severity] - order[b.severity])

    await this.logger.info(
      `Security audit complete: ${all.length} findings ` +
      `(${all.filter(f => f.severity === 'critical').length} critical, ` +
      `${all.filter(f => f.severity === 'high').length} high)`
    )
    return all
  }

  // ── Internal: collect files from dirs ──────────────────────────────────────

  private async collectFiles(dirs: string[]): Promise<string[]> {
    const all: string[] = []
    for (const dir of dirs) {
      try {
        // dirs may be file paths passed directly
        const stat = await fs.stat(dir)
        if (stat.isFile()) {
          all.push(dir)
        } else {
          await walkDir(dir, all)
        }
      } catch { /* skip inaccessible */ }
    }
    return all
  }
}

// ─── Simple semver ≤ comparison ───────────────────────────────────────────────

function semverLte(a: string, b: string): boolean {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return true
    if (na > nb) return false
  }
  return true  // equal
}

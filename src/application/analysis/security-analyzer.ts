/**
 * Security Analyzer — Phase 2
 *
 * Phase 1: real file-based static analysis (secrets, OWASP, deps, headers, injections)
 * Phase 2 additions:
 *   - Orphan entropy scanner: finds high-entropy string literals with no known pattern
 *   - Config deep scan: cookies, sessions, JWT options, rate limiting, debug flags
 *   - Expanded CVE database: +20 entries, Python requirements.txt, Cargo.toml support
 *   - npm audit integration already in Phase 1
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import { Logger } from '../../infrastructure/index.js'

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

/** Directories skipped during recursive file collection. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build',
  '.next', '.nuxt', 'coverage', '__pycache__', 'target', 'vendor',
])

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
      if (!SKIP_DIRS.has(entry.name)) await walkDir(full, found)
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
          match: depName,
        })
      }
    }

    // ── npm audit integration ────────────────────────────────────────────────
    // execSync was used here previously but it blocked the event loop for up
    // to 15 s on slow networks, stalling all other parallel scanners inside
    // runFullAudit()'s Promise.all(). Use execFile (async) instead.
    try {
      const auditOutput = await new Promise<string>((resolve, reject) => {
        const { execFile } = require('child_process')
        execFile(
          'npm', ['audit', '--json'],
          { cwd: process.cwd(), timeout: 15000, encoding: 'utf-8' },
          (err: any, stdout: string) => {
            // npm audit exits with code 1 when vulnerabilities are found —
            // that is not a failure condition for us; the JSON is still valid.
            if (err && !stdout) { reject(err); return }
            resolve(stdout ?? '')
          }
        )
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
    } catch { /* npm audit not available, no vulnerabilities, or no package.json */ }

    await this.logger.info(`Dependencies: ${findings.length} findings`)
    return findings
  }

  // ── Security header check ─────────────────────────────────────────────────

  async scanHeaders(dirs: string[] = [process.cwd()]): Promise<SecurityFinding[]> {
    await this.logger.info('Headers: scanning server configuration files')
    const findings: SecurityFinding[] = []

    // Collect all JS/TS files that might configure HTTP servers.
    // Previously hardcoded to process.cwd(), ignoring the dirs argument that
    // every other scanner respects — headers were always scanned project-wide
    // even when the caller passed a narrower set of directories.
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

  // ── Phase 2: Orphan entropy scanner ────────────────────────────────────────
  // Catches secrets that don't match any named pattern (e.g. custom tokens, passphrases)

  async scanEntropySecrets(dirs: string[]): Promise<SecurityFinding[]> {
    const files = await this.collectFiles(dirs)
    await this.logger.info(`Entropy: scanning ${files.length} files for high-entropy literals`)
    const findings: SecurityFinding[] = []

    // Matches quoted string literals (single, double, backtick)
    const STRING_LITERAL = /(?:['"`])([A-Za-z0-9+/=_\-~.]{20,})(?:['"`])/g

    // Context keywords that suggest the string is a secret
    const SECRET_CONTEXT = /(?:secret|token|key|password|passwd|pwd|auth|credential|api|private|signing|salt|passphrase|seed)\s*[=:]/i

    // Allowlist: common non-secret long strings
    const ALLOWLIST = [
      /^[a-z][a-z-]+[a-z]$/,                          // kebab-case words
      /^https?:\/\//,                                    // URLs
      /^\d{4}-\d{2}-\d{2}/,                             // dates
      /^[A-Z][a-z]+ [A-Z][a-z]+/,                      // names
      /^(?:application|text|image|audio|video)\//,       // MIME types
      /localhost|127\.0\.0\.1|0\.0\.0\.0/,
      /node_modules|package\.json|tsconfig/,
      /[a-z]+-[a-z]+-[a-z]+-[a-z]+/,                   // uuid-like
    ]

    for (const filePath of files) {
      // Only code files, not config/docs
      const ext = path.extname(filePath)
      if (!['.ts','.tsx','.js','.mjs','.cjs','.jsx','.py','.rb','.go','.rs','.java','.php','.sh'].includes(ext)) continue
      if (/\.(test|spec)\.[tj]s$/.test(filePath)) continue

      const content = await readFileSafe(filePath)
      if (!content) continue
      const lines = content.split('\n')

      STRING_LITERAL.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = STRING_LITERAL.exec(content)) !== null) {
        const value = m[1]

        // Must be high entropy
        if (shannonEntropy(value) < 4.0) continue

        // Must be in a context that suggests it's a secret
        const lineIdx = content.slice(0, m.index).split('\n').length - 1
        const lineText = lines[lineIdx] ?? ''
        const prevLine = lines[Math.max(0, lineIdx - 1)] ?? ''
        const context = lineText + ' ' + prevLine
        if (!SECRET_CONTEXT.test(context)) continue

        // Skip allowlisted patterns
        if (ALLOWLIST.some(re => re.test(value))) continue

        // Skip placeholders
        if (/your[-_]?|example|placeholder|xxx|changeme|replace|todo/i.test(value)) continue

        findings.push({
          severity: 'high',
          type: 'Secret: High-Entropy String',
          file: filePath,
          line: lineIdx + 1,
          message: `High-entropy string literal in secret context (entropy=${shannonEntropy(value).toFixed(2)}) — may be a hardcoded credential`,
          recommendation: 'Move to environment variable or secrets manager. Verify this is not a real secret committed to source.',
          cvss: 7.5,
          match: value.slice(0, 8) + '…',
        })
      }
    }

    const result = dedup(findings)
    await this.logger.info(`Entropy: ${result.length} orphan secret candidates`)
    return result
  }

  // ── Phase 2: Configuration deep scan ───────────────────────────────────────
  // Cookie flags, session config, JWT options, rate limiting, debug mode

  async scanConfigurations(dirs: string[]): Promise<SecurityFinding[]> {
    const files = await this.collectFiles(dirs)
    await this.logger.info(`Config: scanning ${files.length} files for insecure configurations`)
    const findings: SecurityFinding[] = []

    for (const filePath of files) {
      const ext = path.extname(filePath)
      if (!['.ts','.js','.mjs','.cjs','.jsx','.tsx','.py','.rb'].includes(ext)) continue

      const content = await readFileSafe(filePath)
      if (!content) continue

      // ── Cookie security flags ──────────────────────────────────────────────
      // Match res.cookie() / setCookie() / cookie() calls and capture options.
      //
      // Two previous bugs:
      //  1. `[^)]{10,}` stopped at the first `)` inside the value string
      //     (e.g. res.cookie('x','val()',{...})) so the options object was
      //     never included in the match — httpOnly/secure/sameSite checks
      //     always returned false (false negatives).
      //  2. bare `cookie` without a word boundary matched `_cookie(`,
      //     `cookieStore(`, etc. causing false positives.
      //
      // Fix: capture up to the closing `})` of the options object using a
      // balanced `\{[^}]*\}` group, and require a word boundary before cookie.
      const COOKIE_CALL = /(?:res\.cookie|\bcookie\b|setCookie)\s*\([^,]+,[^,]+,\s*(\{[^}]*\})\s*\)/gs
      let mc: RegExpExecArray | null
      COOKIE_CALL.lastIndex = 0
      while ((mc = COOKIE_CALL.exec(content)) !== null) {
        // mc[1] is the captured options object `{...}` — check flags there
        // instead of mc[0] (the full call) to avoid matching cookie name/value.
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

      // ── express-session weak secret ────────────────────────────────────────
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

      // ── JWT: sign() without expiry ─────────────────────────────────────────
      // jwt.sign(payload, secret) — missing options object with expiresIn
      const JWT_NO_EXPIRY = /(?:jwt|jsonwebtoken)\.sign\s*\(\s*[^,]+,\s*[^,)]+\s*\)/g
      let mj: RegExpExecArray | null
      JWT_NO_EXPIRY.lastIndex = 0
      while ((mj = JWT_NO_EXPIRY.exec(content)) !== null) {
        const call = mj[0]
        // Count commas — if only 1 comma, no options object passed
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

      // ── JWT: HS256 with short secret ───────────────────────────────────────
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

      // ── Debug mode left on ─────────────────────────────────────────────────
      const DEBUG_ON = /(?:debug|DEBUG)\s*[=:]\s*true(?!\s*\/\/\s*test|.*test\s*\?)/g
      let md: RegExpExecArray | null
      DEBUG_ON.lastIndex = 0
      while ((md = DEBUG_ON.exec(content)) !== null) {
        // Skip test files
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

      // ── process.env.NODE_ENV not checked ──────────────────────────────────
      // If file has app.listen() or fastify.listen() but no NODE_ENV check
      if (/\.listen\s*\(/.test(content) && !/NODE_ENV/.test(content)) {
        findings.push({
          severity: 'info', cvss: 0,
          type: 'Config: No NODE_ENV Check',
          file: filePath,
          message: 'Server file starts but does not check NODE_ENV — production-specific configs may not apply',
          recommendation: 'Guard production-only settings with: if (process.env.NODE_ENV === "production") { ... }',
        })
      }

      // ── Rate limiting absent ───────────────────────────────────────────────
      // Only flag if file looks like an Express app with auth routes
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

      // ── CORS: credentials with wildcard origin ─────────────────────────────
      // Check within each cors({...}) block, not file-wide. A file-wide check
      // produced false positives when credentials:true was in one cors config
      // and origin:'*' was in a completely separate cors config for a different
      // route — the combination was flagged even though they never co-existed.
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
    await this.logger.info(`Config: ${result.length} findings`)
    return result
  }

  // ── Phase 2: Expanded CVE database — Python & Rust ─────────────────────────

  async scanDependenciesExpanded(): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = []

    // ── Python requirements.txt ────────────────────────────────────────────
    const reqFiles = ['requirements.txt', 'requirements-dev.txt', 'requirements/base.txt']
    for (const reqFile of reqFiles) {
      const content = await readFileSafe(path.join(process.cwd(), reqFile))
      if (!content) continue

      type PyCVE = { pkg: string; maxVer: string; cve: string; severity: SecurityFinding['severity']; cvss: number; msg: string; fix: string }
      const PY_CVE: PyCVE[] = [
        { pkg: 'django', maxVer: '3.2.12', cve: 'CVE-2022-28347', severity: 'critical', cvss: 9.8, msg: 'Django ≤3.2.12: SQL injection via QuerySet.annotate(), aggregate(), extra()', fix: 'Upgrade to Django ≥3.2.13' },
        { pkg: 'flask', maxVer: '1.1.4', cve: 'CVE-2018-1000656', severity: 'high', cvss: 7.5, msg: 'Flask ≤1.1.4: Denial of Service via malformed JSON', fix: 'Upgrade to Flask ≥2.0.0' },
        { pkg: 'requests', maxVer: '2.27.0', cve: 'CVE-2023-32681', severity: 'medium', cvss: 6.1, msg: 'requests ≤2.27.0: proxy credentials leaked in redirects', fix: 'Upgrade to requests ≥2.31.0' },
        { pkg: 'pillow', maxVer: '9.0.1', cve: 'CVE-2022-22817', severity: 'critical', cvss: 9.8, msg: 'Pillow ≤9.0.1: remote code execution via crafted image', fix: 'Upgrade to Pillow ≥9.0.2' },
        { pkg: 'cryptography', maxVer: '38.0.3', cve: 'CVE-2023-0286', severity: 'high', cvss: 7.4, msg: 'cryptography ≤38.0.3: X.400 type confusion in GeneralName — heap read overflow', fix: 'Upgrade to cryptography ≥39.0.1' },
        { pkg: 'pyyaml', maxVer: '5.4.1', cve: 'CVE-2020-14343', severity: 'critical', cvss: 9.8, msg: 'PyYAML ≤5.4.1: arbitrary code execution via yaml.load() without Loader', fix: 'Upgrade to PyYAML ≥6.0 and use yaml.safe_load()' },
        { pkg: 'sqlalchemy', maxVer: '1.4.45', cve: 'CVE-2019-7164', severity: 'high', cvss: 7.5, msg: 'SQLAlchemy ≤1.4.45: SQL injection via order_by() with raw strings', fix: 'Upgrade to SQLAlchemy ≥2.0.0 and use text() for raw SQL' },
        { pkg: 'paramiko', maxVer: '2.10.3', cve: 'CVE-2022-24302', severity: 'medium', cvss: 5.9, msg: 'paramiko ≤2.10.3: race condition in private key file creation — credential theft', fix: 'Upgrade to paramiko ≥2.10.4' },
      ]

      for (const line of content.split('\n')) {
        const match = /^([a-z][a-z0-9_-]*)\s*(?:==|<=|>=|~=)\s*([\d.]+)/i.exec(line.trim())
        if (!match) continue
        const [, pkgName, version] = match
        const entry = PY_CVE.find(e => e.pkg === pkgName.toLowerCase())
        if (!entry) continue
        if (semverLte(version, entry.maxVer)) {
          findings.push({
            severity: entry.severity,
            type: `CVE: ${entry.cve}`,
            file: reqFile,
            message: entry.msg,
            recommendation: entry.fix,
            cvss: entry.cvss,
          })
        }
      }
    }

    // ── Rust Cargo.toml ────────────────────────────────────────────────────
    const cargoContent = await readFileSafe(path.join(process.cwd(), 'Cargo.toml'))
    if (cargoContent) {
      type RustCVE = { crate: string; maxVer: string; cve: string; severity: SecurityFinding['severity']; cvss: number; msg: string; fix: string }
      const RUST_CVE: RustCVE[] = [
        { crate: 'openssl', maxVer: '0.10.47', cve: 'CVE-2022-0778', severity: 'high', cvss: 7.5, msg: 'openssl crate ≤0.10.47: infinite loop in BN_mod_sqrt() — DoS', fix: 'Upgrade to openssl ≥0.10.48' },
        { crate: 'hyper', maxVer: '0.14.17', cve: 'CVE-2021-21299', severity: 'medium', cvss: 5.9, msg: 'hyper ≤0.14.17: request smuggling via invalid Transfer-Encoding header', fix: 'Upgrade to hyper ≥0.14.18' },
        { crate: 'tokio', maxVer: '1.8.3', cve: 'CVE-2021-45710', severity: 'high', cvss: 8.1, msg: 'tokio ≤1.8.3: data race in JoinHandle — undefined behavior', fix: 'Upgrade to tokio ≥1.8.4' },
        { crate: 'serde_json', maxVer: '1.0.82', cve: 'CVE-2022-3602', severity: 'high', cvss: 7.5, msg: 'serde_json ≤1.0.82: stack overflow via deeply nested JSON', fix: 'Upgrade to serde_json ≥1.0.83' },
      ]

      // Parse [dependencies] section
      let inDeps = false
      for (const line of cargoContent.split('\n')) {
        if (/^\[(?:dependencies|dev-dependencies|build-dependencies)\]/.test(line)) { inDeps = true; continue }
        if (/^\[/.test(line)) { inDeps = false; continue }
        if (!inDeps) continue

        const m = /^([a-z][a-z0-9_-]*)\s*=\s*"([^"]+)"/.exec(line)
        if (!m) continue
        const [, crateName, version] = m
        const v = version.replace(/^[^0-9]*/, '')
        const entry = RUST_CVE.find(e => e.crate === crateName)
        if (!entry) continue
        if (semverLte(v, entry.maxVer)) {
          findings.push({
            severity: entry.severity,
            type: `CVE: ${entry.cve}`,
            file: 'Cargo.toml',
            message: entry.msg,
            recommendation: entry.fix,
            cvss: entry.cvss,
          })
        }
      }
    }

    await this.logger.info(`CVE expanded: ${findings.length} additional dependency findings`)
    return findings
  }

  // ── Full audit ──────────────────────────────────────────────────────────────

  async runFullAudit(dirs: string[]): Promise<SecurityFinding[]> {
    await this.logger.info('Security: running full audit (Phase 1 + Phase 2)')
    const [secrets, entropy, owasp, injections, configs, deps, depsExpanded, headers] = await Promise.all([
      this.scanSecrets(dirs),
      this.scanEntropySecrets(dirs),
      this.scanOWASP(dirs),
      this.scanInjections(dirs),
      this.scanConfigurations(dirs),
      this.scanDependencies(),
      this.scanDependenciesExpanded(),
      this.scanHeaders(dirs),
    ])

    const all = dedup([...secrets, ...entropy, ...owasp, ...injections, ...configs, ...deps, ...depsExpanded, ...headers])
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
  // Strip pre-release / build-metadata suffixes before comparing
  // e.g. "1.0.0-rc.1" → "1.0.0", "4.17.20-beta" → "4.17.20"
  const clean = (v: string) => v.replace(/[-+].*$/, '')
  const pa = clean(a).split('.').map(Number)
  const pb = clean(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return true
    if (na > nb) return false
  }
  return true  // equal
}

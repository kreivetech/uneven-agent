import { SecurityPolicy } from '../interfaces/data-security.js'

export const CONNECT_TIMEOUT_MS = 5000
export const HTTP_TIMEOUT_MS = 10000

/**
 * Default security policy used across the application to detect 
 * and redact sensitive information during analysis.
 */
export const DEFAULT_POLICY: SecurityPolicy = {
  maxRowsPerAnalysis: 1000,
  maxAnalysisDurationMs: 30000,
  
  // Sensitive column name patterns (case-insensitive fuzzy match)
  blockedColumns: [
    'password', 'passwd', 'secret', 'token', 'key', 'hash', 'salt',
    'credit_card', 'cc_number', 'cvv', 'ssn', 'social_security',
    'access_token', 'refresh_token', 'api_key', 'private_key',
    'cpf', 'pin', 'ssn', 'cvv',
    '*_password', '*_key', '*_secret', '*_token', '*_hash',
    '*_cpf', '*_ssn', '*_pin', '*_cvv',
  ],

  // Tables that should never be introspected or queried
  blockedTables: [
    'sessions', 'user_sessions', 'oauth_tokens', 'refresh_tokens',
    'password_reset_tokens', 'api_keys', 'audit_logs', 'security_events',
    'mfa_codes', 'backup_codes', 'encryption_keys',
  ],

  /**
   * Patterns to detect sensitive values in raw data.
   * Includes hashes, tokens, PII (CPF), and credentials.
   */
  sensitiveValuePatterns: [
    // BCrypt / Argon2 / SCrypt hashes
    /^\$2[aby]\$\d{2}\$.{20,}$/,
    /^\$argon2/,
    /^\$s0\$/,
    
    // JSON Web Tokens (JWT)
    /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    
    // AWS Access Keys
    /^AKIA[0-9A-Z]{16}$/,
    
    // Brazilian CPF (###.###.###-## or 11 digits)
    /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/,
    
    // Credit card numbers (Luhn — 13-19 digits)
    /^(?:\d[ -]?){13,19}$/,
    
    // Private key headers (PEM format)
    /^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    
    // Generic long hex secrets (32+ hex chars)
    /^[0-9a-f]{32,}$/i,
  ],

  reportRedactions: true,
}

/**
 * Directories to skip during project-wide security scans.
 */
export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', '.uneven',
  'coverage', '.nyc_output', '__pycache__', '.pytest_cache',
  'vendor', '.cargo',
])

/**
 * File extensions recognized as text-based source code for scanning.
 */
export const TEXT_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'py', 'rb', 'php', 'go', 'java', 'rs',
  'sh', 'bash', 'zsh', 'ps1',
  'json', 'yaml', 'yml', 'toml',
])

import { RequiredHeader } from '../interfaces/active-analysis.js'

/**
 * Standard security headers that should be present in any web application.
 * Includes both the header name and the key used for lookup in response headers.
 */
export const REQUIRED_HEADERS: RequiredHeader[] = [
  {
    header: 'X-Content-Type-Options',
    key: 'x-content-type-options',
    staticKeyword: 'nosniff',
    severity: 'medium',
    cvss: 4.3,
    messageBuilder: (host) => `Host '${host}' is missing X-Content-Type-Options: nosniff — browsers may MIME-sniff responses`,
    recommendation: "Set response header: X-Content-Type-Options: nosniff",
  },
  {
    header: 'X-Frame-Options',
    key: 'x-frame-options',
    staticKeyword: 'SAMEORIGIN|DENY',
    severity: 'medium',
    cvss: 4.3,
    messageBuilder: (host) => `Host '${host}' is missing X-Frame-Options — site may be vulnerable to clickjacking`,
    recommendation: "Set response header: X-Frame-Options: SAMEORIGIN or DENY",
  },
  {
    header: 'Strict-Transport-Security',
    key: 'strict-transport-security',
    staticKeyword: 'max-age',
    severity: 'high',
    cvss: 6.5,
    messageBuilder: (host) => `Host '${host}' is missing HSTS header — users may be downgraded to unencrypted HTTP`,
    recommendation: "Set header: Strict-Transport-Security: max-age=31536000; includeSubDomains",
  },
  {
    header: 'Content-Security-Policy',
    key: 'content-security-policy',
    staticKeyword: 'default-src|script-src|content-security-policy',
    severity: 'high',
    cvss: 6.1,
    messageBuilder: (host) => `Host '${host}' is missing Content-Security-Policy — no defense-in-depth against XSS`,
    recommendation: "Define a CSP appropriate for your app. Start with: default-src 'self'",
  },
  {
    header: 'X-Powered-By removal',
    key: 'x-powered-by',
    staticKeyword: 'disable.*x-powered-by|removeHeader.*x-powered-by|helmet',
    severity: 'low',
    cvss: 2.6,
    messageBuilder: (host) => `Host '${host}' exposes X-Powered-By header — reveals server technology stack`,
    recommendation: "Remove the X-Powered-By header from responses.",
  },
]

import { Severity, SecurityFinding } from '../interfaces/index.js'
import { shannonEntropy, isTestFile } from './security-helpers.js'

export interface ConfigRule {
  type: string
  severity: Severity
  cvss: number
  pattern: RegExp
  message: string
  recommendation: string
  // Optional validator for complex logic beyond regex
  validate?: (match: RegExpExecArray, content: string, filePath: string) => boolean | Partial<SecurityFinding>
}

/**
 * Standard security rules for application logic and infrastructure.
 */
export const CONFIG_RULES: ConfigRule[] = [
  /* ── COOKIE SECURITY ────────────────────────────────────────────────── */
  {
    type: 'Config: Cookie Missing httpOnly',
    severity: 'medium', cvss: 5.4,
    pattern: /(?:res\.cookie|\bcookie\b|setCookie)\s*\([^,]+,[^,]+,\s*(\{[^}]*\})\s*\)/gs,
    message: 'Cookie set without httpOnly: true — accessible via JavaScript (XSS theft risk)',
    recommendation: "Always set cookies with { httpOnly: true } to prevent client-side script access.",
    validate: (m) => !/httpOnly\s*:\s*true/i.test(m[1] ?? '')
  },
  {
    type: 'Config: Cookie Missing secure',
    severity: 'medium', cvss: 5.9,
    pattern: /(?:res\.cookie|\bcookie\b|setCookie)\s*\([^,]+,[^,]+,\s*(\{[^}]*\})\s*\)/gs,
    message: 'Cookie set without secure: true — transmitted over HTTP in plain text',
    recommendation: "Set { secure: true } to restrict cookies to HTTPS connections.",
    validate: (m) => !/secure\s*:\s*true/i.test(m[1] ?? '')
  },

  /* ── JWT & SESSION ───────────────────────────────────────────────────── */
  {
    type: 'Config: Weak Session Secret',
    severity: 'high', cvss: 7.5,
    pattern: /session\s*\(\s*\{[^}]*secret\s*:\s*['"]([^'"]+)['"]/gi,
    message: 'Session secret is weak or too short — session tokens can be forged',
    recommendation: 'Use a cryptographically random secret of at least 32 characters.',
    validate: (m) => {
        const secret = m[1] ?? ''
        return secret.length < 16 || shannonEntropy(secret) < 3.5
    }
  },
  {
    type: 'Config: JWT Without Expiry',
    severity: 'high', cvss: 7.3,
    pattern: /(?:jwt|jsonwebtoken)\.sign\s*\(\s*[^,]+,\s*[^,)]+\s*\)/g,
    message: 'JWT signed without expiration — permanent breach if leaked',
    recommendation: "Pass options: jwt.sign(payload, secret, { expiresIn: '1h' })",
    validate: (m) => (m[0].match(/,/g) ?? []).length === 1
  },

  /* ── INFRA & LOGIC ───────────────────────────────────────────────────── */
  {
    type: 'Config: Debug Mode Enabled',
    severity: 'low', cvss: 3.1,
    pattern: /(?:debug|DEBUG)\s*[=:]\s*true(?!\s*\/\/\s*test)/g,
    message: 'Debug mode enabled in production code — may expose sensitive stack traces',
    recommendation: 'Set debug: false and use environment variables for toggling.',
    validate: (_, __, filePath) => !isTestFile(filePath)
  },
  {
    type: 'Config: CORS credentials + wildcard',
    severity: 'high', cvss: 8.1,
    pattern: /cors\s*\(\s*\{([^}]{0,500})\}/gs,
    message: 'CORS credentials:true combined with origin:* — browsers will reject this or leak data',
    recommendation: "Use an explicit origin allowlist when credentials are required.",
    validate: (m) => /credentials\s*:\s*true/i.test(m[1] ?? '') && /origin\s*:\s*['"]?\*/i.test(m[1] ?? '')
  }
]

/**
 * Known CVE entry for manual matching across different package managers.
 */
export interface CveEntry {
  name: string
  affectedPrefix?: string
  maxAffected: string
  cve: string
  severity: Severity
  cvss: number
  message: string
  fix: string
}

export const JS_CVE_DB: CveEntry[] = [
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

export const PY_CVE_DB: CveEntry[] = [
  { name: 'django', maxAffected: '3.2.12', cve: 'CVE-2022-28347', severity: 'critical', cvss: 9.8, message: 'Django ≤3.2.12: SQL injection via QuerySet.annotate(), aggregate(), extra()', fix: 'Upgrade to Django ≥3.2.13' },
  { name: 'flask', maxAffected: '1.1.4', cve: 'CVE-2018-1000656', severity: 'high', cvss: 7.5, message: 'Flask ≤1.1.4: Denial of Service via malformed JSON', fix: 'Upgrade to Flask ≥2.0.0' },
  { name: 'requests', maxAffected: '2.27.0', cve: 'CVE-2023-32681', severity: 'medium', cvss: 6.1, message: 'requests ≤2.27.0: proxy credentials leaked in redirects', fix: 'Upgrade to requests ≥2.31.0' },
  { name: 'pillow', maxAffected: '9.0.1', cve: 'CVE-2022-22817', severity: 'critical', cvss: 9.8, message: 'Pillow ≤9.0.1: remote code execution via crafted image', fix: 'Upgrade to Pillow ≥9.0.2' },
  { name: 'cryptography', maxAffected: '38.0.3', cve: 'CVE-2023-0286', severity: 'high', cvss: 7.4, message: 'cryptography ≤38.0.3: X.400 type confusion in GeneralName — heap read overflow', fix: 'Upgrade to cryptography ≥39.0.1' },
  { name: 'pyyaml', maxAffected: '5.4.1', cve: 'CVE-2020-14343', severity: 'critical', cvss: 9.8, message: 'PyYAML ≤5.4.1: arbitrary code execution via yaml.load() without Loader', fix: 'Upgrade to PyYAML ≥6.0 and use yaml.safe_load()' },
  { name: 'sqlalchemy', maxAffected: '1.4.45', cve: 'CVE-2019-7164', severity: 'high', cvss: 7.5, message: 'SQLAlchemy ≤1.4.45: SQL injection via order_by() with raw strings', fix: 'Upgrade to SQLAlchemy ≥2.0.0 and use text() for raw SQL' },
  { name: 'paramiko', maxAffected: '2.10.3', cve: 'CVE-2022-24302', severity: 'medium', cvss: 5.9, message: 'paramiko ≤2.10.3: race condition in private key file creation — credential theft', fix: 'Upgrade to paramiko ≥2.10.4' },
]

export const RUST_CVE_DB: CveEntry[] = [
  { name: 'openssl', maxAffected: '0.10.47', cve: 'CVE-2022-0778', severity: 'high', cvss: 7.5, message: 'openssl crate ≤0.10.47: infinite loop in BN_mod_sqrt() — DoS', fix: 'Upgrade to openssl ≥0.10.48' },
  { name: 'hyper', maxAffected: '0.14.17', cve: 'CVE-2021-21299', severity: 'medium', cvss: 5.9, message: 'hyper ≤0.14.17: request smuggling via invalid Transfer-Encoding header', fix: 'Upgrade to hyper ≥0.14.18' },
  { name: 'tokio', maxAffected: '1.8.3', cve: 'CVE-2021-45710', severity: 'high', cvss: 8.1, message: 'tokio ≤1.8.3: data race in JoinHandle — undefined behavior', fix: 'Upgrade to tokio ≥1.8.4' },
  { name: 'serde_json', maxAffected: '1.0.82', cve: 'CVE-2022-3602', severity: 'high', cvss: 7.5, message: 'serde_json ≤1.0.82: stack overflow via deeply nested JSON', fix: 'Upgrade to serde_json ≥1.0.83' },
]

import * as path from 'path'

/* ── INFRASTRUCTURE & FRAMEWORK PATTERNS ─────────────────────────────────── */

export const FRAMEWORK_PATTERNS = [
  /express\s*\(\)|fastify\s*\(\)|new Koa\s*\(\)|createServer\s*\(/,
  /from ['"]express['"]|require\(['"]express['"]\)/,
  /from ['"]fastify['"]|require\(['"]fastify['"]\)/,
]

export const HELMET_PATTERNS = {
  usage: /helmet\s*\(([^)]*)\)/gs,
  cspDisabled: /contentSecurityPolicy\s*:\s*false/i,
  hstsDisabled: /hsts\s*:\s*false/i,
}

export const INFRA_FILES = new Set([
  'nginx.conf', 'caddyfile', 'haproxy.cfg', 'dockerfile', 'docker-compose.yml'
])

export const PLATFORM_CONFIGS = new Set([
  'vercel.json', 'netlify.toml', 'firebase.json', 'now.json'
])

export const DEDICATED_INFRA = new Set([
  'nginx.conf', 'caddyfile', 'haproxy.cfg', 'vercel.json', 'netlify.toml'
])

/**
 * Identification helpers for different file roles.
 */
export function isServerFile(f: string): boolean {
  const base = path.basename(f).toLowerCase()
  return base.includes('server') || base.includes('app') || base.includes('main') ||
         base.includes('index') || base.includes('middleware') || base.includes('route')
}

export function isInfraFile(f: string): boolean {
  return INFRA_FILES.has(path.basename(f).toLowerCase())
}

export function isPlatformConfigFile(f: string): boolean {
  return PLATFORM_CONFIGS.has(path.basename(f).toLowerCase())
}

export function isDedicatedInfraFile(f: string): boolean {
  return DEDICATED_INFRA.has(path.basename(f).toLowerCase())
}

/* ── SECRETS & ENTROPY PATTERNS ─────────────────────────────────────────── */

export interface SecretRule {
  name: string
  pattern: RegExp
  severity: Severity
  cvss: number
  captureGroup?: number
  alwaysFlag?: boolean
}

export const SECRET_RULES: SecretRule[] = [
  { name: 'AWS Access Key', pattern: /\b(AKIA[0-9A-Z]{16})\b/g, severity: 'critical', cvss: 9.8, alwaysFlag: true },
  { name: 'AWS Secret Key', pattern: /aws[_-]?secret[_-]?(?:access[_-]?)?key\s*[=:]\s*['"]?([A-Za-z0-9/+=]{40})['"]?/gi, severity: 'critical', cvss: 9.8, captureGroup: 1 },
  { name: 'Private Key (PEM)', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, severity: 'critical', cvss: 9.5, alwaysFlag: true },
  { name: 'Anthropic API Key', pattern: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g, severity: 'critical', cvss: 9.0, alwaysFlag: true },
  { name: 'OpenAI API Key', pattern: /\b(sk-[A-Za-z0-9]{20,})\b/g, severity: 'critical', cvss: 9.0, alwaysFlag: true },
  { name: 'Google API Key', pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/g, severity: 'high', cvss: 8.5, alwaysFlag: true },
  { name: 'GitHub Token', pattern: /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})\b/g, severity: 'high', cvss: 8.0, alwaysFlag: true },
  { name: 'Generic API Key', pattern: /(?:api[_-]?key|apikey|api[_-]?token)\s*[=:]\s*['"]([A-Za-z0-9_\-]{20,})['"]?/gi, severity: 'high', cvss: 7.5, captureGroup: 1 },
  { name: 'Database Password', pattern: /(?:password|passwd|db[_-]?pass)\s*[=:]\s*['"]([^'"]{8,})['"]?/gi, severity: 'high', cvss: 7.5, captureGroup: 1 },
  { name: 'Database Connection String', pattern: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:]+:([^@\s]+)@/gi, severity: 'critical', cvss: 9.0, captureGroup: 1 },
  { name: 'JWT Token (hardcoded)', pattern: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, severity: 'medium', cvss: 6.0, alwaysFlag: true },
  { name: 'Slack Token', pattern: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g, severity: 'high', cvss: 7.5, alwaysFlag: true },
  { name: 'Stripe Secret Key', pattern: /\b(sk_live_[A-Za-z0-9]{24,})\b/g, severity: 'critical', cvss: 9.5, alwaysFlag: true },
]

export const ENTROPY_PATTERNS = {
  stringLiteral: /(?:['"`])([A-Za-z0-9+/=_\-~.]{20,})(?:['"`])/g,
  context: /(?:secret|token|key|password|passwd|pwd|auth|credential|api|private|signing|salt|passphrase|seed)\s*[=:]/i,
  allowlist: [
    /^[a-z][a-z-]+[a-z]$/,
    /^https?:\/\//,
    /^\d{4}-\d{2}-\d{2}/,
    /^[A-Z][a-z]+ [A-Z][a-z]+/,
    /^(?:application|text|image|audio|video)\//,
    /localhost|127\.0\.0\.1|0\.0\.0\.0/,
    /node_modules|package\.json|tsconfig/,
    /[a-z]+-[a-z]+-[a-z]+-[a-z]+/,
  ]
}

/* ── OWASP & INJECTION PATTERNS ─────────────────────────────────────────── */

export interface OwaspRule {
  name: string
  pattern: RegExp
  severity: Severity
  cvss: number
  message: string
  recommendation: string
  confirmPattern?: RegExp
  extensions?: string[]
}

export const OWASP_RULES: OwaspRule[] = [
  // A01 - Injection
  {
    name: 'SQL Injection Risk',
    pattern: /(?:db|pool|client|conn|connection|knex|sequelize|prisma)\s*\.\s*(?:query|execute|raw)\s*\(\s*[`'"]/gi,
    severity: 'high', cvss: 8.1,
    message: 'Dynamic SQL query built with string interpolation — possible injection point',
    recommendation: 'Use parameterized queries or an ORM query builder.',
    extensions: ['.ts', '.js', '.mjs', '.py', '.php', '.rb'],
  },
  {
    name: 'SQL Injection Risk (Concat)',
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
    message: 'MD5 is cryptographically broken',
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
    recommendation: 'Use textContent, innerText, or DOMPurify.',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.html'],
  },
  {
    name: 'XSS: dangerouslySetInnerHTML',
    pattern: /dangerouslySetInnerHTML\s*=\s*\{\s*\{/g,
    severity: 'high', cvss: 7.2,
    message: 'dangerouslySetInnerHTML bypasses React XSS protection',
    recommendation: 'Sanitize content with DOMPurify before use.',
    extensions: ['.tsx', '.jsx'],
  },
  // A04 - Insecure Design
  {
    name: 'Unsafe eval()',
    pattern: /\beval\s*\(/g,
    severity: 'high', cvss: 8.8,
    message: 'eval() executes arbitrary code — severe security risk',
    recommendation: 'Replace with JSON.parse() or Function constructor.',
  },
  // A05 - Security Misconfiguration
  {
    name: 'CORS Wildcard Origin',
    pattern: /(?:origin|Access-Control-Allow-Origin)\s*[=:]\s*['"]?\*/gi,
    severity: 'medium', cvss: 5.4,
    message: 'CORS allows all origins (*) — may expose API',
    recommendation: 'Specify an explicit allowlist of origins.',
  },
  // A07 - Auth failures
  {
    name: 'JWT: Algorithm None',
    pattern: /algorithm\s*[=:]\s*['"]none['"]|alg\s*[=:]\s*['"]none['"]/gi,
    severity: 'critical', cvss: 9.1,
    message: 'JWT algorithm set to "none" disables signature verification',
    recommendation: 'Always verify JWT signatures. Use RS256 or ES256.',
  },
]

export const INJECTION_RULES: OwaspRule[] = [
  {
    name: 'OS Command Injection',
    pattern: /(?:exec|execSync|spawn|spawnSync)\s*\([^)]*(?:req\.|params\.|query\.|body\.|\$\{req|\$\{params|\$\{query|\$\{body)/gi,
    severity: 'critical', cvss: 9.8,
    message: 'OS command constructed from HTTP request data',
    recommendation: 'Avoid exec with user input. Use spawn with argument arrays.',
  },
  {
    name: 'Template Injection (SSTI)',
    pattern: /(?:render|compile|template)\s*\([^)]*(?:req\.|params\.|query\.|body\.)/gi,
    severity: 'high', cvss: 8.1,
    message: 'Template rendered with user-controlled data — possible SSTI',
    recommendation: 'Sanitize all inputs passed to template engines.',
  },
  {
    name: 'Regex Injection (ReDoS)',
    pattern: /new RegExp\s*\(\s*(?:req\.|params\.|query\.|body\.)/gi,
    severity: 'medium', cvss: 5.9,
    message: 'User input used to construct a RegExp — ReDoS risk',
    recommendation: 'Escape user input before using it in RegExp.',
  },
  {
    name: 'Log Injection',
    pattern: /(?:console\.log|logger\.|log\.info|log\.warn|log\.error)\s*\([^)]*(?:req\.|params\.|query\.|body\.)/gi,
    severity: 'low', cvss: 3.7,
    message: 'User input written directly to logs — log injection risk',
    recommendation: 'Sanitize or escape user data before logging.',
  },
]

/**
 * Findings that are deterministic and do not require LLM review.
 */
export const SKIP_LLM_REVIEW_TYPES = new Set([
  'Secret: AWS Access Key',
  'Secret: Private Key (PEM)',
  'Secret: Anthropic API Key',
  'Secret: OpenAI API Key',
  'Secret: GitHub Token',
  'Secret: Stripe Secret Key',
  'Secret: JWT Token (hardcoded)',
])

/* ── PENTEST SECURITY DEFINITIONS ────────────────────────────────────────── */

export interface CommandRule {
  pattern: RegExp
  reason: string
  category: 'dos' | 'mass-scan' | 'destruction' | 'exfiltration' | 'credential-spray'
}

/**
 * Command patterns that are strictly forbidden in automated pentesting.
 */
export const BLOCKED_COMMANDS: CommandRule[] = [
  {
    pattern: /--rate\s+\d{4,}|--min-rate\s+\d{4,}/i,
    reason: 'Mass packet rate — potential DoS (rate > 999 pps blocked)',
    category: 'dos',
  },
  {
    pattern: /hping3.*--flood|ab\s+-n\s+\d{6,}|wrk.*-t\s*\d{3,}/i,
    reason: 'Recognized DoS/load-flooding tool pattern',
    category: 'dos',
  },
  {
    pattern: /slowloris|slowhttptest|torshammer|loic|hoic/i,
    reason: 'Known DoS attack tool',
    category: 'dos',
  },
  {
    pattern: /nmap\s+.*\/(?:8|16)\b/,
    reason: 'Scanning a /8 or /16 subnet — exceeds authorized scope',
    category: 'mass-scan',
  },
  {
    pattern: /masscan\s+.*0\.0\.0\.0|masscan\s+.*255\.255\.255\.255/i,
    reason: 'Internet-wide masscan — not permitted',
    category: 'mass-scan',
  },
  {
    pattern: /zmap.*--bandwidth\s+[1-9]\d{2,}[MG]/i,
    reason: 'High-bandwidth ZMap scan — potential DoS / mass scan',
    category: 'mass-scan',
  },
  {
    pattern: /sqlmap.*--dump-all|sqlmap.*--drop-table/i,
    reason: 'sqlmap with destructive flags (--dump-all, --drop-table)',
    category: 'destruction',
  },
  {
    pattern: /rm\s+-rf?\s+\/(?:etc|var|usr|home|root)|DROP\s+DATABASE|TRUNCATE\s+TABLE/i,
    reason: 'Destructive filesystem or database operation',
    category: 'destruction',
  },
  {
    pattern: /metasploit.*exploit\/multi\/handler.*-j.*-z/i,
    reason: 'Metasploit mass-handler pattern — not permitted in automated mode',
    category: 'mass-scan',
  },
  {
    pattern: /hydra.*-t\s*(?:[5-9]\d|\d{3,})|medusa.*-t\s*(?:[5-9]\d|\d{3,})|crackmapexec.*--no-bruteforce/i,
    reason: 'Credential spraying with high thread count (>=50 threads)',
    category: 'credential-spray',
  },
  {
    pattern: /curl\s+.*-T\s+.*https?:\/\/(?!127\.|localhost|10\.|172\.1[6-9]\.|172\.2[0-9]\.|172\.3[0-1]\.|192\.168\.)/i,
    reason: 'Uploading data to external host via curl',
    category: 'exfiltration',
  },
];

/**
 * Private IP ranges (RFC 1918 + loopback + link-local).
 */
export const PRIVATE_IP_RANGES = [
  /^127\./,           // loopback
  /^10\./,            // RFC 1918
  /^172\.(1[6-9]|2[0-9]|3[01])\./,  // RFC 1918
  /^192\.168\./,      // RFC 1918
  /^::1$/,            // IPv6 loopback
  /^fd[0-9a-f]{2}:/i, // IPv6 ULA
  /^localhost$/i,
];

/**
 * Canonical list of popular packages used for typosquatting detection.
 * Includes frameworks, backend, build tools, testing, and cloud SDKs.
 */
export const POPULAR_PACKAGES = [
  'react', 'react-dom', 'vue', 'angular', 'svelte', 'next', 'nuxt',
  'express', 'fastify', 'koa', 'hapi', 'nest', 'nestjs',
  'lodash', 'underscore', 'ramda', 'axios', 'got', 'node-fetch', 'fetch',
  'moment', 'dayjs', 'date-fns', 'chalk', 'colors', 'ora',
  'webpack', 'vite', 'rollup', 'esbuild', 'parcel',
  'jest', 'vitest', 'mocha', 'jasmine', 'chai', 'sinon',
  'typescript', 'ts-node', 'eslint', 'prettier', 'babel',
  'commander', 'yargs', 'minimist', 'dotenv', 'zod', 'joi', 'yup',
  'mongoose', 'sequelize', 'prisma', 'typeorm', 'knex',
  'socket.io', 'ws', 'ioredis', 'bull', 'amqplib',
  'uuid', 'bcrypt', 'jsonwebtoken', 'passport', 'helmet',
  'aws-sdk', 'stripe', 'twilio', 'nodemailer',
];

/**
 * NPM lifecycle hooks considered dangerous when present in third-party packages.
 */
export const DANGEROUS_HOOKS = ['preinstall', 'install', 'postinstall', 'preuninstall', 'postuninstall'];

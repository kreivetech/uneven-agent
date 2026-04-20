import * as path from 'path'
import { SecurityFinding } from './types.js'
import { readFileSafe, isHighEntropy, shannonEntropy, dedup } from './utils.js'
import { Logger } from '../../../infrastructure/index.js'

/**
 * Scans directories for hardcoded secrets using patterns and entropy analysis.
 */
export async function scanSecrets(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Secrets: scanning ${files.length} files`)

  const findings: SecurityFinding[] = []

  // Pattern rules — each has optional entropy check
  const rules: Array<{
    name: string
    pattern: RegExp
    severity: SecurityFinding['severity']
    cvss: number
    captureGroup?: number
    alwaysFlag?: boolean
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
    if (/\.(test|spec)\.[tj]s$/.test(filePath)) continue

    const content = await readFileSafe(filePath)
    if (!content) continue

    for (const rule of rules) {
      rule.pattern.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = rule.pattern.exec(content)) !== null) {
        const secretValue = rule.captureGroup ? (m[rule.captureGroup] ?? '') : m[0]

        if (!rule.alwaysFlag && !isHighEntropy(secretValue)) continue
        if (/your[-_]?|example|placeholder|xxx|changeme|replace/i.test(secretValue)) continue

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
  await logger.info(`Secrets: ${result.length} findings`)
  return result
}

/**
 * Catches secrets that don't match any named pattern (orphan entropy scanner).
 */
export async function scanEntropySecrets(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Entropy: scanning ${files.length} files for high-entropy literals`)
  const findings: SecurityFinding[] = []

  const STRING_LITERAL = /(?:['"`])([A-Za-z0-9+/=_\-~.]{20,})(?:['"`])/g
  const SECRET_CONTEXT = /(?:secret|token|key|password|passwd|pwd|auth|credential|api|private|signing|salt|passphrase|seed)\s*[=:]/i

  const ALLOWLIST = [
    /^[a-z][a-z-]+[a-z]$/,
    /^https?:\/\//,
    /^\d{4}-\d{2}-\d{2}/,
    /^[A-Z][a-z]+ [A-Z][a-z]+/,
    /^(?:application|text|image|audio|video)\//,
    /localhost|127\.0\.0\.1|0\.0\.0\.0/,
    /node_modules|package\.json|tsconfig/,
    /[a-z]+-[a-z]+-[a-z]+-[a-z]+/,
  ]

  for (const filePath of files) {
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

      if (shannonEntropy(value) < 4.0) continue

      const lineIdx = content.slice(0, m.index).split('\n').length - 1
      const lineText = lines[lineIdx] ?? ''
      const prevLine = lines[Math.max(0, lineIdx - 1)] ?? ''
      const context = lineText + ' ' + prevLine
      if (!SECRET_CONTEXT.test(context)) continue

      if (ALLOWLIST.some(re => re.test(value))) continue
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
  await logger.info(`Entropy: ${result.length} orphan secret candidates`)
  return result
}

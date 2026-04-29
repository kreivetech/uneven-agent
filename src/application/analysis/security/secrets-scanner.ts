import * as path from 'path'
import { SecurityFinding, Logger } from '../../../interfaces/index.js'
import { readFileSafe, isHighEntropy, shannonEntropy, dedup, isTestFile } from '../../../utils/security-helpers.js'
import { 
    SECRET_RULES, 
    ENTROPY_PATTERNS, 
    TEXT_EXTENSIONS 
} from '../../../utils/security-definitions.js'

/**
 * Modular Secrets Scanner.
 * Detects hardcoded credentials using pattern matching and context-aware entropy analysis.
 */
export async function scanSecrets(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger
): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Secrets: auditing ${files.length} files for sensitive patterns`)

  const findings: SecurityFinding[] = []

  for (const filePath of files) {
    if (isTestFile(filePath)) continue

    const content = await readFileSafe(filePath)
    if (!content) continue

    for (const rule of SECRET_RULES) {
      rule.pattern.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = rule.pattern.exec(content)) !== null) {
        const secretValue = rule.captureGroup ? (m[rule.captureGroup] ?? '') : m[0]

        // Refined validation: entropy check + placeholder exclusion
        if (!rule.alwaysFlag && !isHighEntropy(secretValue)) continue
        if (/your[-_]?|example|placeholder|xxx|changeme|replace/i.test(secretValue)) continue

        findings.push({
          severity: rule.severity,
          cvss: rule.cvss,
          type: `Secret: ${rule.name}`,
          file: filePath,
          line: content.slice(0, m.index).split('\n').length,
          message: `Hardcoded ${rule.name} found in source code`,
          recommendation: `Move this secret to an environment variable or secrets manager. Rotate immediately if exposed.`,
          match: secretValue.slice(0, 8) + '…',
        })
      }
    }
  }

  const result = dedup(findings, (f) => `${f.type}|${f.file}|${f.line ?? 0}|${f.match ?? ''}`)
  await logger.info(`Secrets: audit complete. ${result.length} findings found.`)
  return result
}

/**
 * High-entropy orphan string scanner.
 * Catches potential secrets that don't match any named pattern but reside in a sensitive context.
 */
export async function scanEntropySecrets(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger
): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Entropy: scanning for orphan high-entropy literals`)
  const findings: SecurityFinding[] = []

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase().slice(1)
    if (!TEXT_EXTENSIONS.has(ext)) continue
    if (isTestFile(filePath)) continue

    const content = await readFileSafe(filePath)
    if (!content) continue
    const lines = content.split('\n')

    ENTROPY_PATTERNS.stringLiteral.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = ENTROPY_PATTERNS.stringLiteral.exec(content)) !== null) {
      const value = m[1]

      // We use a slightly higher threshold for orphan strings to reduce noise
      if (shannonEntropy(value) < 4.0) continue

      const lineIdx = content.slice(0, m.index).split('\n').length - 1
      const context = (lines[lineIdx] ?? '') + ' ' + (lines[Math.max(0, lineIdx - 1)] ?? '')
      
      // Only flag if the surrounding context looks like a variable assignment for a secret
      if (!ENTROPY_PATTERNS.context.test(context)) continue

      // Filter out common false positives (hashes, URLs, dates, etc.)
      if (ENTROPY_PATTERNS.allowlist.some(re => re.test(value))) continue
      if (/your[-_]?|example|placeholder|xxx|changeme|replace|todo/i.test(value)) continue

      findings.push({
        severity: 'high',
        cvss: 7.5,
        type: 'Secret: High-Entropy Orphan',
        file: filePath,
        line: lineIdx + 1,
        message: `High-entropy literal (${shannonEntropy(value).toFixed(2)}) found in a secret-related context`,
        recommendation: 'Verify if this is a hardcoded credential. If so, move to environment variables.',
        match: value.slice(0, 8) + '…',
      })
    }
  }

  const result = dedup(findings, (f) => `${f.type}|${f.file}|${f.line ?? 0}|${f.match ?? ''}`)
  await logger.info(`Entropy: ${result.length} potential orphan secrets found.`)
  return result
}

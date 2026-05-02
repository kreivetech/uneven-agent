import * as path from 'path'
import { SecurityFinding, Logger } from '../../../interfaces/index.js'
import { readFileSafe, dedup } from '../../../utils/security-helpers.js'
import { 
    OWASP_RULES, 
    INJECTION_RULES, 
    OwaspRule 
} from '../../../utils/security-definitions.js'

/**
 * Scans directories for OWASP Top 10 vulnerabilities and general injection patterns.
 * Applies centralized rules from security-definitions.ts.
 */
export async function scanOWASP(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger
): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`OWASP: scanning ${files.length} files for vulnerabilities`)
  
  return runRuleEngine(files, OWASP_RULES, 'OWASP', logger)
}

/**
 * Scans directories for generic injection patterns (OS, Template, Regex, Log).
 */
export async function scanInjections(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger
): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Injections: auditing ${files.length} files for injection points`)

  return runRuleEngine(files, INJECTION_RULES, 'Injection', logger)
}

/**
 * Generic rule execution engine for pattern-based security audits.
 */
async function runRuleEngine(
    files: string[], 
    rules: OwaspRule[], 
    prefix: string, 
    logger: Logger
): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = []

    for (const filePath of files) {
        const ext = path.extname(filePath).toLowerCase()
        const content = await readFileSafe(filePath)
        if (!content) continue
        
        const lines = content.split('\n')

        for (const rule of rules) {
            // Extension filtering
            if (rule.extensions && !rule.extensions.includes(ext)) continue

            rule.pattern.lastIndex = 0
            let m: RegExpExecArray | null
            while ((m = rule.pattern.exec(content)) !== null) {
                // Secondary confirmation pattern (if applicable)
                if (rule.confirmPattern) {
                    const lineIdx = content.slice(0, m.index).split('\n').length - 1
                    const lineText = lines[lineIdx] ?? ''
                    if (!rule.confirmPattern.test(lineText)) continue
                }

                findings.push({
                    severity: rule.severity,
                    cvss: rule.cvss,
                    type: `${prefix}: ${rule.name}`,
                    file: filePath,
                    line: content.slice(0, m.index).split('\n').length,
                    message: rule.message,
                    recommendation: rule.recommendation,
                    match: m[0].slice(0, 60),
                })
            }
        }
    }

    const result = dedup(findings, (f) => `${f.type}|${f.file}|${f.line ?? 0}|${f.match ?? ''}`)
    await logger.info(`${prefix}: audit complete. ${result.length} unique findings found.`)
    return result
}

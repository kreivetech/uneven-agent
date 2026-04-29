import * as path from 'path'
import { SecurityFinding, Logger } from '../../../interfaces/index.js'
import { readFileSafe, dedup } from '../../../utils/security-helpers.js'
import { CONFIG_RULES } from '../../../utils/security-definitions.js'

/**
 * Modular Configuration Scanner.
 * Applies centralized security rules from security-definitions.ts.
 */
export async function scanConfigurations(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger
): Promise<SecurityFinding[]> {
  const files = await collectFiles(dirs)
  await logger.info(`Config: auditing ${files.length} files for insecure configurations`)
  
  const findings: SecurityFinding[] = []

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase()
    // Supported extensions for config auditing
    if (!['.ts','.js','.mjs','.cjs','.jsx','.tsx','.py','.rb', '.env', '.json', '.yaml'].includes(ext)) continue

    const content = await readFileSafe(filePath)
    if (!content) continue

    for (const rule of CONFIG_RULES) {
      rule.pattern.lastIndex = 0
      let match: RegExpExecArray | null
      
      while ((match = rule.pattern.exec(content)) !== null) {
        const validationResult = rule.validate ? rule.validate(match, content, filePath) : true
        
        if (validationResult) {
          findings.push({
            severity: rule.severity,
            cvss: rule.cvss,
            type: rule.type,
            file: filePath,
            line: content.slice(0, match.index).split('\n').length,
            message: rule.message,
            recommendation: rule.recommendation,
            match: typeof validationResult === 'object' ? validationResult.match : match[0].slice(0, 100),
          })
        }
      }
    }

    // Specialized checks for complex logic (Auth routes rate limiting, etc.)
    await runSpecialChecks(filePath, content, findings)
  }

  const result = dedup(findings, (f) => `${f.type}|${f.file}|${f.line ?? 0}|${f.match ?? ''}`)
  await logger.info(`Config: audit complete. ${result.length} unique findings found.`)
  return result
}

/**
 * Handles complex logic that doesn't fit well into the rule-based regex engine.
 */
async function runSpecialChecks(filePath: string, content: string, findings: SecurityFinding[]) {
    // 1. Rate Limiting Check on Auth Routes
    const hasAuthRoute = /(?:router|app)\s*\.(?:post|put)\s*\(\s*['"`][^'"`]*(?:login|auth|signup|register|password)/i.test(content)
    const hasRateLimit = /rateLimit|rate[-_]?limit|express-rate|slowDown|throttle/i.test(content)
    if (hasAuthRoute && !hasRateLimit) {
        findings.push({
            severity: 'high', cvss: 7.5,
            type: 'Config: No Rate Limiting on Auth Routes',
            file: filePath,
            message: 'Authentication route detected without rate limiting middleware',
            recommendation: 'Apply rate limiting to all authentication and registration endpoints to prevent brute-force.',
        })
    }

    // 2. Missing production guard for server start
    if (/\.listen\s*\(/.test(content) && !/NODE_ENV|process\.env/.test(content)) {
        findings.push({
            severity: 'info', cvss: 0,
            type: 'Config: No Environment Guard',
            file: filePath,
            message: 'Server starts without checking for NODE_ENV — risky if production flags are missing',
            recommendation: 'Ensure your server startup logic respects the NODE_ENV environment variable.',
        })
    }
}

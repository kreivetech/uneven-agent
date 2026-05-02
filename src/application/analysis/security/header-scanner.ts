import * as path from 'path'
import { SecurityFinding, Logger } from '../../../interfaces/index.js'
import { readFileSafe, dedup } from '../../../utils/security-helpers.js'
import { 
    REQUIRED_HEADERS, 
    FRAMEWORK_PATTERNS, 
    HELMET_PATTERNS,
    isServerFile,
    isInfraFile,
    isPlatformConfigFile,
    isDedicatedInfraFile
} from '../../../utils/security-definitions.js'

/**
 * Advanced Header Scanner.
 * Detects missing or weak security headers in source code and infrastructure manifests.
 */
export async function scanHeaders(
  dirs: string[], 
  collectFiles: (dirs: string[]) => Promise<string[]>, 
  logger: Logger, 
  projectRoot: string = process.cwd()
): Promise<SecurityFinding[]> {
    await logger.info('Headers: starting deep configuration audit')
    const findings: SecurityFinding[] = []
  
    const files = await collectFiles(dirs)
    
    // Categorized files for specialized scanning
    const serverFiles = files.filter(f => isServerFile(f))
    const infraFiles = files.filter(f => isInfraFile(f))
    const platformConfigs = files.filter(f => isPlatformConfigFile(f))

    /* ── SOURCE CODE AUDIT ────────────────────────────────────────────────── */

    for (const filePath of serverFiles) {
      const content = await readFileSafe(filePath)
      if (!content) continue
  
      const matchesServer = FRAMEWORK_PATTERNS.some(p => p.test(content))
      if (!matchesServer) continue

      // Helmet deep check
      HELMET_PATTERNS.usage.lastIndex = 0
      const helmetMatch = HELMET_PATTERNS.usage.exec(content)
      if (helmetMatch) {
        const helmetOpts = helmetMatch[1] ?? ''
        if (HELMET_PATTERNS.cspDisabled.test(helmetOpts)) {
            findings.push({
                severity: 'high', cvss: 6.5,
                type: 'Header: CSP Disabled in Helmet',
                file: filePath,
                message: 'Helmet is used but Content-Security-Policy is explicitly disabled',
                recommendation: 'Enable CSP in Helmet and configure a proper policy.',
            })
        }
        if (HELMET_PATTERNS.hstsDisabled.test(helmetOpts)) {
            findings.push({
                severity: 'high', cvss: 6.5,
                type: 'Header: HSTS Disabled in Helmet',
                file: filePath,
                message: 'Helmet is used but HSTS is explicitly disabled',
                recommendation: 'Enable HSTS to prevent protocol downgrade attacks.',
            })
        }
        continue // Skip basic header checks if helmet is present (handled by helmet)
      }
  
      // Basic static checks for missing headers
      for (const rule of REQUIRED_HEADERS) {
        if (!rule.staticKeyword) continue
        const keywordRe = new RegExp(rule.staticKeyword, 'i')
        const headerRe = new RegExp(rule.header.replace(/-/g, '[_-]'), 'i')
  
        if (keywordRe.test(content) || headerRe.test(content)) continue
  
        findings.push({
          severity: rule.severity as any,
          type: `Header: Missing ${rule.header}`,
          file: filePath,
          message: rule.messageBuilder('local server config'),
          recommendation: rule.recommendation,
          cvss: rule.cvss,
        })
      }

      // CSP Weakness Check
      const cspMatch = /Content-Security-Policy['"]?\s*[:=]\s*['"]([^'"]+)['"]/i.exec(content)
      if (cspMatch) {
          const policy = cspMatch[1] ?? ''
          if (policy.includes("'unsafe-inline'") || policy.includes("'unsafe-eval'")) {
              findings.push({
                  severity: 'medium', cvss: 5.5,
                  type: 'Header: Weak CSP Policy',
                  file: filePath,
                  message: 'Content-Security-Policy allows "unsafe-inline" or "unsafe-eval"',
                  recommendation: 'Refactor code to remove inline scripts/eval.',
                  match: policy.slice(0, 50),
              })
          }
      }
    }
  
    /* ── INFRASTRUCTURE & PLATFORM AUDIT ───────────────────────────────────── */

    for (const filePath of [...infraFiles, ...platformConfigs]) {
        const content = await readFileSafe(filePath)
        if (!content) continue

        const base = path.basename(filePath).toLowerCase()
        for (const rule of REQUIRED_HEADERS) {
            if (!rule.staticKeyword) continue
            const headerRe = new RegExp(rule.header, 'i')
            if (headerRe.test(content)) continue

            if (isDedicatedInfraFile(filePath)) {
                findings.push({
                    severity: rule.severity as any,
                    type: `Header: Missing ${rule.header} (Infra)`,
                    file: filePath,
                    message: `Infrastructure file '${base}' is missing security header: ${rule.header}`,
                    recommendation: `Add ${rule.header} configuration to your ${base} file.`,
                    cvss: rule.cvss,
                })
            }
        }
    }

    // Special case: Next.js headers() check
    const nextFiles = files.filter(f => /next\.config\.(js|ts|mjs)$/.test(f))
    for (const nf of nextFiles) {
        const content = await readFileSafe(nf)
        if (content && !/headers\s*\(\s*\)/.test(content)) {
            findings.push({
                severity: 'medium', cvss: 5.0,
                type: 'Header: Next.js Missing headers()',
                file: nf,
                message: 'Next.js configuration is missing security headers definition',
                recommendation: 'Implement the headers() function in next.config.js.',
            })
        }
    }
  
    await logger.info(`Headers: ${findings.length} findings found`)
    return dedup(findings, (f) => `${f.type}|${f.file}|${f.line ?? 0}|${f.match ?? ''}`)
}

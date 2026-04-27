import * as path from 'path'
import { SecurityFinding } from './types.js'
import { readFileSafe, dedup } from './utils.js'
import { Logger } from '../../../infrastructure/index.js'

/**
 * Scans server configuration files for missing security headers.
 */
export async function scanHeaders(dirs: string[], collectFiles: (dirs: string[]) => Promise<string[]>, logger: Logger, projectRoot: string = process.cwd()): Promise<SecurityFinding[]> {
    await logger.info('Headers: scanning server configuration files')
    const findings: SecurityFinding[] = []
  
    const files = await collectFiles(dirs)
    const serverFiles = files.filter(f => {
      const base = path.basename(f).toLowerCase()
      return base.includes('server') || base.includes('app') || base.includes('main') ||
             base.includes('index') || base.includes('middleware') || base.includes('route')
    })
  
    // Framework detection patterns
    const frameworkPatterns = [
      /express\s*\(\)|fastify\s*\(\)|new Koa\s*\(\)|createServer\s*\(/,
      /from ['"]express['"]|require\(['"]express['"]\)/,
      /from ['"]fastify['"]|require\(['"]fastify['"]\)/,
    ]
  
    // Security headers definitions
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
  
      const isServerFile = frameworkPatterns.some(p => p.test(content))
      const hasHelmet = /require\(['"]helmet['"]\)|from ['"]helmet['"]/i.test(content)
      if (hasHelmet) continue
  
      if (!isServerFile) continue
  
      for (const rule of REQUIRED_HEADERS) {
        const keywordRe = new RegExp(rule.keyword, 'i')
        const headerRe = new RegExp(rule.header.replace(/-/g, '[_-]'), 'i')
  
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
  
    // Next.js / Nuxt config check
    // Look in the provided directories first, then fallback to projectRoot
    let nextConfig: string | null = null
    for (const dir of dirs) {
      nextConfig = await readFileSafe(path.join(dir, 'next.config.js'))
        ?? await readFileSafe(path.join(dir, 'next.config.ts'))
        ?? await readFileSafe(path.join(dir, 'next.config.mjs'))
      if (nextConfig) break
    }
  
    if (!nextConfig) {
      nextConfig = await readFileSafe(path.join(projectRoot, 'next.config.js'))
        ?? await readFileSafe(path.join(projectRoot, 'next.config.ts'))
        ?? await readFileSafe(path.join(projectRoot, 'next.config.mjs'))
    }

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

  await logger.info(`Headers: ${findings.length} findings`)
  return dedup(findings)
}

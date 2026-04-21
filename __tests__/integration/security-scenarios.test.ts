import { jest, describe, it, expect, beforeAll, beforeEach } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'

/**
 * security-scenarios.test.ts
 * 
 * Verifies that the SecurityAnalyzer correctly identifies vulnerabilities
 * and secrets in real file contents.
 */

describe('Integration: Security Scenarios', () => {
  let helper: IntegrationTestHelper

  beforeAll(async () => {
    // Relying on global mock for llmInfer
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-sec')
    await helper.setup()
    
    // Using simple mock since we are running in ESM
    const { isNativeAvailable } = await import('../../src/infrastructure/adapters/bridge.js')
    if ((isNativeAvailable as any).mockReturnValue) {
        ;(isNativeAvailable as any).mockReturnValue(true)
    }
  })

  it('detects common secrets and insecure patterns in files', async () => {
    // 1. Create files with "vulnerabilities"
    await helper.createFile('src/secrets.ts', 'const AWS_KEY = "AKIA1234567890ABCDEF";')
    await helper.createFile('src/eval.js', 'eval(req.query.cmd);')

    // 2. Setup analyzer
    const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
    const { SecurityAnalyzer } = await import('../../src/application/analysis/security/analyzer.js')
    
    const logger = new Logger('/dev/null')
    const analyzer = new SecurityAnalyzer(logger)

    // 3. Scan for secrets
    const secrets = await analyzer.scanSecrets([helper.workspace])
    expect(secrets).toHaveLength(1)
    expect(secrets[0].type).toContain('AWS Access Key')

    // 4. Scan for OWASP/General patterns
    const findings = await analyzer.scanOWASP([helper.workspace])
    
    // The recommendation for eval() mentions JSON.parse or restructuring
    const evalFinding = findings.find((f: any) => f.type.toLowerCase().includes('eval'))
    expect(evalFinding).toBeDefined()
    expect(evalFinding?.severity).toBe('high')
  })

  it('detects missing security headers in config files', async () => {
      // Create a next.config.js without security headers
      await helper.createFile('next.config.js', 'module.exports = { reactStrictMode: true }')
      
      const { Logger } = await import('../../src/infrastructure/io/logger/index.js')
      const { SecurityAnalyzer } = await import('../../src/application/analysis/security/analyzer.js')
      
      const logger = new Logger('/dev/null')
      const analyzer = new SecurityAnalyzer(logger)
      
      const headerFindings = await analyzer.scanHeaders([helper.workspace])
      expect(headerFindings.length).toBeGreaterThan(0)
      expect(headerFindings.some((f: any) => f.type.includes('Header'))).toBe(true)
  })
})

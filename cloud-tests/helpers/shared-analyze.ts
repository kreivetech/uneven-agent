import { describe, it, expect } from '@jest/globals'
import { runCloudCommand, stripAnsi } from './cloud-test-utils.js'

export function runAnalyzeTests(provider: string) {
  describe(`[${provider}] CLI: analyze`, () => {
    it('should extract themes and styles into a formal structure', async () => {
      // Ask to analyze a simple fake context to test AI formatting
      const { stdout, stderr, code } = await runCloudCommand(
        ['analyze', '--prompt', 'I need a dashboard with blue and silver colors for financial data', '--theme', 'dark', '--db', 'sqlite:test-project/test.db'],
        provider,
        180000
      )
  
      if (code !== 0) {
        throw new Error(`Command failed with exit code ${code}. Stderr: ${stderr}\nStdout: ${stdout}`)
      }
      
      const cleanOut = stripAnsi(stdout).toLowerCase()
      
      expect(cleanOut).not.toBe('')
      // Validate that it identified the colors or themes and generated a structure
      expect(cleanOut).toMatch(/blue|silver|finance|financial|dashboard|theme/)
    })
  })
}

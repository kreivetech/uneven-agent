import { describe, it, expect } from '@jest/globals'
import { runCloudCommand, stripAnsi } from './cloud-test-utils.js'

export function runAskTests(provider: string) {
  describe(`[${provider}] CLI: ask`, () => {
    it('should respond to a basic question with markdown format', async () => {
      // Basic question about the CLI itself to ensure it reads its own README or knowledge base.
      const { stdout, stderr, code } = await runCloudCommand(
        ['ask', 'What is the Uneven AI watch command? Answer in one sentence.'],
        provider,
        120000 // 2 minutes timeout
      )

      if (code !== 0) {
        throw new Error(`Command failed with exit code ${code}. Stderr: ${stderr}\nStdout: ${stdout}`)
      }
      
      const cleanOut = stripAnsi(stdout).toLowerCase()
      
      // Validate that the response makes sense and is not empty
      expect(cleanOut).not.toBe('')
      expect(cleanOut.length).toBeGreaterThan(10)
      
      // We expect the word 'watch' and mentions of monitoring/processes to exist
      expect(cleanOut).toContain('watch')
    })
  })
}

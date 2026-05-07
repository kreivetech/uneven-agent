import { describe, it, expect } from '@jest/globals'
import { runCloudCommand, stripAnsi } from './cloud-test-utils.js'

export function runAskfTests(provider: string) {
  describe(`[${provider}] CLI: askf`, () => {
    it('should generate an action plan for a simple code task', async () => {
      // Ask to create a basic function
      const { stdout, stderr, code } = await runCloudCommand(
        ['askf', 'Create a file named math-utils.js with an addition function and export it.'],
        provider,
        150000 // 2.5 minutes timeout
      )

      if (code !== 0) {
        throw new Error(`Command failed with exit code ${code}. Stderr: ${stderr}\nStdout: ${stdout}`)
      }
      
      const cleanOut = stripAnsi(stdout).toLowerCase()
      
      // Validate that it proposes an action plan and mentions the requested file
      expect(cleanOut).not.toBe('')
      expect(cleanOut).toContain('math-utils')
      
      // Validate that it identified the need to create/edit the file
      // depending on how the CLI returns the plan
      expect(cleanOut).toMatch(/create|created|creating|plan|action/)
    })
  })
}

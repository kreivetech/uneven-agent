import { describe, it, expect } from '@jest/globals'
import { runCloudCommand, stripAnsi } from './cloud-test-utils.js'

export function runReviewTests(provider: string) {
  describe(`[${provider}] CLI: review`, () => {
    it('should review code and output markdown report', async () => {
      // Simulate a review in the current directory (will use staged or project diff)
      const { stdout, code } = await runCloudCommand(
        ['review', '--provider', provider, '--report'],
        provider,
        180000
      )

      expect(code).toBe(0)
      const cleanOut = stripAnsi(stdout).toLowerCase()
      
      expect(cleanOut).not.toBe('')
      // There might not be commits to review, but if it runs, it should return either "No changes to review" or a report
      expect(cleanOut).toMatch(/review|changes|issues|suggestions|no changes to review/)
    })
  })
}

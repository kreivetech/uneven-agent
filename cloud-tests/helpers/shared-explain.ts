import { describe, it, expect } from '@jest/globals'
import { runCloudCommand, stripAnsi } from './cloud-test-utils.js'

export function runExplainTests(provider: string) {
  describe(`[${provider}] CLI: explain`, () => {
    it('should correctly explain the purpose of a specified file', async () => {
      // Ask to explain the application's own index file
      const { stdout, code } = await runCloudCommand(
        ['explain', 'src/main.py'],
        provider,
        120000
      )

      expect(code).toBe(0)
      
      const cleanOut = stripAnsi(stdout).toLowerCase()
      
      expect(cleanOut).not.toBe('')
      // Expect the explanation to mention common programming or security terms
      expect(cleanOut).toMatch(/python|sqlite|database|sql|injection|secret|aws|key|code|function/)
    })
  })
}

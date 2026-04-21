import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as path from 'path'

// Import the actual mock functions being used by the system
import { storeDocumentsBatch, isNativeAvailable } from '../../src/infrastructure/adapters/bridge.js'
import { Uneven } from '../../src/application/orchestration/engine/index.js'

/**
 * data-privacy-headers.test.ts
 * 
 * Verifies that sensitive headers in CSV/Excel/DB are masked during indexing.
 */

describe('Integration: Data Privacy Headers', () => {
  let helper: IntegrationTestHelper

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-priv')
    await helper.setup()
    
    // Reset the global mock states
    ;(storeDocumentsBatch as any).mockClear()
    ;(isNativeAvailable as any).mockReturnValue(true)
  })

  it('redacts sensitive columns in CSV files during indexing', async () => {
    // 1. Create a CSV with sensitive headers
    const csvContent = 
"id,username,password,auth_token,email\n" +
"1,user1,pass123,secret_token_1,user1@example.com\n" +
"2,user2,qwerty,secret_token_2,user2@example.com"

    await helper.createFile('sensitive.csv', csvContent)

    // 2. Initialize Uneven with indexing config
    const config = helper.makeConfig({
      knowledge: {
        dirs: [helper.workspace]
      },
      security: {
        blockedColumns: ['password', 'auth_token']
      }
    })

    const engine = new Uneven(config, helper.workspace)
    await engine.init()

    // 3. Run indexing
    await engine.index()

    // 4. Verify that the stored content is redacted
    expect(storeDocumentsBatch).toHaveBeenCalled()
    
    const calls = (storeDocumentsBatch as any).mock.calls
    const allContents = calls.flatMap((c: any) => c[2]) // index 2 is contents array

    const csvOutput = allContents.find((c: string) => c.includes('## CSV Data'))
    expect(csvOutput).toBeDefined()
    expect(csvOutput).toContain('***REDACTED***')
    expect(csvOutput).not.toContain('pass123')
    expect(csvOutput).not.toContain('secret_token_1')
    
    // Non-sensitive data should remain
    expect(csvOutput).toContain('user1@example.com')
    expect(csvOutput).toContain('username')

    await engine.stop()
  })

  it('redacts sensitive columns using wildcards', async () => {
    const csvWithKeys = "id,api_key,client_secret\n1,SECRET_VAL,SK_999"
    await helper.createFile('keys.csv', csvWithKeys)

    const config = helper.makeConfig({
      knowledge: { dirs: [helper.workspace] },
      security: { blockedColumns: ['*key', '*secret'] }
    })

    const engine = new Uneven(config, helper.workspace)
    await engine.init()
    await engine.index()

    const calls = (storeDocumentsBatch as any).mock.calls
    const allContents = calls.flatMap((c: any) => c[2])
    const output = allContents.find((c: string) => c.includes('keys.csv'))
    
    expect(output).toContain('***REDACTED***')
    expect(output).not.toContain('SECRET_VAL')
    expect(output).not.toContain('SK_999')

    await engine.stop()
  })
})

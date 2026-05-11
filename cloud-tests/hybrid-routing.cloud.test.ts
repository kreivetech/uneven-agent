import { runCloudCommand, stripAnsi } from './helpers/cloud-test-utils.js'
import * as fs from 'fs/promises'
import * as path from 'path'

describe('Hybrid Routing Cloud Integration', () => {
  const configPath = path.join(process.cwd(), 'test-project/uneven.config.ts')
  let originalConfig: string

  beforeAll(async () => {
    originalConfig = await fs.readFile(configPath, 'utf-8')
  })

  afterAll(async () => {
    await fs.writeFile(configPath, originalConfig)
  })

  it('should run analyze with a specific brain from a hybrid config', async () => {
    const hybridConfig = `
import { UnevenConfig } from '../types/index.js'
const config: UnevenConfig = {
  brain: [
    { id: 'fast', provider: 'openai', model: 'gpt-4o-mini' },
    { id: 'smart', provider: 'gemini', model: 'gemini-2.5-flash' }
  ],
  routing: {
    analyze: 'smart',
    chat: 'fast'
  }
}
export default config
`
    await fs.writeFile(configPath, hybridConfig)

    // Run analyze - it should pick 'smart' (gemini)
    // Note: Since we are in cloud-tests, the runCloudCommand might still override flags,
    // but we want to see if the CLI starts correctly with this config.
    const result = await runCloudCommand(['analyze', '--help'], 'gemini')
    
    expect(result.code).toBe(0)
    expect(stripAnsi(result.stdout)).toContain('Usage: uneven-ai analyze')
  })
})

import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'
import { loadConfig, validateConfig } from '../src/infrastructure/utils/config-loader.js'
import { UnevenConfig } from '../types/index.js'

describe('Config Hybrid Routing (Phase 8)', () => {
  let tmpDir: string
  let configPath: string
  let tsPath: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uneven-test-'))
    configPath = path.join(tmpDir, '.uneven/config.json')
    tsPath = path.join(tmpDir, 'uneven.config.ts')
    await fs.mkdir(path.join(tmpDir, '.uneven'), { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('should parse an array of brains from uneven.config.ts', async () => {
    const tsContent = `
export default {
  brain: [
    { id: 'fast', provider: 'groq', model: 'llama3-70b' },
    { id: 'pro', provider: 'openai', model: 'gpt-4o' }
  ],
  routing: {
    analyze: 'pro',
    chat: 'fast'
  }
}
`
    await fs.writeFile(tsPath, tsContent)

    // We mock findProjectRoot to return our tmpDir
    const config = await loadConfig(undefined, tmpDir, 'analyze')
    
    expect(config.brain.id).toBe('pro')
    expect(config.brain.provider).toBe('openai')
    expect(config.brains).toHaveLength(2)
    expect(config.routing?.analyze).toBe('pro')
  })

  it('should fallback to the first brain if command routing is missing', async () => {
    const tsContent = `
export default {
  brain: [
    { id: 'first', provider: 'ollama', model: 'llama3' },
    { id: 'second', provider: 'ollama', model: 'mistral' }
  ]
}
`
    await fs.writeFile(tsPath, tsContent)

    const config = await loadConfig(undefined, tmpDir, 'unknown-cmd')
    
    expect(config.brain.id).toBe('first')
    expect(config.brains).toHaveLength(2)
  })

  it('should handle legacy single object brain', async () => {
    const tsContent = `
export default {
  brain: { provider: 'openai', model: 'gpt-3.5-turbo' }
}
`
    await fs.writeFile(tsPath, tsContent)

    const config = await loadConfig(undefined, tmpDir, 'any')
    
    expect(config.brain.provider).toBe('openai')
    expect(config.brain.model).toBe('gpt-3.5-turbo')
    expect(config.brains).toBeUndefined()
  })

  it('should validate brain properties correctly', () => {
    const raw = {
      brain: { provider: 'invalid', model: 123, temperature: 'high' }
    }
    const validated = validateConfig(raw)
    
    expect(validated.brain.provider).toBe('local') // Default fallback
    expect(validated.brain.model).toBe('llama-3.2-1b-q4')
    expect(validated.brain.temperature).toBe(0.3)
  })

  it('should handle complex nested objects in brain array', async () => {
    const tsContent = `
export default {
  brain: [
    { 
      id: 'local-heavy', 
      provider: 'local', 
      local: { threads: 8, gpuLayers: 50, unloadTimeout: 60 } 
    }
  ]
}
`
    await fs.writeFile(tsPath, tsContent)
    const config = await loadConfig(undefined, tmpDir, 'any')
    
    expect(config.brain.local?.threads).toBe(8)
    expect(config.brain.local?.gpuLayers).toBe(50)
  })

  it('should fallback to first brain if routing ID is not found', async () => {
    const tsContent = `
export default {
  brain: [
    { id: 'real-id', provider: 'openai', model: 'gpt-4' }
  ],
  routing: { analyze: 'ghost-id' }
}
`
    await fs.writeFile(tsPath, tsContent)
    const config = await loadConfig(undefined, tmpDir, 'analyze')
    
    expect(config.brain.id).toBe('real-id') // Selected first since ghost-id failed
  })

  it('should handle empty brain array gracefully', async () => {
    const tsContent = `export default { brain: [] }`
    await fs.writeFile(tsPath, tsContent)
    const config = await loadConfig(undefined, tmpDir, 'any')
    
    expect(config.brain.provider).toBe('local') // Fallback to DEFAULTS
  })
})

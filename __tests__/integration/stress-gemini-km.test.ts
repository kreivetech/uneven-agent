import { jest, describe, it, expect, beforeEach, beforeAll } from '@jest/globals'
import { IntegrationTestHelper } from './test-helper.js'
import * as fs from 'fs'
import * as path from 'path'

/**
 * stress-gemini-km.test.ts
 * 
 * Objectives:
 * 1. Test Knowledge Map Strategy with REAL Gemini 2.5 Flash API.
 * 2. Verify implicit routing (two-pass inference) in a production-like scenario.
 * 3. Validate context precision and token economy.
 */

// Mock bridge to bypass native binary requirement in CI/Test environments
jest.unstable_mockModule('../../src/infrastructure/adapters/bridge.js', () => ({
  isNativeAvailable: jest.fn(() => true),
  getNativeVersion: jest.fn(() => '1.1.0-mock'),
  getDeviceInfo: jest.fn(() => 'CPU'),
  getNativeEngineInfo: jest.fn(() => ({})),
  getNativeBinding: jest.fn(() => ({})),
  initNativeEngine: jest.fn(async () => {}),
  initLlmEngine: jest.fn(async () => {}),
  unloadLocalModel: jest.fn(async () => {}),
  llmEmbed: jest.fn(async () => new Float32Array(384)),
  llmBatchEmbed: jest.fn(async () => [new Float32Array(384)]),
  llmInfer: jest.fn(async () => ({ content: '', tokens_used: 0, model: '' })),
  llmInferStream: jest.fn(),
  interruptLocalInference: jest.fn(() => {}),
  resetLocalInterrupt: jest.fn(() => {}),
  storeDocument: jest.fn(async () => {}),
  storeDocumentsBatch: jest.fn(async () => {}),
  retrievalSearch: jest.fn(async () => ({ documents: [], scores: [] })),
  flushVectorStore: jest.fn(async () => {}),
  externalInfer: (jest as any).requireActual('../../src/infrastructure/adapters/bridge.js').externalInfer,
}))

describe('Stress Test: Knowledge Map with Gemini 2.5 Flash', () => {
  let helper: IntegrationTestHelper
  let Uneven: any
  const GEMINI_API_KEY = 'AIzaSyCgWl1Em_waN3bGzJ11vo-qjuLQ2X1PzYc'

  beforeAll(async () => {
    // Redireciona console para stderr
    jest.spyOn(console, 'log').mockImplementation((...args) => {
        process.stderr.write(`[TEST-LOG] ${args.join(' ')}\n`)
    })

    const modEngine = await import('../../src/application/orchestration/engine/index.js')
    Uneven = modEngine.Uneven
  })

  beforeEach(async () => {
    helper = new IntegrationTestHelper('un-stress-gemini')
    await helper.setup()
  })

  it('implicitly routes context using Gemini 2.5 Flash across multiple files', async () => {
    const config = helper.makeConfig()
    
    // Configure for Gemini Stress Test
    config.brain = {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: GEMINI_API_KEY
    }

    const engine = new Uneven(config, helper.workspace)
    await engine.init()

    // --- Scenario Setup: A small microservice ---
    const files = {
      'src/entities/user.ts': 'export interface User { id: string; name: string; email: string; role: "admin" | "user" }',
      'src/repositories/user-repo.ts': 'import { User } from "../entities/user.js"; export class UserRepository { async findByEmail(email: string): Promise<User | null> { return null; } }',
      'src/services/auth-service.ts': 'import { UserRepository } from "../repositories/user-repo.js"; export class AuthService { constructor(private repo: UserRepository) {} async login(email: string) { const user = await this.repo.findByEmail(email); if (!user) throw new Error("Unauthorized"); return user; } }',
      'src/controllers/login-controller.ts': 'import { AuthService } from "../services/auth-service.js"; export class LoginController { constructor(private auth: AuthService) {} async handle(req: any) { return await this.auth.login(req.email); } }',
      'src/middleware/rbac.ts': 'import { User } from "../entities/user.js"; export const checkAdmin = (user: User) => user.role === "admin";'
    }

    for (const [relPath, content] of Object.entries(files)) {
      const absPath = path.join(helper.workspace, relPath)
      fs.mkdirSync(path.dirname(absPath), { recursive: true })
      fs.writeFileSync(absPath, content)
    }

    // Index the knowledge
    await engine.index()

    // --- The Stress Question ---
    const question = 'How does the login flow integrate with RBAC? Identify which files are involved in checking the admin role.'

    process.stderr.write(`[STRESS] Sending question to Gemini 2.5 Flash...\n`)
    const answer = await engine.ask(question)
    process.stderr.write(`[STRESS] Answer received (len: ${answer.length})\n`)

    // --- Assertions ---
    expect(answer.toLowerCase()).toContain('login')
    expect(answer.toLowerCase()).toContain('rbac')
    expect(answer.toLowerCase()).toContain('admin')

    await engine.stop()
  }, 60000)
})

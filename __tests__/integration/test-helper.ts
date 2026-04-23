import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

/**
 * IntegrationTestHelper
 * 
 * Manages a temporary workspace for integration tests.
 */
export class IntegrationTestHelper {
  workspace: string

  constructor(prefix: string) {
    this.workspace = path.join(os.tmpdir(), `${prefix}-${Math.random().toString(36).slice(2, 10)}`)
  }

  async setup() {
    if (fs.existsSync(this.workspace)) {
      fs.rmSync(this.workspace, { recursive: true, force: true })
    }
    fs.mkdirSync(this.workspace, { recursive: true })
    
    // Create basic structure
    fs.mkdirSync(path.join(this.workspace, 'src'), { recursive: true })
    fs.mkdirSync(path.join(this.workspace, '.uneven/logs'), { recursive: true })
    fs.mkdirSync(path.join(this.workspace, '.uneven/session'), { recursive: true })
  }

  async createFile(relPath: string, content: string): Promise<string> {
    const fullPath = path.join(this.workspace, relPath)
    const dir = path.dirname(fullPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(fullPath, content, 'utf-8')
    return fullPath
  }

  async readFile(relPath: string): Promise<string> {
    return fs.readFileSync(path.join(this.workspace, relPath), 'utf-8')
  }

  async exists(relPath: string): Promise<boolean> {
    return fs.existsSync(path.join(this.workspace, relPath))
  }

  makeConfig(overrides: any = {}) {
    return {
      watch: {
        autoFix: true,
        terminal: 'node --version',
        ...overrides.watch
      },
      knowledge: {
        dirs: [this.workspace],
        ...overrides.knowledge
      },
      security: {
        ...overrides.security
      },
      brain: {
        provider: 'local',
        model: 'maria-standard',
        ...overrides.brain
      },
      log: {
        path: path.join(this.workspace, '.uneven/logs/test.md'),
        ...overrides.log
      }
    } as any
  }
}

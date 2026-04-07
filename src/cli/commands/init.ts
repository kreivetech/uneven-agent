/**
 * Init command
 *
 * Create timoro.config.ts and initialize project
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'

const DEFAULT_CONFIG = `import { TimoroConfig } from 'timoro'

const config: TimoroConfig = {
  brain: {
    provider: 'local',
    model: 'llama3.2',
    temperature: 0.3,
    maxTokens: 2048,
  },

  knowledge: {
    dirs: ['./src', './docs'],
    // TIMORO_SECURITY_CONTEXT.md must be the first entry — loaded with highest priority
    // TIMORO_FOR_LLM_AGENTS.md teaches external agents (Claude, Copilot) how to coexist
    files: [
      './TIMORO_SECURITY_CONTEXT.md',
      './TIMORO_FOR_LLM_AGENTS.md',
      './README.md',
    ],
    urls: [],
  },

  watch: {
    terminal: 'npm run dev',
    autoFix: true,
    confirmBeforeFix: false,
    dirs: ['./src'],
  },

  pentester: {
    enabled: false,
    mode: 'static',
    static: {
      owasp: true,
      secrets: true,
      dependencies: true,
      injections: true,
      headers: true,
    },
    severity: 'medium',
  },

  log: {
    path: './.timoro/log.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config
`

export async function initCommand(): Promise<void> {
  const spinner = ora('Initializing Timoro...').start()

  try {
    // Create .timoro directory
    await fs.mkdir('.timoro', { recursive: true })
    await fs.mkdir('.timoro/cache', { recursive: true })
    spinner.text = 'Created .timoro directory'

    // Create config file
    const configPath = path.join(process.cwd(), 'timoro.config.ts')
    try {
      await fs.access(configPath)
      spinner.warn('timoro.config.ts already exists')
    } catch {
      await fs.writeFile(configPath, DEFAULT_CONFIG)
      spinner.text = 'Created timoro.config.ts'
    }

    // Create gitignore entries
    const gitignorePath = path.join(process.cwd(), '.gitignore')
    try {
      const gitignore = await fs.readFile(gitignorePath, 'utf-8')
      if (!gitignore.includes('.timoro')) {
        await fs.appendFile(gitignorePath, '\n# Timoro files\n.timoro/\nmodels/\n# Session state — machine-generated, not for version control\n.timoro/session.json\n')
        spinner.text = 'Updated .gitignore'
      }
    } catch {
      await fs.writeFile(
        gitignorePath,
        '# Timoro files\n.timoro/\nmodels/\n'
      )
      spinner.text = 'Created .gitignore'
    }

    spinner.succeed(chalk.green('✓ Timoro initialized successfully!'))
    console.log('\nNext steps:')
    console.log('  1. Edit timoro.config.ts to configure')
    console.log('  2. Run: timoro index')
    console.log('  3. Run: timoro start\n')
  } catch (error) {
    spinner.fail(chalk.red('✗ Initialization failed'))
    throw error
  }
}

import { UnevenConfig } from './types/index.js'

const config: UnevenConfig = {
  brain: {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    temperature: 0.3,
    maxTokens: 50000,
  },

  knowledge: {
    dirs: ['./linux/kernel/sched'],
    files: [],
    urls: [],
    // database configuration and zero-trust whitelist (required for 'uneven analyze')
    // db: {
    //   url: 'postgresql://user:pass@localhost:5432/mydb',
    //   allowedTables: ['users', 'orders'],
    // },
  },

  // data privacy and masking (sensitive data never leaves your machine)
  // security: {
  //   mask: ['password', 'ssn', 'salary'],
  //   block: ['secrets'],
  // },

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
    path: './.uneven/log.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config

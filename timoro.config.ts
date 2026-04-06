import { TimoroConfig } from 'timoro'

const config: TimoroConfig = {
  brain: {
    provider: 'local',
    model: 'llama3.2',
    temperature: 0.3,
    maxTokens: 2048,
  },

  knowledge: {
    dirs: ['./src', './docs'],
    files: ['./README.md'],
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

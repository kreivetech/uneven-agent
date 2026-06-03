import { UnevenConfig } from './types/index.js'

const config: UnevenConfig = {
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

  zeroday: {
    enabled: true,
    dirs: ['./src'],
    lowCpuMode: false,
  },

  log: {
    path: './.uneven/log.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config

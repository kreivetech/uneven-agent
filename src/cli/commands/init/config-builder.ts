export function defaultModelFor(provider: string, localModelId?: string): string {
  if (provider === 'local' && localModelId) return localModelId
  const MAP: Record<string, string> = {
    local:    'llama-3.2-1b-q4',
    ollama:   'llama4',
    claude:   'claude-sonnet-4-6',
    openai:   'gpt-4o-mini',
    gemini:   'gemini-2.5-flash',
    deepseek: 'deepseek-chat',
    mistral:  'mistral-large-latest',
    groq:     'llama-3.3-70b-versatile',
  }
  return MAP[provider] ?? 'gemini-2.5-flash'
}

export function makeConfig(provider: string, threads: number, gpuLayers: number, localModelId?: string): string {
  const model = defaultModelFor(provider, localModelId)

  const envVar =
    provider === 'claude'   ? 'ANTHROPIC_API_KEY' :
    provider === 'openai'   ? 'OPENAI_API_KEY' :
    provider === 'gemini'   ? 'GOOGLE_API_KEY' :
    provider === 'deepseek' ? 'DEEPSEEK_API_KEY' :
    provider === 'mistral'  ? 'MISTRAL_API_KEY' :
    provider === 'groq'     ? 'GROQ_API_KEY' :
    null

  const apiKeyLine = envVar
    ? `\n    apiKey: process.env.${envVar},  // export ${envVar}=...`
    : ''

  return `/// <reference types="node" />
import { UnevenConfig } from 'uneven-ai'

const config: UnevenConfig = {
  // The primary brain used for current command sessions
  brain: {
    provider: '${provider}',
    model: '${model}',${apiKeyLine}
    temperature: 0.3,
    maxTokens: 2048,
    local: {
      threads: ${threads},
      gpuLayers: ${gpuLayers},
      unloadTimeout: 10,
    },
  },

  // For hybrid routing (multiple brains), rename this key to "brain" (requires Pro/Team plan):
  // brain_multiple: [
  //   { id: 'local-heavy', provider: 'local', model: 'llama-3.2-3b', local: { threads: 6, gpuLayers: 32 } },
  //   { id: 'fast-cloud', provider: 'gemini', model: 'gemini-2.5-flash' }
  // ],

  // Explicit routing of CLI commands to specific brain IDs (requires hybrid routing above)
  // routing: {
  //   analyze: 'fast-cloud',
  //   review: 'local-heavy',
  // },

  // Codebase and data sources context for the AI
  knowledge: {
    dirs: ['./src'],
    files: ['./README.md'],
    urls: [],
    // Zero-Trust database connection
    db: {
      url: 'postgresql://user:pass@localhost:5432/db',
      allowedTables: ['users', 'orders'],
    },
  },

  // Watch mode configuration (runs on file change / compilation error detection)
  watch: {
    terminal: 'npm run dev',
    terminals: [], // Multiple commands to watch (e.g., frontend + backend dev servers)
    autoFix: true,
    confirmBeforeFix: false,
    alertOnly: false,
    dirs: ['./src'],
    ignorePatterns: ['**/node_modules/**', '**/dist/**'],
  },

  // Independent proactive fixing service settings (observes file saves)
  proactive: {
    enabled: false,
    autoFix: false,
    confirmBeforeFix: true,
    dirs: ['./src'],
    ignore: ['**/*.test.ts'],
  },

  // Security testing and pentesting configuration (static & active scan)
  pentester: {
    enabled: false,
    mode: 'static', // 'static' or 'active'
    target: 'http://localhost:3000', // Target URL for active pentesting
    severity: 'medium', // Report issues matching or exceeding this level
    static: {
      owasp: true,
      secrets: true,
      dependencies: true,
      injections: true,
      headers: true,
    },
    active: {
      sqlInjection: true,
      xssReflected: true,
      idor: true,
      directoryTraversal: true,
      hiddenRoutes: true,
    },
    network: {
      timeout: 5000,
      followRedirects: true,
      rateLimit: 10,
    },
  },

  // Data privacy and masking policies for DB, CSV, and Excel sources
  security: {
    mask: ['password', 'token', 'secret', 'key'], // Redact these columns in DB results
    block: [], // Hide these tables entirely from the AI
    reportRedactions: true, // Redact sensitive information from final reports
  },

  // External integration endpoint for Slack/Discord bots (starts a local API server)
  // To enable, rename this key to "remoteShell":
  // remoteShell_config: {
  //   port: 4242,
  //   secret: 'some-random-bearer-token',
  //   rateLimit: { requestsPerMinute: 30, burst: 5 },
  //   cors: { allowedOrigins: ['*'] }
  // },

  // Slack or Discord incoming webhook notifications
  notifications: {
    webhookUrl: '', // Add Slack or Discord webhook URL here
    minSeverity: 'error',
    rateLimit: 10, // Max notifications per minute to prevent spam
  },

  // CLI execution and audit logger settings
  log: {
    path: './.uneven/logs/main.md',
    append: true,
    includeTimestamp: true,
    includeDiff: true,
  },
}

export default config
`
}

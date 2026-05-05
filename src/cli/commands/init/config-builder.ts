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

  knowledge: {
    dirs: ['./src'],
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
      headers: true,
    },
    severity: 'medium',
  },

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

/**
 * Timoro TypeScript public API types
 */

export interface BrainConfig {
  provider: 'local' | 'openai' | 'claude' | 'gemini' | 'ollama'
  model: string
  apiKey?: string
  temperature?: number
  maxTokens?: number
}

export interface DbConfig {
  url?: string
  tables?: string[]
}

export interface KnowledgeConfig {
  dirs?: string[]
  files?: string[]
  db?: DbConfig
  urls?: string[]
  externalProject?: string
}

export interface BruteforceConfig {
  enabled?: boolean
  endpoints?: string[]
  wordlist?: string
  detectRateLimit?: boolean
  jwtWeak?: boolean
  sessionExpiry?: boolean
  rateLimit?: number
}

export interface FirewallConfig {
  enabled?: boolean
  portScan?: boolean
  cors?: boolean
  csp?: boolean
  ssl?: boolean
  hsts?: boolean
  xFrameOptions?: boolean
}

export interface ActiveConfig {
  sqlInjection?: boolean
  xssReflected?: boolean
  idor?: boolean
  directoryTraversal?: boolean
  hiddenRoutes?: boolean
}

export interface NetworkConfig {
  timeout?: number
  followRedirects?: boolean
  rateLimit?: number
}

export interface PentesterConfig {
  enabled?: boolean
  mode?: 'static' | 'active'
  target?: string
  realtime?: boolean
  bruteforce?: BruteforceConfig
  firewall?: FirewallConfig
  static?: {
    owasp?: boolean
    secrets?: boolean
    dependencies?: boolean
    injections?: boolean
    headers?: boolean
  }
  active?: ActiveConfig
  network?: NetworkConfig
  severity?: 'low' | 'medium' | 'high' | 'critical'
}

export interface WatchConfig {
  terminal?: string
  autoFix?: boolean
  confirmBeforeFix?: boolean
  alertOnly?: boolean
  dirs?: string[]
}

export interface LogConfig {
  path?: string
  append?: boolean
  includeTimestamp?: boolean
  includeDiff?: boolean
}

export interface TimoroConfig {
  brain: BrainConfig
  knowledge?: KnowledgeConfig
  watch?: WatchConfig
  pentester?: PentesterConfig
  log?: LogConfig
}

export interface ErrorEvent {
  file: string
  line: number
  column: number
  message: string
  stackTrace: string
}

export interface FixSuggestion {
  file: string
  line: number
  before: string
  after: string
  confidence: number
  explanation: string
}

export interface SecurityFinding {
  severity: 'low' | 'medium' | 'high' | 'critical'
  type: string
  file?: string
  line?: number
  description: string
  recommendation: string
}

export interface IndexStats {
  totalDocuments: number
  totalChunks: number
  diskSize: number
}

export interface RetrievalResult {
  documents: string[]
  scores: number[]
}

export type EventType =
  | 'error-detected'
  | 'fix-applied'
  | 'pentest-finding'
  | 'indexed'
  | 'warning'
  | 'info'
  | 'watch-started'
  | 'stopped'
  | 'initialized'

export interface TimoroEvent {
  type: EventType
  timestamp: Date
  data: unknown
}

export interface TimoroEventHandler {
  (event: TimoroEvent): void | Promise<void>
}

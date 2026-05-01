import * as fs from 'fs/promises'
import * as path from 'path'
import type { BrainConfig } from '../../../types/index.js'

// Keys: "<provider>/<model-prefix>" (longest match wins) or "<provider>/*"
// Values: USD / 1 000 tokens

// Prices: USD / 1 000 input tokens (standard, non-batch). Updated 2026-05.
// Order matters: resolveRate() returns the first prefix match, so more
// specific prefixes (longer strings) must come before generic ones.
const COST_TABLE: Array<{ provider: string; modelPrefix: string; usdPer1k: number }> = [
  // OpenAI — embedding models
  { provider: 'openai', modelPrefix: 'text-embedding-3-small',   usdPer1k: 0.000020 },
  { provider: 'openai', modelPrefix: 'text-embedding-3-large',   usdPer1k: 0.000130 },
  { provider: 'openai', modelPrefix: 'text-embedding-ada-002',   usdPer1k: 0.000100 },
  // OpenAI — GPT-5.x (current generation, specific before generic)
  { provider: 'openai', modelPrefix: 'gpt-5.5-pro',              usdPer1k: 0.030000 },
  { provider: 'openai', modelPrefix: 'gpt-5.5',                  usdPer1k: 0.005000 },
  { provider: 'openai', modelPrefix: 'gpt-5.4-pro',              usdPer1k: 0.030000 },
  { provider: 'openai', modelPrefix: 'gpt-5.4-mini',             usdPer1k: 0.000750 },
  { provider: 'openai', modelPrefix: 'gpt-5.4-nano',             usdPer1k: 0.000200 },
  { provider: 'openai', modelPrefix: 'gpt-5.4',                  usdPer1k: 0.002500 },
  // OpenAI — GPT-4.x (still widely used)
  { provider: 'openai', modelPrefix: 'gpt-4o-mini',              usdPer1k: 0.000150 },
  { provider: 'openai', modelPrefix: 'gpt-4o',                   usdPer1k: 0.002500 },
  { provider: 'openai', modelPrefix: 'gpt-4.1-mini',             usdPer1k: 0.000400 },
  { provider: 'openai', modelPrefix: 'gpt-4.1-nano',             usdPer1k: 0.000100 },
  { provider: 'openai', modelPrefix: 'gpt-4.1',                  usdPer1k: 0.002000 },
  // OpenAI — reasoning models
  { provider: 'openai', modelPrefix: 'o4-mini',                  usdPer1k: 0.001100 },
  { provider: 'openai', modelPrefix: 'o3-mini',                  usdPer1k: 0.001100 },
  { provider: 'openai', modelPrefix: 'o3',                       usdPer1k: 0.002000 },
  { provider: 'openai', modelPrefix: 'o1',                       usdPer1k: 0.015000 },
  { provider: 'openai', modelPrefix: '*',                        usdPer1k: 0.002500 },

  // Claude (Anthropic) — current generation (claude-X-Y prefix catches all point releases)
  { provider: 'claude', modelPrefix: 'claude-opus-4',            usdPer1k: 0.005000 },
  { provider: 'claude', modelPrefix: 'claude-sonnet-4',          usdPer1k: 0.003000 },
  { provider: 'claude', modelPrefix: 'claude-haiku-4',           usdPer1k: 0.001000 },
  // Claude — legacy (3.x series, still available)
  { provider: 'claude', modelPrefix: 'claude-3-7-sonnet',        usdPer1k: 0.003000 },
  { provider: 'claude', modelPrefix: 'claude-3-5-sonnet',        usdPer1k: 0.003000 },
  { provider: 'claude', modelPrefix: 'claude-3-5-haiku',         usdPer1k: 0.000800 },
  { provider: 'claude', modelPrefix: 'claude-3-opus',            usdPer1k: 0.015000 },
  { provider: 'claude', modelPrefix: '*',                        usdPer1k: 0.003000 },

  // Gemini (Google) — Gemini 3.x preview (specific before generic)
  { provider: 'gemini', modelPrefix: 'gemini-3.1-flash-lite',    usdPer1k: 0.000250 },
  { provider: 'gemini', modelPrefix: 'gemini-3.1-flash',         usdPer1k: 0.000750 },
  { provider: 'gemini', modelPrefix: 'gemini-3.1-pro',           usdPer1k: 0.002000 },
  { provider: 'gemini', modelPrefix: 'gemini-3-flash',           usdPer1k: 0.000500 },
  // Gemini 2.5 (GA — stable)
  { provider: 'gemini', modelPrefix: 'gemini-2.5-flash-lite',    usdPer1k: 0.000100 },
  { provider: 'gemini', modelPrefix: 'gemini-2.5-flash',         usdPer1k: 0.000300 },
  { provider: 'gemini', modelPrefix: 'gemini-2.5-pro',           usdPer1k: 0.001250 },
  // Gemini — embedding models
  { provider: 'gemini', modelPrefix: 'gemini-embedding-2',       usdPer1k: 0.000200 },
  { provider: 'gemini', modelPrefix: 'gemini-embedding-001',     usdPer1k: 0.000150 },
  { provider: 'gemini', modelPrefix: 'text-embedding-004',       usdPer1k: 0.000025 },
  { provider: 'gemini', modelPrefix: '*',                        usdPer1k: 0.000300 },

  { provider: 'ollama', modelPrefix: '*',                        usdPer1k: 0        },
  { provider: 'local',  modelPrefix: '*',                        usdPer1k: 0        },
]

// Approximate local/Ollama embedding speed: chunks per second (conservative)
const LOCAL_CHUNKS_PER_SEC = 2
// API embedding speed: chunks per second (conservative, including network RTT)
const API_CHUNKS_PER_SEC   = 8

// TARGET_CHUNK_SIZE from chunker.ts (1024 tokens ≈ 4096 chars)
const CHARS_PER_CHUNK = 4096
const TOKENS_PER_CHUNK = 1024

export const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024   // 2 MB
export const HARD_SKIP_BYTES        = 50 * 1024 * 1024  // 50 MB — always skip

export interface FilePlan {
  filePath:      string
  sizeBytes:     number
  estimatedChunks: number
  estimatedTokens: number
  isLarge:       boolean
  isHardSkip:    boolean
}

export interface IndexPlan {
  files:          FilePlan[]
  totalFiles:     number
  largeFiles:     FilePlan[]
  hardSkipFiles:  FilePlan[]
  totalChunks:    number
  totalTokens:    number
  estimatedSecs:  number
  estimatedUsd:   number
  provider:       string
  model:          string
  isFree:         boolean
}

export class IndexPlanner {
  private maxFileBytes: number

  constructor(maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
    this.maxFileBytes = maxFileBytes
  }

  async plan(filePaths: string[], brain: BrainConfig): Promise<IndexPlan> {
    const rate = this.resolveRate(brain)
    const isLocal = brain.provider === 'local' || brain.provider === 'ollama'
    const chunksPerSec = isLocal ? LOCAL_CHUNKS_PER_SEC : API_CHUNKS_PER_SEC

    const filePlans: FilePlan[] = await Promise.all(
      filePaths.map(fp => this.planFile(fp))
    )

    const eligible   = filePlans.filter(f => !f.isHardSkip)
    const totalChunks = eligible.reduce((s, f) => s + f.estimatedChunks, 0)
    const totalTokens = eligible.reduce((s, f) => s + f.estimatedTokens, 0)

    return {
      files:         filePlans,
      totalFiles:    eligible.length,
      largeFiles:    filePlans.filter(f => f.isLarge && !f.isHardSkip),
      hardSkipFiles: filePlans.filter(f => f.isHardSkip),
      totalChunks,
      totalTokens,
      estimatedSecs: Math.ceil(totalChunks / chunksPerSec),
      estimatedUsd:  (totalTokens / 1000) * rate,
      provider:      brain.provider,
      model:         brain.model || '(default)',
      isFree:        rate === 0,
    }
  }

  private async planFile(filePath: string): Promise<FilePlan> {
    try {
      const stat = await fs.stat(filePath)
      const sizeBytes = stat.size
      const isHardSkip = sizeBytes >= HARD_SKIP_BYTES
      const isLarge    = sizeBytes >= this.maxFileBytes && !isHardSkip

      // Estimate based on file size (chars ≈ bytes for UTF-8 ASCII-heavy code)
      const estimatedChunks = Math.max(1, Math.ceil(sizeBytes / CHARS_PER_CHUNK))
      const estimatedTokens = estimatedChunks * TOKENS_PER_CHUNK

      return { filePath, sizeBytes, estimatedChunks, estimatedTokens, isLarge, isHardSkip }
    } catch {
      return {
        filePath, sizeBytes: 0,
        estimatedChunks: 1, estimatedTokens: TOKENS_PER_CHUNK,
        isLarge: false, isHardSkip: false,
      }
    }
  }

  private resolveRate(brain: BrainConfig): number {
    const model = (brain.model ?? '').toLowerCase()
    const provider = brain.provider

    const candidates = COST_TABLE.filter(r => r.provider === provider)
    if (candidates.length === 0) return 0

    for (const row of candidates) {
      if (row.modelPrefix === '*') continue
      if (model.startsWith(row.modelPrefix.toLowerCase())) return row.usdPer1k
    }
    // Fall back to wildcard
    return candidates.find(r => r.modelPrefix === '*')?.usdPer1k ?? 0
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024)             return `${bytes}B`
  if (bytes < 1024 * 1024)     return `${(bytes / 1024).toFixed(1)}KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)}GB`
}

export function formatDuration(secs: number): string {
  if (secs < 60)  return `~${secs}s`
  if (secs < 3600) return `~${Math.ceil(secs / 60)}min`
  return `~${(secs / 3600).toFixed(1)}h`
}

export function formatUsd(usd: number): string {
  if (usd === 0)       return 'free'
  if (usd < 0.000_1)   return `< $0.0001`
  if (usd < 0.01)      return `~$${usd.toFixed(4)}`
  if (usd < 1)         return `~$${usd.toFixed(3)}`
  return `~$${usd.toFixed(2)}`
}

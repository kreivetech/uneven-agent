/**
 * IndexPlanner — pre-scan before indexing
 *
 * Before any file is read or embedded the planner:
 *   1. Stats every file (size)
 *   2. Estimates chunks and tokens
 *   3. Estimates wall-clock time and API cost per brain provider
 *   4. Flags oversized files so the user can skip them
 *
 * Cost rates are kept here so they can be updated as providers change pricing.
 * All rates are USD per 1 000 tokens (input/embedding).
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import type { BrainConfig } from '../../../types/index.js'

// ─── Token cost table ─────────────────────────────────────────────────────────
// Keys: "<provider>/<model-prefix>" (longest match wins) or "<provider>/*"
// Values: USD / 1 000 tokens

const COST_TABLE: Array<{ provider: string; modelPrefix: string; usdPer1k: number }> = [
  // OpenAI — embedding models (cheapest path when user uses embed endpoint)
  { provider: 'openai', modelPrefix: 'text-embedding-3-small',  usdPer1k: 0.00002  },
  { provider: 'openai', modelPrefix: 'text-embedding-3-large',  usdPer1k: 0.00013  },
  { provider: 'openai', modelPrefix: 'text-embedding-ada-002',  usdPer1k: 0.0001   },
  // OpenAI — chat models (used as fallback embed via completion)
  { provider: 'openai', modelPrefix: 'gpt-4o-mini',             usdPer1k: 0.00015  },
  { provider: 'openai', modelPrefix: 'gpt-4o',                  usdPer1k: 0.0025   },
  { provider: 'openai', modelPrefix: 'gpt-3.5',                 usdPer1k: 0.0005   },
  { provider: 'openai', modelPrefix: '*',                       usdPer1k: 0.001    }, // unknown OpenAI model

  // Claude (Anthropic) — no native embed API, tokens billed as input
  { provider: 'claude', modelPrefix: 'claude-haiku',            usdPer1k: 0.0008   },
  { provider: 'claude', modelPrefix: 'claude-sonnet',           usdPer1k: 0.003    },
  { provider: 'claude', modelPrefix: 'claude-opus',             usdPer1k: 0.015    },
  { provider: 'claude', modelPrefix: '*',                       usdPer1k: 0.003    },

  // Gemini (Google)
  { provider: 'gemini', modelPrefix: 'text-embedding-004',      usdPer1k: 0.000025 },
  { provider: 'gemini', modelPrefix: 'gemini-2.5-flash',        usdPer1k: 0.000075 },
  { provider: 'gemini', modelPrefix: 'gemini-2.0-flash',        usdPer1k: 0.000075 },
  { provider: 'gemini', modelPrefix: 'gemini-1.5-flash',        usdPer1k: 0.000075 },
  { provider: 'gemini', modelPrefix: 'gemini-1.5-pro',          usdPer1k: 0.00125  },
  { provider: 'gemini', modelPrefix: 'gemini-1.0-pro',          usdPer1k: 0.0005   },
  { provider: 'gemini', modelPrefix: '*',                       usdPer1k: 0.0001   },

  // Ollama & Local — always free
  { provider: 'ollama', modelPrefix: '*',                       usdPer1k: 0        },
  { provider: 'local',  modelPrefix: '*',                       usdPer1k: 0        },
]

// Approximate local/Ollama embedding speed: chunks per second (conservative)
const LOCAL_CHUNKS_PER_SEC = 2
// API embedding speed: chunks per second (conservative, including network RTT)
const API_CHUNKS_PER_SEC   = 8

// TARGET_CHUNK_SIZE from chunker.ts (1024 tokens ≈ 4096 chars)
const CHARS_PER_CHUNK = 4096
const TOKENS_PER_CHUNK = 1024

// Default per-file size limit (bytes). Files above this are flagged as "large".
export const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024   // 2 MB
export const HARD_SKIP_BYTES        = 50 * 1024 * 1024  // 50 MB — always skip

// ─── Types ────────────────────────────────────────────────────────────────────

export interface FilePlan {
  filePath:      string
  sizeBytes:     number
  estimatedChunks: number
  estimatedTokens: number
  /** true when file is above the large-file threshold */
  isLarge:       boolean
  /** true when file exceeds the hard skip limit (always excluded) */
  isHardSkip:    boolean
}

export interface IndexPlan {
  files:          FilePlan[]
  totalFiles:     number
  largeFiles:     FilePlan[]
  hardSkipFiles:  FilePlan[]
  totalChunks:    number
  totalTokens:    number
  /** Estimated wall-clock time in seconds */
  estimatedSecs:  number
  /** Estimated API cost in USD (0 for local/Ollama) */
  estimatedUsd:   number
  provider:       string
  model:          string
  isFree:         boolean
}

// ─── Main class ───────────────────────────────────────────────────────────────

export class IndexPlanner {
  private maxFileBytes: number

  constructor(maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
    this.maxFileBytes = maxFileBytes
  }

  /**
   * Pre-scan a list of file paths and produce an IndexPlan.
   * Does NOT read file contents — only stats.
   */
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

    // Find the longest matching model prefix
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

// ─── Formatting helpers ───────────────────────────────────────────────────────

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

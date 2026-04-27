/**
 * Native bridge to Rust core via napi-rs
 *
 * ESM-compatible: uses createRequire to load the .node binary
 * (Node.js native addons are CommonJS by nature and cannot be dynamic import()'d).
 *
 * Binary resolution order:
 *   1. prebuilds/{platform}-{arch}/uneven_core.node  ← npm install (no Rust needed)
 *   2. build/Release/uneven_core.node                ← local build (napi build)
 *   3. build/Debug/uneven_core.node                  ← local debug build
 */

import { createRequire } from 'module'
import { resolve, dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { withTimeout, TimeoutError } from '../utils/timeout.js'

// ─── Timeout budgets ──────────────────────────────────────────────────────────
// Embedding: fast pass through the model — 2 min covers cold-start on CPU
const LLM_EMBED_TIMEOUT_MS  = 120_000
// Inference: generating 300-500 tokens on CPU — 3 min
const LLM_INFER_TIMEOUT_MS  = 180_000
// External API calls: network round-trip + generation — 60 s
const LLM_EXTERNAL_TIMEOUT_MS = 60_000

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))

let nativeBinding: any = null

const platform: string = process.platform  // 'linux' | 'darwin' | 'win32'
const arch: string = process.arch          // 'x64' | 'arm64'
const platformKey = `${platform}-${arch}`  // e.g. 'linux-x64', 'darwin-arm64'

// Attempt to resolve project root from multiple possible depths 
// (handles different build structures and refactors)
const possibleRoots = [
  resolve(__dirname, '../../'),    // 2 levels up (dist/core/)
  resolve(__dirname, '../../../'), // 3 levels up (dist/infrastructure/adapters/)
  resolve(__dirname, '../../../../'), // 4 levels up
]

const devBinary = platform === 'win32' 
  ? 'target/release/uneven_core.dll' 
  : platform === 'darwin' 
    ? 'target/release/libuneven_core.dylib' 
    : 'target/release/libuneven_core.so'

let loadedFrom: string | null = null
let loadError: any = null

// Try all possible roots until we find the binary
for (const root of possibleRoots) {
  const bindingPaths = [
    join(root, `prebuilds/${platformKey}/uneven_core.node`),
    join(root, 'build/Release/uneven_core.node'),
    join(root, devBinary),
  ]

  for (const bindingPath of bindingPaths) {
    try {
      if (process.env.UNEVEN_DEBUG) {
        console.debug(`[uneven-ai] Attempting to load native binding: ${bindingPath}`)
      }
      nativeBinding = require(bindingPath)
      loadedFrom = bindingPath
      break
    } catch (e) {
      loadError = e
    }
  }
  if (nativeBinding) break
}

if (nativeBinding) {
  if (process.env.UNEVEN_DEBUG) {
    console.debug(`[uneven-ai] Native binding loaded from: ${loadedFrom}`)
  }
} else {
  console.warn(
    `[uneven-ai] Native binding not found for ${platformKey}. ` +
    `Run 'cargo build --release -p uneven-core' to build locally, ` +
    `or check https://github.com/kreivesler/uneven/releases for prebuilds.`
  )
}

export interface NativeEngine {
  initEngine(config: object, threads: number): Promise<string>
  getVersion(): string
  getEngineInfo(): object
  getDeviceInfo(): string
  initLlmEngine(provider: string, threads: number): Promise<string>
  unloadLocalModel(): Promise<void>
  llmEmbed(text: string): Promise<string>
  llmInfer(prompt: string, maxTokens: number, threads: number, temperature: number, repeatPenalty: number): Promise<string>
  llmInferStream(prompt: string, maxTokens: number, threads: number, temperature: number, repeatPenalty: number, onToken: (err: Error | null, token?: string) => void): Promise<string>
  interruptLocalInference(): void
  resetLocalInterrupt(): void
  retrievalSearch(embedding: number[], topK: number): Promise<{ documents: string[]; scores: number[] }>
  storeDocument(docId: string, docPath: string, docContent: string, docType: string, embedding: number[]): Promise<void>
  flushVectorStore(): Promise<void>
  loadFileContent(path: string): Promise<string>
  externalInfer(prompt: string, provider: string, model: string, maxTokens: number): Promise<string>
}

export function getNativeBinding(): NativeEngine | null {
  return nativeBinding
}

export function isNativeAvailable(): boolean {
  return nativeBinding !== null
}

/**
 * Converts camelCase TypeScript config to snake_case Rust config.
 * Rust's UnevenConfig expects snake_case for several fields.
 */
function toNativeConfig(config: any): any {
  const native: any = {
    project_root: config.projectRoot, // Added anchoring
    brain: {
      provider: config.brain?.provider,
      model: config.brain?.model,
      api_key: config.brain?.apiKey,
      temperature: config.brain?.temperature,
      max_tokens: config.brain?.maxTokens || config.brain?.max_tokens, // fallback
      local: config.brain?.local ? {
        threads: config.brain.local.threads,
        gpu_layers: config.brain.local.gpuLayers,
        unload_timeout: config.brain.local.unloadTimeout,
      } : undefined
    },
    knowledge: {
      dirs: config.knowledge?.dirs || [],
      files: config.knowledge?.files || [],
      urls: config.knowledge?.urls || [],
      external_project: config.knowledge?.externalProject,
    },
    watch: {
      terminal: config.watch?.terminal || 'npm run dev',
      auto_fix: config.watch?.autoFix ?? true,
      confirm_before_fix: config.watch?.confirmBeforeFix ?? false,
      dirs: config.watch?.dirs || [],
    }
  }
  return native
}

export async function initNativeEngine(config: object, threads: number = 4): Promise<void> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    const nativeConfig = toNativeConfig(config)
    await nativeBinding.initEngine(JSON.stringify(nativeConfig), threads)
  } catch (error) {
    throw new Error(`Failed to initialize native engine: ${error}`)
  }
}

export function getNativeVersion(): string {
  if (!nativeBinding) return '0.1.0 (no native binding)'
  return nativeBinding.getVersion()
}

export function getNativeEngineInfo(): object {
  if (!nativeBinding) return { version: '0.1.0', available: false }
  return nativeBinding.getEngineInfo()
}

/** Returns the active inference device: "CPU", "CUDA:0", "Metal:0", or "none". */
export function getDeviceInfo(): string {
  if (!nativeBinding) return 'none'
  return nativeBinding.getDeviceInfo()
}

export async function initLlmEngine(provider: string, threads: number = 4): Promise<void> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    await nativeBinding.initLlmEngine(provider, threads)
  } catch (error) {
    throw new Error(`Failed to initialize LLM engine: ${error}`)
  }
}

export async function unloadLocalModel(): Promise<void> {
  if (!nativeBinding) return
  try {
    await nativeBinding.unloadLocalModel()
  } catch {
    // Non-fatal — if native binding unavailable, nothing to unload
  }
}

export async function llmEmbed(text: string): Promise<number[]> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    // Rust now returns Vec<f64> directly — no JSON round-trip
    return await withTimeout(
      nativeBinding.llmEmbed(text) as Promise<number[]>,
      LLM_EMBED_TIMEOUT_MS,
      'llmEmbed',
    )
  } catch (error) {
    throw new Error(`Failed to generate embedding: ${error}`)
  }
}

export async function llmBatchEmbed(texts: string[]): Promise<number[][]> {
  if (!nativeBinding) throw new Error('Native binding not available')
  if (texts.length === 0) return []
  try {
    // Rust runs all embeddings in parallel on the rayon thread pool.
    // Scale timeout proportionally but cap at 4× single-embed budget —
    // wall time ≈ single embed time when rayon has enough threads.
    const timeoutMs = LLM_EMBED_TIMEOUT_MS * Math.min(4, Math.ceil(texts.length / 4) + 1)
    return await withTimeout(
      nativeBinding.llmBatchEmbed(texts) as Promise<number[][]>,
      timeoutMs,
      'llmBatchEmbed',
    )
  } catch (error) {
    throw new Error(`Failed to batch generate embeddings: ${error}`)
  }
}

export async function storeDocumentsBatch(
  docIds:      string[],
  docPaths:    string[],
  docContents: string[],
  docTypes:    string[],
  embeddings:  number[][],
): Promise<void> {
  if (!nativeBinding) throw new Error('Native binding not available')
  if (docIds.length === 0) return
  try {
    // Single NAPI round-trip + single RwLock::write() for all chunks.
    // Scale timeout with batch size — each document adds Rust-side work.
    const timeoutMs = LLM_EMBED_TIMEOUT_MS * Math.min(4, Math.ceil(docIds.length / 50) + 1)
    await withTimeout(
      nativeBinding.storeDocumentsBatch(docIds, docPaths, docContents, docTypes, embeddings) as Promise<void>,
      timeoutMs,
      'storeDocumentsBatch',
    )
  } catch (error) {
    throw new Error(`Failed to batch store documents: ${error}`)
  }
}

/**
 * Helper to safely parse JSON from native core with descriptive error context.
 */
function safeParseNativeJson(raw: string, context: string): any {
  try {
    const parsed = JSON.parse(raw)
    // Map snake_case response to camelCase TS
    if (parsed && typeof parsed === 'object') {
      if (parsed.tokens_used !== undefined) {
        parsed.tokensUsed = parsed.tokens_used
      }
    }
    return parsed
  } catch (parseError) {
    const preview = raw.length > 500 ? raw.slice(0, 500) + '...' : raw
    throw new Error(
      `Native Bridge [${context}]: Malformed JSON from core — ${parseError}\n` +
      `Raw output (len: ${raw.length}): ${preview}`
    )
  }
}

export async function llmInfer(
  prompt: string,
  maxTokens: number,
  threads: number = 4,
  temperature: number = 0.0,   // 0.0 = greedy; 0.7 = mild sampling
  repeatPenalty: number = 1.1, // 1.0 = off; 1.1 = mild penalty
): Promise<{ content: string; tokens_used: number; model: string }> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    const raw = await withTimeout(
      nativeBinding.llmInfer(prompt, maxTokens, threads, temperature, repeatPenalty) as Promise<string>,
      LLM_INFER_TIMEOUT_MS,
      'llmInfer',
    )
    return safeParseNativeJson(raw, 'llmInfer')
  } catch (error) {
    if (error instanceof TimeoutError) nativeBinding.interruptLocalInference()
    throw new Error(`Failed to run inference: ${error instanceof Error ? error.message : error}`)
  }
}

export async function llmInferStream(
  prompt: string,
  onToken: (token: string) => void,
  maxTokens: number,
  threads: number = 4,
  temperature: number = 0.0,
  repeatPenalty: number = 1.1,
): Promise<{ content: string; tokens_used: number; model: string }> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    const raw = await withTimeout(
      nativeBinding.llmInferStream(
        prompt, maxTokens, threads, temperature, repeatPenalty,
        (err: Error | null, token?: string) => { if (!err && token) onToken(token) },
      ) as Promise<string>,
      LLM_INFER_TIMEOUT_MS,
      'llmInferStream',
    )
    return safeParseNativeJson(raw, 'llmInferStream')
  } catch (error) {
    if (error instanceof TimeoutError) nativeBinding.interruptLocalInference()
    throw new Error(`Failed to run streaming inference: ${error instanceof Error ? error.message : error}`)
  }
}

export async function flushVectorStore(): Promise<void> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    await nativeBinding.flushVectorStore()
  } catch (error) {
    throw new Error(`Failed to flush vector store: ${error instanceof Error ? error.message : error}`)
  }
}

export async function storeDocument(
  docId: string,
  docPath: string,
  docContent: string,
  docType: string,
  embedding: number[]
): Promise<void> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    await nativeBinding.storeDocument(docId, docPath, docContent, docType, embedding)
  } catch (error) {
    throw new Error(`Failed to store document: ${error instanceof Error ? error.message : error}`)
  }
}

export async function retrievalSearch(
  embedding: number[],
  topK: number
): Promise<{ documents: string[]; scores: number[] }> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    return await withTimeout(
      nativeBinding.retrievalSearch(embedding, topK) as Promise<{ documents: string[]; scores: number[] }>,
      LLM_EMBED_TIMEOUT_MS,
      'retrievalSearch',
    )
  } catch (error) {
    throw new Error(`Failed to search vector store: ${error instanceof Error ? error.message : error}`)
  }
}

export async function externalInfer(
  prompt: string,
  provider: string,
  model: string,
  maxTokens: number = 512,
): Promise<{ content: string; tokens_used: number; model: string; provider: string }> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    const raw = await withTimeout(
      nativeBinding.externalInfer(prompt, provider, model, maxTokens) as Promise<string>,
      LLM_EXTERNAL_TIMEOUT_MS,
      `externalInfer(${provider})`,
    )
    return safeParseNativeJson(raw, `externalInfer(${provider})`)
  } catch (error) {
    throw new Error(`Failed to call external provider: ${error instanceof Error ? error.message : error}`)
  }
}

export function interruptLocalInference(): void {
  if (nativeBinding) {
    nativeBinding.interruptLocalInference()
  }
}

export function resetLocalInterrupt(): void {
  if (nativeBinding) {
    nativeBinding.resetLocalInterrupt()
  }
}

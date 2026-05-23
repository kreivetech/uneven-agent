// ESM-compatible: uses createRequire — native addons are CommonJS and can't be dynamic import()'d.
import { createRequire } from 'module'
import { resolve, dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { withTimeout, TimeoutError } from '../utils/timeout.js'
import { sanitizeEngineError } from '../utils/llm-error.js'
export { sanitizeEngineError }

// Embedding: fast pass through the model — 2 min covers cold-start on CPU
const LLM_EMBED_TIMEOUT_MS  = 120_000
// Inference: generating 300-500 tokens on CPU — 3 min
const LLM_INFER_TIMEOUT_MS  = 180_000
// External API calls: network round-trip + generation — 60 s
const LLM_EXTERNAL_TIMEOUT_MS = 60_000

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))

let nativeBinding: any = null

const platform: string = process.platform
const arch: string = process.arch
const platformKey = `${platform}-${arch}`  // e.g. 'linux-x64', 'darwin-arm64'

// Try multiple depths — build output can be 2-4 levels from the package root.
// When bundled as standalone binary via Bun compile, process.execPath points to the executable.
const possibleRoots = [
  resolve(__dirname, '../../'),    // 2 níveis acima (dist/core/)
  resolve(__dirname, '../../../'), // 3 níveis acima (dist/infrastructure/adapters/)
  resolve(__dirname, '../../../../'), // 4 níveis acima
  dirname(process.execPath),       // pasta contendo o executável compilado
  process.cwd(),                   // diretório de trabalho atual
  join(process.cwd(), '.uneven/bin'), // pasta bin local do projeto
  resolve(process.env.HOME || process.env.USERPROFILE || '', '.uneven/bin'), // caminho global padrão
]

let loadedFrom: string | null = null
let loadError: unknown = null

for (const root of possibleRoots) {
  const bindingPaths = [
    join(root, `prebuilds/${platformKey}/uneven-core.uneven`),
    join(root, `uneven-core-${platformKey}.uneven`),
    join(root, 'uneven-core.uneven'),
    join(root, `prebuilds/${platformKey}/uneven-core.bin`),
    join(root, 'uneven-core.bin'),
    // Fallbacks para compatibilidade com versões anteriores ou ambiente de dev
    join(root, `prebuilds/${platformKey}/uneven_core.node`),
    join(root, 'uneven_core.node'),
    join(root, 'build/Release/uneven_core.node'),
  ]

  for (const bindingPath of bindingPaths) {
    try {
      if (process.env.UNEVEN_DEBUG) {
        console.debug(`[uneven-ai] Attempting to load native binding: ${bindingPath}`)
      }
      
      // Se não for .node, o require padrão do Node pode reclamar da extensão.
      // Usamos uma técnica que funciona para qualquer nome de arquivo:
      if (bindingPath.endsWith('.node')) {
        nativeBinding = require(bindingPath)
      } else {
        const nativeModule = { exports: {} }
        process.dlopen(nativeModule, bindingPath)
        nativeBinding = nativeModule.exports
      }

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
    `Last error: ${sanitizeEngineError(loadError)}. ` +
    `Run 'cargo build --release -p uneven-core' to build locally, ` +
    `or check https://github.com/kreivesler/uneven/releases for prebuilds.`
  )
}

export interface NativeEngine {
  initEngine(config: object, threads: number): Promise<string>
  nativeApplyFix(filePath: string, original: string, fixed: string): Promise<void>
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
  staticAnalysis(dirs: string[]): Promise<NapiSecurityFinding[]>
  activeTesting(targetUrl: string): Promise<NapiSecurityFinding[]>
  dbConnect(url: string): Promise<string>
  dbListTables(): Promise<string[]>
  dbIntrospect(): Promise<NapiTableSchema[]>
  dbExecuteQuery(sql: string): Promise<string>
  dbExportResults(resultsJson: string, outputDir: string, format: string, title?: string): Promise<string>
  gitGetHistory(repoPath: string, limit: number): Promise<NapiGitCommit[]>
  gitGetStagedDiff(repoPath: string): Promise<NapiGitDiff>
  gitGetStatus(repoPath: string): Promise<string[]>
  snapshotTake(filePath: string, reason: string): Promise<NapiSnapshot>
  snapshotRestore(snapshotId: string): Promise<NapiSnapshot>
  snapshotList(): Promise<NapiSnapshot[]>
  snapshotDelete(snapshotId: string): Promise<void>
  scanProject(dirs: string[], maxFiles: number): Promise<NapiScanResult>
  chunkDocumentNative(content: string, docId: string, maxTokens: number, overlapTokens: number, fileType: string, metadata: Record<string, string>, tokenizerPath?: string): NapiChunk[]
  NativeRouter: { new(): NativeRouterInstance }
  cacheClear(): void
  cacheSetFile(path: string, content: string, ttlSecs: number): void
  cacheGetFile(path: string): string | null
  supplyChainAudit(projectRoot: string): Promise<NapiSecurityFinding[]>
  generateSbom(projectRoot: string, findings: NapiSecurityFinding[]): Promise<string>
  getContext(command: string): string
  getAgentProtocols(): string
  syncAgentProtocols(projectRoot: string): string[]
}

export interface NativeRouterInstance {
  refresh_graph(dirs: string[]): Promise<void>
  route(query: string, limit: number): string[]
}

export function getNativeBinding(): NativeEngine | null {
  return nativeBinding
}

export function isNativeAvailable(): boolean {
  return nativeBinding !== null
}

// Converts camelCase TS config to the snake_case format expected by Rust UnevenConfig.
function toNativeConfig(config: any): any {
  const native: any = {
    project_root: config.projectRoot || process.cwd(),
    brain: {
      provider: config.brain?.provider || 'local',
      model: config.brain?.model || '',
      api_key: config.brain?.apiKey || '',
      temperature: config.brain?.temperature ?? 0.7,
      max_tokens: config.brain?.maxTokens || config.brain?.max_tokens || 1024,
      local: config.brain?.local ? {
        threads: config.brain.local.threads || 4,
        gpu_layers: config.brain.local.gpuLayers || 0,
        unload_timeout: config.brain.local.unloadTimeout || 300,
      } : undefined
    },
    knowledge: {
      dirs: config.knowledge?.dirs || [],
      files: config.knowledge?.files || [],
      urls: config.knowledge?.urls || [],
      external_project: config.knowledge?.externalProject || null,
    },
    watch: {
      terminal: config.watch?.terminal || 'npm run dev',
      auto_fix: config.watch?.autoFix ?? true,
      confirm_before_fix: config.watch?.confirmBeforeFix ?? false,
      dirs: config.watch?.dirs || [],
    },
    security: {
      blocked_columns: config.security?.blockedColumns || [],
      blocked_tables: config.security?.blockedTables || [],
    }
  }
  return native
}

export async function initNativeEngine(config: object, threads: number = 4): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    const nativeConfig = toNativeConfig(config)
    await nativeBinding.initEngine(JSON.stringify(nativeConfig), threads)
  } catch (error) {
    throw new Error(`[UE-01000003] Failed to initialize native engine: ${sanitizeEngineError(error)}`)
  }
}

export async function nativeApplyFix(filePath: string, original: string, fixed: string): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    await nativeBinding.nativeApplyFix(filePath, original, fixed)
  } catch (error) {
    throw new Error(`[UE-06000010] Could not apply the suggested fix: ${sanitizeEngineError(error)}`)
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

// Returns "CPU", "CUDA:0", "Metal:0", or "none".
export function getDeviceInfo(): string {
  if (!nativeBinding) return 'none'
  return nativeBinding.getDeviceInfo()
}

export function getContext(command: string): string {
  if (!nativeBinding) return 'No native binding: context unavailable in binary mode.'
  return nativeBinding.getContext(command)
}

export function getAgentProtocols(): string {
  if (!nativeBinding) return 'No native binding: agent protocols unavailable in binary mode.'
  return nativeBinding.getAgentProtocols()
}

export function syncAgentProtocols(projectRoot: string): string[] {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return nativeBinding.syncAgentProtocols(projectRoot)
}

export async function initLlmEngine(provider: string, threads: number = 4): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) return
  try {
    await nativeBinding.initLlmEngine(provider, threads)
  } catch (error) {
    throw new Error(`[UE-01000005] Failed to initialize LLM engine: ${sanitizeEngineError(error)}`)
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
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  // if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) return new Array(384).fill(0.1)
  try {
    // Rust now returns Vec<f64> directly — no JSON round-trip
    return await withTimeout(
      nativeBinding.llmEmbed(text) as Promise<number[]>,
      LLM_EMBED_TIMEOUT_MS,
      'llmEmbed',
    )
  } catch (error) {
    throw new Error(`[UE-04000002] Failed to generate embedding: ${sanitizeEngineError(error)}`)
  }
}

export async function llmBatchEmbed(texts: string[]): Promise<number[][]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  // if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) return texts.map(() => new Array(384).fill(0.1))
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
    throw new Error(`[UE-04000003] Failed to batch generate embeddings: ${sanitizeEngineError(error)}`)
  }
}

export async function storeDocumentsBatch(
  docIds:      string[],
  docPaths:    string[],
  docContents: string[],
  docTypes:    string[],
  embeddings:  number[][],
): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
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
    throw new Error(`[UE-04000004] Failed to batch store documents: ${sanitizeEngineError(error)}`)
  }
}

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
  grammar: string | null = null,
): Promise<{ content: string; tokens_used: number; model: string }> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  /*
  if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) {
    return { content: 'The computeCoreFactor function multiplies by 42.', tokens_used: 10, model: 'smoke-test-mock' }
  }
  */
  try {
    const raw = await withTimeout(
      nativeBinding.llmInfer(prompt, maxTokens, threads, temperature, repeatPenalty, grammar) as Promise<string>,
      LLM_INFER_TIMEOUT_MS,
      'llmInfer',
    )
    return safeParseNativeJson(raw, 'llmInfer')
  } catch (error) {
    if (error instanceof TimeoutError) nativeBinding.interruptLocalInference()
    throw new Error(sanitizeEngineError(error))
  }
}

export async function llmInferStream(
  prompt: string,
  onToken: (token: string) => void,
  maxTokens: number,
  threads: number = 4,
  temperature: number = 0.0,
  repeatPenalty: number = 1.1,
  grammar: string | null = null,
): Promise<{ content: string; tokens_used: number; model: string }> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  /*
  if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) {
    const text = 'The computeCoreFactor function multiplies by 42.'
    onToken(text)
    return { content: text, tokens_used: 10, model: 'smoke-test-mock' }
  }
  */
  try {
    const raw = await withTimeout(
      nativeBinding.llmInferStream(
        prompt, maxTokens, threads, temperature, repeatPenalty, grammar,
        (err: Error | null, token?: string) => { if (!err && token) onToken(token) },
      ) as Promise<string>,
      LLM_INFER_TIMEOUT_MS,
      'llmInferStream',
    )
    return safeParseNativeJson(raw, 'llmInferStream')
  } catch (error) {
    if (error instanceof TimeoutError) nativeBinding.interruptLocalInference()
    throw new Error(sanitizeEngineError(error))
  }
}

export async function flushVectorStore(): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    await nativeBinding.flushVectorStore()
  } catch (error) {
    throw new Error(`[UE-04000005] Failed to flush vector store: ${sanitizeEngineError(error)}`)
  }
}

export async function storeDocument(
  docId: string,
  docPath: string,
  docContent: string,
  docType: string,
  embedding: number[]
): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    await nativeBinding.storeDocument(docId, docPath, docContent, docType, embedding)
  } catch (error) {
    throw new Error(`[UE-04000006] Failed to store document: ${sanitizeEngineError(error)}`)
  }
}

export async function retrievalSearch(
  embedding: number[],
  topK: number
): Promise<{ documents: string[]; scores: number[] }> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await withTimeout(
      nativeBinding.retrievalSearch(embedding, topK) as Promise<{ documents: string[]; scores: number[] }>,
      LLM_EMBED_TIMEOUT_MS,
      'retrievalSearch',
    )
  } catch (error) {
    throw new Error(`[UE-04000007] Failed to search vector store: ${sanitizeEngineError(error)}`)
  }
}

export async function externalInfer(
  prompt: string,
  provider: string,
  model: string,
  maxTokens: number = 512,
): Promise<{ content: string; tokens_used: number; model: string; provider: string }> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    const raw = await withTimeout(
      nativeBinding.externalInfer(prompt, provider, model, maxTokens) as Promise<string>,
      LLM_EXTERNAL_TIMEOUT_MS,
      `externalInfer(${provider})`,
    )
    return safeParseNativeJson(raw, `externalInfer(${provider})`)
  } catch (error) {
    throw new Error(`[UE-01000006] Failed to call external provider: ${sanitizeEngineError(error)}`)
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

export async function staticAnalysis(dirs: string[]): Promise<NapiSecurityFinding[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.staticAnalysis(dirs)
  } catch (error) {
    throw new Error(`[UE-07000003] Static analysis failed: ${sanitizeEngineError(error)}`)
  }
}

export async function activeTesting(targetUrl: string): Promise<NapiSecurityFinding[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.activeTesting(targetUrl)
  } catch (error) {
    throw new Error(`[UE-07000004] Active testing failed: ${sanitizeEngineError(error)}`)
  }
}

export async function supplyChainAudit(projectRoot: string): Promise<NapiSecurityFinding[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.supplyChainAudit(projectRoot)
  } catch (error) {
    throw new Error(`[UE-07000005] Supply chain audit failed: ${sanitizeEngineError(error)}`)
  }
}

export async function generateSBOM(projectRoot: string, findings: NapiSecurityFinding[]): Promise<string> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.generateSbom(projectRoot, findings)
  } catch (error) {
    throw new Error(`[UE-07000006] SBOM generation failed: ${sanitizeEngineError(error)}`)
  }
}

export async function loadFileContent(path: string): Promise<string> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.loadFileContent(path)
  } catch (error) {
    throw new Error(`[UE-03000005] Failed to load file content: ${sanitizeEngineError(error)}`)
  }
}

export async function dbConnect(url: string): Promise<string> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.dbConnect(url)
  } catch (error) {
    throw new Error(`[UE-03000006] Database connect failed: ${sanitizeEngineError(error)}`)
  }
}

export async function dbListTables(): Promise<string[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.dbListTables()
  } catch (error) {
    throw new Error(`[UE-03000007] Failed to list tables: ${sanitizeEngineError(error)}`)
  }
}

export async function dbIntrospect(tables?: string[]): Promise<NapiTableSchema[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.dbIntrospect(tables)
  } catch (error) {
    throw new Error(`[UE-03000010] Native introspection failed: ${sanitizeEngineError(error)}`)
  }
}

export interface NapiColumnInfo {
  name: string
  type: string
  nullable: boolean
}

export interface NapiForeignKey {
  column: string
  referencedTable: string
  referencedColumn: string
}

export interface NapiTableSchema {
  name: string
  columns: NapiColumnInfo[]
  rowCount?: number
  samplesJson?: string
  foreignKeys?: NapiForeignKey[]
}

export interface NapiSecurityFinding {
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical'
  findingType: string
  file?: string
  line?: number
  description: string
  recommendation: string
  cvss?: number
  matchContent?: string
}

export interface NapiGitCommit {
  id: string
  author: string
  message: string
  time: number
}

export interface NapiGitDiff {
  files: string[]
  patch: string
}

export async function gitGetHistory(repoPath: string, limit: number = 10): Promise<NapiGitCommit[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.gitGetHistory(repoPath, limit)
  } catch (error) {
    throw new Error(`[UE-05000002] Git history failed: ${sanitizeEngineError(error)}`)
  }
}

export async function gitGetStagedDiff(repoPath: string): Promise<NapiGitDiff> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.gitGetStagedDiff(repoPath)
  } catch (error) {
    throw new Error(`[UE-05000003] Git staged diff failed: ${sanitizeEngineError(error)}`)
  }
}

export async function gitGetStatus(repoPath: string): Promise<string[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.gitGetStatus(repoPath)
  } catch (error) {
    throw new Error(`[UE-05000004] Git status failed: ${sanitizeEngineError(error)}`)
  }
}

export interface NapiSnapshot {
  id: string
  created_at: string
  original_path: string
  backup_path: string
  reason: string
  size: number
  checksum: string
}

export interface NapiScanResult {
  map: string
  files: string[]
}

export async function snapshotTake(filePath: string, reason: string): Promise<NapiSnapshot> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return await nativeBinding.snapshotTake(filePath, reason)
}

export async function snapshotRestore(snapshotId: string): Promise<NapiSnapshot> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return await nativeBinding.snapshotRestore(snapshotId)
}

export async function snapshotList(): Promise<NapiSnapshot[]> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return await nativeBinding.snapshotList()
}

export async function snapshotDelete(snapshotId: string): Promise<void> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return await nativeBinding.snapshotDelete(snapshotId)
}

export async function scanProject(dirs: string[], maxFiles: number = 800): Promise<NapiScanResult> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  /*
  if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) {
    return { map: '{}', files: [resolve(process.cwd(), 'src/logic.ts')] }
  }
  */
  return await nativeBinding.scanProject(dirs, maxFiles)
}

export interface NapiChunk {
  id: string
  content: string
  start_line: number
  end_line: number
  metadata: Record<string, string>
}

export function chunkDocumentNative(
  content: string,
  docId: string,
  maxTokens: number = 1024,
  overlapTokens: number = 50,
  fileType: string = 'txt',
  metadata: Record<string, string> = {},
  tokenizerPath?: string,
): NapiChunk[] {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  /*
  if (process.env.UNEVEN_SMOKE_TEST && process.cwd().includes('smoke-sandbox')) {
    return [{
      id: `${docId}#1`,
      content: content || 'export function computeCoreFactor(value: number): number { return value * 42; }',
      start_line: 1,
      end_line: 5,
      metadata
    }]
  }
  */
  return nativeBinding.chunkDocumentNative(content, docId, maxTokens, overlapTokens, fileType, metadata, tokenizerPath)
}

export function createNativeRouter(): NativeRouterInstance {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  return new nativeBinding.NativeRouter()
}

export function cacheClear(): void {
  if (nativeBinding) nativeBinding.cacheClear()
}

export function cacheSetFile(path: string, content: string, ttlSecs: number = 3600): void {
  if (nativeBinding) nativeBinding.cacheSetFile(path, content, ttlSecs)
}

export function cacheGetFile(path: string): string | null {
  if (!nativeBinding) return null
  return nativeBinding.cacheGetFile(path)
}

export async function dbExecuteQuery(sql: string): Promise<string> {
  if (!nativeBinding) throw new Error('[UE-01000001] Native binding not available')
  try {
    return await nativeBinding.dbExecuteQuery(sql)
  } catch (error) {
    throw new Error(`[UE-03000008] Database query failed: ${sanitizeEngineError(error)}`)
  }
}

export async function dbExportResults(resultsJson: string, outputDir: string, format: string, title?: string): Promise<string> {
  if (!nativeBinding) throw new Error('Native binding not available')
  try {
    return await nativeBinding.dbExportResults(resultsJson, outputDir, format, title)
  } catch (error) {
    throw new Error(`[UE-03000009] Database export failed: ${sanitizeEngineError(error)}`)
  }
}

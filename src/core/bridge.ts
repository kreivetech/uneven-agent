/**
 * Native bridge to Rust core via napi-rs
 *
 * Loads the compiled .node binary and exposes Rust functions.
 */

let nativeBinding: any = null

// Resolve paths relative to the project root (two levels up from dist/core/)
const projectRoot = require('path').resolve(__dirname, '../../')

const bindingPaths = [
  require('path').join(projectRoot, 'build/Release/timoro_core.node'),
  require('path').join(projectRoot, 'build/Debug/timoro_core.node'),
  require('path').join(projectRoot, 'target/release/libtimoro_core.so'),
]

for (const bindingPath of bindingPaths) {
  try {
    nativeBinding = require(bindingPath)
    break
  } catch (error) {
    // Try next path
  }
}

if (!nativeBinding) {
  console.warn('Failed to load native binding. Some features will be unavailable.')
}

export interface NativeEngine {
  initEngine(config: object): Promise<string>
  getVersion(): string
  getEngineInfo(): object
  initLlmEngine(): Promise<string>
  llmEmbed(text: string): Promise<string>
  llmInfer(prompt: string, maxTokens: number): Promise<string>
  retrievalSearch(embedding: number[], topK: number): Promise<string>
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

export async function initNativeEngine(config: object): Promise<void> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    await nativeBinding.initEngine(JSON.stringify(config))
  } catch (error) {
    throw new Error(`Failed to initialize native engine: ${error}`)
  }
}

export function getNativeVersion(): string {
  if (!nativeBinding) {
    return '0.1.0 (no native binding)'
  }
  return nativeBinding.getVersion()
}

export function getNativeEngineInfo(): object {
  if (!nativeBinding) {
    return { version: '0.1.0', available: false }
  }
  return nativeBinding.getEngineInfo()
}

export async function initLlmEngine(): Promise<void> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    await nativeBinding.initLlmEngine()
  } catch (error) {
    throw new Error(`Failed to initialize LLM engine: ${error}`)
  }
}

export async function llmEmbed(text: string): Promise<number[]> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    const jsonStr = await nativeBinding.llmEmbed(text)
    return JSON.parse(jsonStr)
  } catch (error) {
    throw new Error(`Failed to generate embedding: ${error}`)
  }
}

export async function llmInfer(
  prompt: string,
  maxTokens: number
): Promise<{ content: string; tokens_used: number; model: string }> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    const jsonStr = await nativeBinding.llmInfer(prompt, maxTokens)
    return JSON.parse(jsonStr)
  } catch (error) {
    throw new Error(`Failed to run inference: ${error}`)
  }
}

export async function flushVectorStore(): Promise<void> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }
  try {
    await nativeBinding.flushVectorStore()
  } catch (error) {
    throw new Error(`Failed to flush vector store: ${error}`)
  }
}

export async function storeDocument(
  docId: string,
  docPath: string,
  docContent: string,
  docType: string,
  embedding: number[]
): Promise<void> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    await nativeBinding.storeDocument(docId, docPath, docContent, docType, embedding)
  } catch (error) {
    throw new Error(`Failed to store document: ${error}`)
  }
}

export async function retrievalSearch(
  embedding: number[],
  topK: number
): Promise<{ documents: string[]; scores: number[] }> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    const jsonStr = await nativeBinding.retrievalSearch(embedding, topK)
    return JSON.parse(jsonStr)
  } catch (error) {
    throw new Error(`Failed to search vector store: ${error}`)
  }
}

export async function externalInfer(
  prompt: string,
  provider: string,
  model: string,
  maxTokens: number = 512
): Promise<{ content: string; tokens_used: number; model: string; provider: string }> {
  if (!nativeBinding) {
    throw new Error('Native binding not available')
  }

  try {
    const jsonStr = await nativeBinding.externalInfer(prompt, provider, model, maxTokens)
    return JSON.parse(jsonStr)
  } catch (error) {
    throw new Error(`Failed to call external provider: ${error}`)
  }
}

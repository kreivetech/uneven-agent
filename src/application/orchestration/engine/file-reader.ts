import * as fs from 'fs/promises'
import { chunkDocument } from '../../../domain/services/chunker.js'
import { llmBatchEmbed, storeDocumentsBatch } from '../../../infrastructure/adapters/bridge.js'
import { IncrementalIndex } from '../incremental-index.js'
import { ContentExtractor } from './file/content-extractor.js'
import { FileScanner } from './file/file-scanner.js'
import type { EngineCtx } from './context.js'

export interface ProcessFileResult {
  chunks: number
  embeddings: number
  chunkIds: string[]
}

/**
 * processFile — Orchestrates the ingestion of a single file.
 * Handles validation, extraction, chunking, and vector storage.
 */
export async function processFile(
  ctx: EngineCtx,
  filePath: string,
  skipPaths: Set<string>,
  HARD_SKIP_BYTES: number,
  formatBytesStr: (n: number) => string,
): Promise<ProcessFileResult | null> {
  // 1. Initial Validation
  if (skipPaths.has(filePath)) return null

  const stats = await fs.lstat(filePath).catch(() => null)
  if (!stats || (!stats.isFile() && !stats.isSymbolicLink())) return null

  if (stats.size >= HARD_SKIP_BYTES) {
    ctx.logger.warn?.(`FileReader: Skipping ${filePath} — ${formatBytesStr(stats.size)} exceeds limit.`)
    ctx.emitEvent('warning', { message: `Skipped oversized file: ${filePath}` })
    return null
  }

  // 2. Binary & Format Pre-check
  const isStructured = ContentExtractor.isStructuredDoc(filePath)
  if (!isStructured) {
    const isBinary = await checkBinary(filePath)
    if (isBinary) {
      ctx.logger.debug?.(`FileReader: Skipping binary file ${filePath}`)
      return null
    }
  }

  // 3. Content Extraction
  const rawBuffer = await fs.readFile(filePath).catch(() => null)
  if (!rawBuffer) return null

  const extractor = new ContentExtractor(ctx.logger, ctx.dataSecurity)
  const content = await extractor.extract(filePath, rawBuffer)
  if (!content.trim()) return null

  // 4. Chunking & Enrichment
  const docId = `file_${hashPath(filePath)}`
  const ext = filePath.split('.').pop()?.toLowerCase() || 'txt'
  const docType = getDocType(ext)
  
  const chunks = chunkDocument(content, docId, isStructured ? 'md' : ext, {
    path: filePath,
    source: docType,
  })

  // 5. Vector Storage & Indexing
  const contents = chunks.map(c => c.content)
  const embeddings = await llmBatchEmbed(contents)
  
  await storeDocumentsBatch(
    chunks.map(c => c.id),
    chunks.map(() => filePath),
    contents,
    chunks.map(() => docType),
    embeddings,
  )

  const chunkIds = chunks.map(c => c.id)
  ctx.incrementalIndex.markIndexedWithHash(
    filePath,
    IncrementalIndex.hashBuffer(rawBuffer),
    rawBuffer.length,
    chunkIds,
  )

  return { chunks: chunks.length, embeddings: chunks.length, chunkIds }
}

/**
 * getFilesRecursive — Entry point for project file discovery.
 */
export async function getFilesRecursive(dir: string): Promise<string[]> {
  const scanner = new FileScanner()
  return await scanner.scan(dir)
}

/**
 * Internal helper to detect binary files by reading the first 4KB.
 */
async function checkBinary(filePath: string): Promise<boolean> {
  const fd = await fs.open(filePath, 'r').catch(() => null)
  if (!fd) return false
  try {
    const { bytesRead, buffer } = await fd.read(Buffer.alloc(4096), 0, 4096, 0)
    return ContentExtractor.isBinary(buffer.subarray(0, bytesRead))
  } finally {
    await fd.close()
  }
}

function getDocType(ext: string): string {
  if (['xlsx', 'xls', 'csv'].includes(ext)) return 'spreadsheet'
  if (['docx', 'pdf'].includes(ext)) return 'document'
  return 'file'
}

function hashPath(filePath: string): string {
  let hash = 0
  for (let i = 0; i < filePath.length; i++) {
    hash = (hash << 5) - hash + filePath.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash).toString(16).substring(0, 8)
}

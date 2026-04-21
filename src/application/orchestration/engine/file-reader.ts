import * as path from 'path'
import * as fs from 'fs/promises'
import { IGNORED_DIRS, SUPPORTED_EXTENSIONS, IGNORED_EXTENSIONS } from './context.js'
import { readExcelFile, readDocxFile, readPdfFile } from './format-readers.js'
import { chunkDocument } from '../../../domain/services/chunker.js'
import { llmBatchEmbed, storeDocumentsBatch } from '../../../infrastructure/adapters/bridge.js'
import { IncrementalIndex } from '../incremental-index.js'
import type { Logger } from '../../../infrastructure/io/logger/index.js'
import type { EngineCtx } from './context.js'

export interface ProcessFileResult {
  chunks: number
  embeddings: number
  chunkIds: string[]
}

export async function processFile(
  ctx: EngineCtx,
  filePath: string,
  skipPaths: Set<string>,
  HARD_SKIP_BYTES: number,
  formatBytesStr: (n: number) => string,
): Promise<ProcessFileResult | null> {
  if (skipPaths.has(filePath)) {
    ctx.logger.debug(`Files: skipping user-excluded file ${filePath}`)
    return null
  }

  const stats = await fs.lstat(filePath).catch(() => null)
  if (!stats) return null

  // Fast-skip directories or special files if they somehow got here
  if (!stats.isFile() && !stats.isSymbolicLink()) return null

  if (stats.size >= HARD_SKIP_BYTES) {
    await ctx.logger.warning(`Files: skipping ${filePath} — ${formatBytesStr(stats.size)} exceeds hard limit`)
    ctx.emitEvent('warning', { message: `Skipped oversized file: ${filePath}` })
    return null
  }

  const ext = filePath.split('.').pop()?.toLowerCase() || 'txt'
  const isSpreadsheet = ['xlsx', 'xls', 'csv'].includes(ext)
  const isWord = ext === 'docx'
  const isPdf = ext === 'pdf'

  // Optimized binary check: read only the first 4KB to determine the type
  // This prevents OOM when encountering massive binary files (logs, blobs, etc.)
  let isBinary = false
  if (!isSpreadsheet && !isWord && !isPdf) {
    const fd = await fs.open(filePath, 'r').catch(() => null)
    if (fd) {
      try {
        const { bytesRead, buffer } = await fd.read(Buffer.alloc(4096), 0, 4096, 0)
        isBinary = bufferIsBinary(buffer.subarray(0, bytesRead))
      } finally {
        await fd.close()
      }
    }
  }

  if (isBinary) {
    ctx.logger.debug(`Files: ${filePath} is binary, skipping`)
    return null
  }

  // At this point we know the file is safe to read
  const rawBuffer = await fs.readFile(filePath).catch(() => null)
  if (!rawBuffer) return null

  const content = isSpreadsheet
    ? await readExcelFile(ctx.logger, filePath, rawBuffer, ctx.dataSecurity)
    : isWord ? await readDocxFile(ctx.logger, filePath, rawBuffer)
    : isPdf ? await readPdfFile(ctx.logger, filePath, rawBuffer)
    : rawBuffer.toString('utf-8')

  if (!content.trim()) return null

  const docId = `file_${hashPath(filePath)}`
  const chunkExt = isSpreadsheet || isWord ? 'md' : ext
  const chunks = chunkDocument(content, docId, chunkExt, {
    path: filePath,
    source: isSpreadsheet ? 'spreadsheet' : (isWord || isPdf) ? 'document' : 'file',
  })

  const docType = isSpreadsheet ? 'spreadsheet' : (isWord || isPdf) ? 'document' : 'file'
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
 * Recursively scans directories for files.
 * Implementation uses realpath tracking to prevent infinite loops from circular symlinks.
 */
export async function getFilesRecursive(
  dir: string, 
  visited: Set<string> = new Set(),
  depth: number = 0,
  maxDepth: number = 10 // Safety limit for extreme deep nesting
): Promise<string[]> {
  if (depth > maxDepth) return []

  const realDir = await fs.realpath(dir).catch(() => null)
  if (!realDir || visited.has(realDir)) return []
  visited.add(realDir)

  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  const subdirs: string[] = []

  for (const entry of entries) {
    const name = entry.name.toLowerCase()
    if (IGNORED_DIRS.has(name) || entry.name.startsWith('.')) continue

    const fullPath = path.join(dir, entry.name)

    // Check if entry is a directory OR a symlink to a directory
    // We must handle symlinks explicitly to support "remote" folders
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && await isDirSymlink(fullPath))

    if (isDir) {
      subdirs.push(fullPath)
    } else {
      const ext = path.extname(entry.name).toLowerCase()
      if (isSupportedFile(ext)) files.push(fullPath)
    }
  }

  if (subdirs.length > 0) {
    const nested = await Promise.all(subdirs.map(d => getFilesRecursive(d, visited, depth + 1, maxDepth)))
    for (const arr of nested) files.push(...arr)
  }

  return files
}

async function isDirSymlink(fullPath: string): Promise<boolean> {
  try {
    const stats = await fs.stat(fullPath)
    return stats.isDirectory()
  } catch {
    return false
  }
}

export function bufferIsBinary(buffer: Buffer): boolean {
  const len = Math.min(buffer.length, 1024)
  for (let i = 0; i < len; i++) {
    if (buffer[i] === 0) return true
  }
  return false
}

export function isSupportedFile(ext: string): boolean {
  if (IGNORED_EXTENSIONS.has(ext)) return false
  return SUPPORTED_EXTENSIONS.has(ext)
}

export function hashPath(filePath: string): string {
  let hash = 0
  for (let i = 0; i < filePath.length; i++) {
    const char = filePath.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash = hash & hash
  }
  return Math.abs(hash).toString(16).substring(0, 8)
}

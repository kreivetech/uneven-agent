import { isNativeAvailable, chunkDocumentNative } from '../../infrastructure/adapters/bridge.js'
import { join } from 'path'

export interface Chunk {
  id: string
  content: string
  startLine: number
  endLine: number
  metadata: Record<string, string>
}

const TARGET_CHUNK_SIZE = 1024 // Tokens (approximately 4096 chars)
const OVERLAP_SIZE = 50 // Tokens for context overlap between chunks

export function chunkText(text: string, docId: string, metadata: Record<string, string> = {}): Chunk[] {
  if (!text || text.length === 0) {
    return []
  }

  const chunks: Chunk[] = []
  const lines = text.split('\n')
  let currentChunk = ''
  let currentLines: number[] = []
  let chunkIndex = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const testChunk = currentChunk ? `${currentChunk}\n${line}` : line

    // Estimate tokens (very rough: 1 token ≈ 4 chars)
    const estimatedTokens = Math.ceil(testChunk.length / 4)

    if (estimatedTokens > TARGET_CHUNK_SIZE && currentChunk.length > 0) {
      chunks.push({
        id: `${docId}-chunk-${chunkIndex}`,
        content: currentChunk.trim(),
        startLine: (currentLines[0] ?? -1) + 1,
        endLine: (currentLines[currentLines.length - 1] ?? i - 1) + 1,
        metadata: {
          ...metadata,
          chunk_index: String(chunkIndex),
          lines: `${(currentLines[0] ?? -1) + 1}-${(currentLines[currentLines.length - 1] ?? i - 1) + 1}`,
        },
      })

      // Start new chunk with overlap from previous + current line
      const overlapCount = Math.min(5, Math.ceil(OVERLAP_SIZE / 10))
      const startIndex = Math.max(0, currentLines.length - overlapCount)
      const overlapLineNums = currentLines.slice(startIndex)
      currentChunk = [...overlapLineNums.map(idx => lines[idx]), line].join('\n')
      currentLines = [...overlapLineNums, i]
      chunkIndex++
    } else {
      currentChunk = testChunk
      currentLines.push(i)
    }
  }

  if (currentChunk.trim().length > 0) {
    chunks.push({
      id: `${docId}-chunk-${chunkIndex}`,
      content: currentChunk.trim(),
      startLine: (currentLines[0] ?? -1) + 1,
      endLine: (currentLines[currentLines.length - 1] ?? lines.length - 1) + 1,
      metadata: {
        ...metadata,
        chunk_index: String(chunkIndex),
        lines: `${(currentLines[0] ?? -1) + 1}-${(currentLines[currentLines.length - 1] ?? lines.length - 1) + 1}`,
      },
    })
  }

  return chunks
}

export function chunkCodeFile(
  content: string,
  docId: string,
  fileType: string,
  metadata: Record<string, string> = {}
): Chunk[] {
  let chunks = chunkText(content, docId, { ...metadata, file_type: fileType })

  if (chunks.length > 1 && chunks.every(c => c.content.length < 200)) {
    chunks = mergeSmallChunks(chunks, docId, metadata)
  }

  return chunks
}

export function chunkMarkdownFile(
  content: string,
  docId: string,
  metadata: Record<string, string> = {}
): Chunk[] {
  const chunks: Chunk[] = []
  const lines = content.split('\n')
  let currentSection = ''
  let currentLines: number[] = []
  let sectionIndex = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    const isHeading = line.match(/^#{1,6}\s+/)

    if (isHeading && currentSection.trim().length > 0) {
      chunks.push({
        id: `${docId}-section-${sectionIndex}`,
        content: currentSection.trim(),
        startLine: (currentLines[0] ?? -1) + 1,
        endLine: (currentLines[currentLines.length - 1] ?? i - 1) + 1,
        metadata: {
          ...metadata,
          section_index: String(sectionIndex),
          type: 'markdown_section',
        },
      })

      currentSection = ''
      currentLines = []
      sectionIndex++
    }

    currentSection += (currentSection ? '\n' : '') + line
    currentLines.push(i)
  }

  if (currentSection.trim().length > 0) {
    chunks.push({
      id: `${docId}-section-${sectionIndex}`,
      content: currentSection.trim(),
      startLine: (currentLines[0] ?? -1) + 1,
      endLine: (currentLines[currentLines.length - 1] ?? lines.length - 1) + 1,
      metadata: {
        ...metadata,
        section_index: String(sectionIndex),
        type: 'markdown_section',
      },
    })
  }

  return chunks
}

function mergeSmallChunks(chunks: Chunk[], docId: string, metadata: Record<string, string>): Chunk[] {
  const merged: Chunk[] = []
  let current = chunks[0]

  for (let i = 1; i < chunks.length; i++) {
    const next = chunks[i]

    if ((current.content.length + next.content.length) < TARGET_CHUNK_SIZE * 4) {
      current = {
        id: `${docId}-merged-${merged.length}`,
        content: `${current.content}\n\n${next.content}`,
        startLine: current.startLine,
        endLine: next.endLine,
        metadata: { ...metadata, merged: 'true' },
      }
    } else {
      merged.push(current)
      current = next
    }
  }

  if (current.content.length > 0) {
    merged.push(current)
  }

  return merged
}

export function chunkDocument(
  content: string,
  docId: string,
  fileType: string,
  metadata: Record<string, string> = {},
  projectRoot?: string
): Chunk[] {
  if (isNativeAvailable()) {
    try {
      const tokenizerPath = projectRoot ? join(projectRoot, 'models', 'tokenizer.json') : undefined
      const nativeChunks = chunkDocumentNative(
        content,
        docId,
        TARGET_CHUNK_SIZE,
        OVERLAP_SIZE,
        fileType,
        metadata,
        tokenizerPath
      )
      return nativeChunks.map(c => ({
        id: c.id,
        content: c.content,
        startLine: c.start_line,
        endLine: c.end_line,
        metadata: c.metadata,
      }))
    } catch (e) {
      console.warn(`[UE-01000014] Native chunking failed, falling back to TS: ${e}`)
    }
  }

  if (fileType === 'markdown' || fileType === 'md') {
    return chunkMarkdownFile(content, docId, metadata)
  }

  if (['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'cpp', 'c'].includes(fileType)) {
    return chunkCodeFile(content, docId, fileType, metadata)
  }

  return chunkText(content, docId, metadata)
}

import * as os from 'os'
import { flushVectorStore, llmBatchEmbed, storeDocumentsBatch } from '../../../../infrastructure/adapters/bridge.js'
import { chunkDocument } from '../../../../domain/services/chunker.js'
import type { EngineCtx } from '../context.js'

/**
 * ProgressTracker — Centralizes indexing metrics and manages periodic persistence.
 */
export class ProgressTracker {
  totalFiles = 0
  totalChunks = 0
  totalEmbeddings = 0
  private filesSinceLastSave = 0
  private readonly SAVE_THRESHOLD = 50
  private saveInProgress = false

  constructor(private ctx: EngineCtx) {}

  async track(result: { chunks: number; embeddings: number }) {
    this.totalChunks += result.chunks
    this.totalEmbeddings += result.embeddings
    this.filesSinceLastSave++

    if (this.filesSinceLastSave >= this.SAVE_THRESHOLD) {
      await this.checkpoint()
    }
  }

  async checkpoint() {
    if (this.saveInProgress) return
    this.saveInProgress = true
    try {
      await flushVectorStore()
      await this.ctx.incrementalIndex.save()
      this.ctx.logger.debug?.('Indexing: Progress saved to disk (checkpoint)')
      this.filesSinceLastSave = 0
    } finally {
      this.saveInProgress = false
    }
  }
}

/**
 * Chunks content, generates embeddings and stores them in the vector store.
 * Shared by DatabaseProcessor and WebProcessor.
 */
export async function chunkAndStore(
  content: string,
  id: string,
  type: string,
  metadata: Record<string, string>,
  sourcePath: string,
  sourceType: string,
): Promise<number> {
  const chunks = chunkDocument(content, id, type, metadata)
  if (chunks.length === 0) return 0

  const contents = chunks.map(c => c.content)
  const embeddings = await llmBatchEmbed(contents)

  await storeDocumentsBatch(
    chunks.map(c => c.id),
    chunks.map(() => sourcePath),
    contents,
    chunks.map(() => sourceType),
    embeddings,
  )

  return chunks.length
}

/**
 * WorkerPool — Simple concurrency controller for parallel task execution.
 */
export class WorkerPool {
  private static readonly CONCURRENCY = Math.max(4, Math.min(os.cpus().length, 16))

  static async run<T>(items: T[], handler: (item: T) => Promise<void>) {
    let next = 0
    await Promise.all(Array.from({ length: this.CONCURRENCY }, async () => {
      while (next < items.length) {
        const item = items[next++]
        if (item) await handler(item)
      }
    }))
  }
}

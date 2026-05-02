import { WebScraper } from '../../../../../infrastructure/io/web-scraper.js'
import { chunkAndStore, WorkerPool, ProgressTracker } from '../utils.js'
import type { EngineCtx } from '../../context.js'

/**
 * WebProcessor — Fetches and indexes web URLs into the vector store (Phase 2D).
 */
export class WebProcessor {
  constructor(private ctx: EngineCtx, private tracker: ProgressTracker) {}

  async process(urls: string[]): Promise<void> {
    if (urls.length === 0) return

    this.ctx.logger.info(`Web: Scraping ${urls.length} URLs`)
    const scraper = new WebScraper(this.ctx.logger)

    try {
      const docs = await scraper.fetchMultiple(urls)

      await WorkerPool.run(docs, async (doc) => {
        try {
          const count = await chunkAndStore(
            doc.content, doc.id, 'md',
            doc.metadata, doc.url, 'url',
          )
          this.tracker.totalChunks += count
          this.tracker.totalEmbeddings += count
        } catch (error) {
          this.ctx.logger.warn(`Web: Failed to process ${doc.url}: ${error}`)
        }
      })
    } catch (error) {
      this.ctx.logger.warn(`Web: Scraping error: ${error}`)
    }
  }
}

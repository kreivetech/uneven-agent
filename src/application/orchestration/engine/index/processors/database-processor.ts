import { DatabaseLoader } from '../../../../../infrastructure/io/db-loader.js'
import { chunkAndStore, ProgressTracker } from '../utils.js'
import type { EngineCtx } from '../../context.js'
import type { DbConfig } from '../../../../../../types/index.js'

/**
 * DatabaseProcessor — Ingests, masks and indexes database documents (Phase 2C).
 */
export class DatabaseProcessor {
  constructor(private ctx: EngineCtx, private tracker: ProgressTracker) {}

  async process(dbConfig: DbConfig | undefined): Promise<void> {
    if (!dbConfig?.url) return

    this.ctx.logger.info(`Database: Connecting to ${dbConfig.url.split('://')[0].toUpperCase()}`)
    const loader = new DatabaseLoader(dbConfig, this.ctx.logger, this.ctx.projectRoot)

    try {
      await loader.initialize()
      const tables = (dbConfig.tables ?? []).map(t => (typeof t === 'string' ? t : (t as { name: string }).name))
      const docs = await loader.loadDocuments(tables)

      for (const doc of docs) {
        try {
          const content = this.maskContent(doc.id, doc.content)
          const count = await chunkAndStore(
            content, doc.id, 'json',
            { path: doc.path, source: 'database', ...doc.metadata },
            doc.path, 'database',
          )
          this.tracker.totalChunks += count
          this.tracker.totalEmbeddings += count
        } catch (error) {
          this.ctx.logger.warn(`Database: Failed to process ${doc.id}: ${error}`)
        }
      }

      await loader.close()
    } catch (error) {
      this.ctx.logger.warn(`Database: Error during processing: ${error}`)
    }
  }

  private maskContent(docId: string, rawContent: string): string {
    try {
      const row = JSON.parse(rawContent) as Record<string, unknown>
      const result = this.ctx.dataSecurity.maskResult({
        columns: Object.keys(row),
        rows: [row],
        rowCount: 1,
        durationMs: 0,
      })
      if (result.audit.wasBlocked) {
        this.ctx.logger.debug?.(
          `Database: Masked sensitive fields in ${docId}: ${result.audit.reasons.join(', ')}`
        )
      }
      return JSON.stringify(result.masked.rows[0], null, 2)
    } catch {
      return rawContent
    }
  }
}

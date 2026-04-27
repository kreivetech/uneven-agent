import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { flushVectorStore, isNativeAvailable, llmBatchEmbed, storeDocumentsBatch } from '../../../infrastructure/adapters/bridge.js'
import { chunkDocument } from '../../../domain/services/chunker.js'
import { DatabaseLoader } from '../../../infrastructure/io/db-loader.js'
import { WebScraper } from '../../../infrastructure/io/web-scraper.js'
import { IndexPlanner, DEFAULT_MAX_FILE_BYTES, HARD_SKIP_BYTES, formatBytes } from '../../../domain/services/index-planner.js'
import { processFile, getFilesRecursive } from './file-reader.js'
import type { EngineCtx } from './context.js'

export async function doPlanIndex(ctx: EngineCtx, maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  const dirs  = ctx.config.knowledge?.dirs  || []
  const files = ctx.config.knowledge?.files || []
  const allFiles: string[] = [...files]

  for (const dir of dirs) {
    try {
      const absDir = path.resolve(ctx.projectRoot, dir)
      allFiles.push(...(await getFilesRecursive(absDir)))
    } catch { /* ignore unreadable dirs */ }
  }

  return new IndexPlanner(maxFileBytes).plan(allFiles, ctx.config.brain)
}

/**
 * Shared helper for chunking, embedding and storing content in the vector store.
 */
async function chunkAndStore(
  content: string, 
  id: string, 
  type: string, 
  metadata: any,
  sourcePath: string,
  sourceType: string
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

export async function doIndex(ctx: EngineCtx, skipPaths: Set<string> = new Set()): Promise<void> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  try {
    ctx.logger.info('=== KNOWLEDGE BASE INDEXING ===')

    if (!isNativeAvailable()) throw new Error('Native binding not available')

    const dirs = ctx.config.knowledge?.dirs || []
    const files = ctx.config.knowledge?.files || []
    const urls = ctx.config.knowledge?.urls || []
    const dbConfig = ctx.config.knowledge?.db
    ctx.logger.debug(`Indexer: discovery in dirs=[${dirs.join(',')}] files=[${files.join(',')}]`)

    const filesToProcess = new Set<string>()
    for (const dir of dirs) {
      const absDir = path.resolve(ctx.projectRoot, dir)
      if (!fs.existsSync(absDir)) {
        ctx.logger.debug(`Indexer: dir NOT FOUND: ${absDir}`)
        continue
      }
      
      const found = await getFilesRecursive(absDir)
      ctx.logger.debug(`Indexer: getFilesRecursive found ${found.length} files in ${absDir}`)
      for (const f of found) {
        filesToProcess.add(path.resolve(f))
      }
    }

    let totalFiles = 0
    let totalChunks = 0
    let totalEmbeddings = 0
    let filesProcessedSinceLastSave = 0
    const FILES_PER_SAVE = 50
    const INDEX_CONCURRENCY = Math.max(4, Math.min(os.cpus().length, 16))

    let saveInProgress = false
    const saveProgress = async () => {
      if (saveInProgress) return
      saveInProgress = true
      filesProcessedSinceLastSave = 0
      try {
        await flushVectorStore()
        await ctx.incrementalIndex.save()
        ctx.logger.debug('Indexing: progress saved to disk')
      } finally {
        saveInProgress = false
      }
    }

    const runWorkerPool = async (items: string[], handler: (item: string) => Promise<void>) => {
      let next = 0
      await Promise.all(Array.from({ length: INDEX_CONCURRENCY }, async () => {
        while (next < items.length) await handler(items[next++])
      }))
    }

    // Phase 2A: directories
    if (dirs.length > 0) {
      ctx.logger.info(`Files: Scanning ${dirs.length} directories`)

      for (const dir of dirs) {
        try {
          const absDir = path.resolve(ctx.projectRoot, dir)
          const fileList = await getFilesRecursive(absDir)
          totalFiles += fileList.length

          const toIndex = await ctx.incrementalIndex.needsIndexing(fileList)
          ctx.logger.debug(
            `Files: ${fileList.length} found in ${dir} — ${toIndex.length} to index, ${fileList.length - toIndex.length} unchanged`
          )

          await runWorkerPool(toIndex, async (filePath) => {
            try {
              const result = await processFile(ctx, filePath, skipPaths, HARD_SKIP_BYTES, formatBytes)
              if (result) {
                totalChunks += result.chunks
                totalEmbeddings += result.embeddings
                filesProcessedSinceLastSave++
                if (filesProcessedSinceLastSave >= FILES_PER_SAVE) await saveProgress()
              }
            } catch (error) {
              ctx.logger.warning(`Files: Error processing ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
            }
          })
          await saveProgress()
        } catch (error) {
          ctx.logger.warning(`Files: Error scanning ${dir}: ${error}`)
        }
      }
    }

    // Phase 2B: specific files
    if (files.length > 0) {
      const absFiles = files.map(f => path.resolve(ctx.projectRoot, f))
      const toIndex = await ctx.incrementalIndex.needsIndexing(absFiles)
      ctx.logger.info(`Files: ${files.length} specific files — ${toIndex.length} to index, ${files.length - toIndex.length} unchanged`)

      await runWorkerPool(toIndex, async (filePath) => {
        try {
          const result = await processFile(ctx, filePath, skipPaths, HARD_SKIP_BYTES, formatBytes)
          if (result) {
            totalChunks += result.chunks
            totalEmbeddings += result.embeddings
            filesProcessedSinceLastSave++
            if (filesProcessedSinceLastSave >= FILES_PER_SAVE) await saveProgress()
          }
        } catch (error) {
          ctx.logger.warning(`Files: Error loading ${filePath}: ${error}`)
        }
      })
      await saveProgress()
    }

    // Phase 2C: database
    if (dbConfig?.url) {
      ctx.logger.info(`Database: Connecting to ${dbConfig.url.split('://')[0].toUpperCase()}`)
      const loader = new DatabaseLoader(dbConfig, ctx.logger, ctx.projectRoot)

      try {
        await loader.initialize()
        const tables = dbConfig.tables || []
        const dbDocs = await loader.loadDocuments(tables.map(table => (typeof table === 'string' ? table : (table as any).name)))

        for (const doc of dbDocs) {
          try {
            // Apply data security masking to the database document
            let content = doc.content
            try {
              const rows = JSON.parse(doc.content)
              const result = ctx.dataSecurity.maskResult({
                columns: Object.keys(rows),
                rows: [rows],
                rowCount: 1,
                durationMs: 0
              })
              content = JSON.stringify(result.masked.rows[0], null, 2)
              if (result.audit.wasBlocked) {
                ctx.logger.debug(`Database: Masked sensitive data in ${doc.id}: ${result.audit.reasons.join(', ')}`)
              }
            } catch (pErr) {
              ctx.logger.debug(`Database: Could not parse doc ${doc.id} as JSON for masking: ${pErr}`)
            }

            const count = await chunkAndStore(
              content, 
              doc.id, 
              'json', 
              { path: doc.path, source: 'database', ...doc.metadata },
              doc.path,
              'database'
            )
            totalChunks += count
            totalEmbeddings += count
          } catch (error) {
            ctx.logger.warning(`Database: Processing error for ${doc.id}: ${error}`)
          }
        }
        await loader.close()
      } catch (error) {
        ctx.logger.warning(`Database: Error: ${error}`)
      }
    }

    // Phase 2D: web URLs
    if (urls.length > 0) {
      ctx.logger.info(`Web: Scraping ${urls.length} URLs`)
      const scraper = new WebScraper(ctx.logger)

      try {
        const webDocs = await scraper.fetchMultiple(urls)
        let nextIdx = 0
        await Promise.all(Array.from({ length: INDEX_CONCURRENCY }, async () => {
          while (nextIdx < webDocs.length) {
            const doc = webDocs[nextIdx++]
            try {
              const count = await chunkAndStore(
                doc.content,
                doc.id,
                'md',
                doc.metadata,
                doc.url,
                'url'
              )
              totalChunks += count
              totalEmbeddings += count
            } catch (error) {
              ctx.logger.warning(`Web: Error processing ${doc.url}: ${error}`)
            }
          }
        }))
      } catch (error) {
        ctx.logger.warning(`Web: Error: ${error}`)
      }
    }

    await flushVectorStore()
    await ctx.incrementalIndex.save()

    await ctx.session.markIndexed({
      dirs: ctx.config.knowledge?.dirs ?? [],
      files: ctx.config.knowledge?.files ?? [],
      urls: ctx.config.knowledge?.urls ?? [],
      dbConnected: !!ctx.config.knowledge?.db,
    })

    ctx.emitEvent('indexed', { totalDocuments: totalFiles, totalChunks, totalEmbeddings, diskSize: 0 })
    ctx.logger.info(`=== INDEXING COMPLETE: ${totalFiles} files, ${totalChunks} chunks, ${totalEmbeddings} embeddings ===`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.error(`Indexing failed: ${message}`)
    throw error
  }
}

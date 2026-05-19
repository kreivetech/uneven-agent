import * as path from 'path'
import { flushVectorStore, isNativeAvailable, scanProject } from '../../../infrastructure/adapters/bridge.js'
import { IndexPlanner, DEFAULT_MAX_FILE_BYTES } from '../../../domain/services/index-planner.js'
import { getFilesRecursive } from './file-reader.js'
import { ProgressTracker } from './index/utils.js'
import { FileProcessor } from './index/processors/file-processor.js'
import { DatabaseProcessor } from './index/processors/database-processor.js'
import { WebProcessor } from './index/processors/web-processor.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'
import type { EngineCtx } from './context.js'

export async function doPlanIndex(ctx: EngineCtx, maxFileBytes = DEFAULT_MAX_FILE_BYTES) {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  const dirs  = ctx.config.knowledge?.dirs  ?? []
  const files = ctx.config.knowledge?.files ?? []
  let allFiles: string[] = [...files]

  if (isNativeAvailable()) {
    const result = await scanProject(dirs)
    allFiles = [...new Set([...allFiles, ...result.files])]
  } else {
    for (const dir of dirs) {
      try {
        allFiles.push(...(await getFilesRecursive(path.resolve(ctx.projectRoot, dir))))
      } catch { /* ignore unreadable dirs */ }
    }
    allFiles = [...new Set(allFiles)]
  }

  return new IndexPlanner(maxFileBytes).plan(allFiles, ctx.config.brain)
}

export async function doIndex(ctx: EngineCtx, skipPaths: Set<string> = new Set()): Promise<void> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  try {
    ctx.logger.info('=== KNOWLEDGE BASE INDEXING ===')
    if (!isNativeAvailable()) throw new Error('Native binding not available')

    const { dirs = [], files = [], urls = [], db } = ctx.config.knowledge ?? {}
    ctx.logger.debug?.(`Indexer: dirs=[${dirs.join(',')}] files=[${files.join(',')}]`)

    const tracker      = new ProgressTracker(ctx)
    await ctx.incrementalIndex.pruneDeletedFiles()
    const fileProcessor = new FileProcessor(ctx, tracker)
    const dbProcessor   = new DatabaseProcessor(ctx, tracker)
    const webProcessor  = new WebProcessor(ctx, tracker)

    await fileProcessor.processDirectories(dirs, skipPaths)
    await tracker.checkpoint()
    await fileProcessor.processFiles(files, skipPaths)
    await tracker.checkpoint()
    await dbProcessor.process(db)
    await webProcessor.process(urls)

    await flushVectorStore()
    await ctx.incrementalIndex.save()

    await ctx.session.markIndexed({ dirs, files, urls, dbConnected: !!db })
    ctx.emitEvent('indexed', {
      totalDocuments:  tracker.totalFiles,
      totalChunks:     tracker.totalChunks,
      totalEmbeddings: tracker.totalEmbeddings,
      diskSize: 0,
    })
    ctx.logger.info(
      `=== INDEXING COMPLETE: ${tracker.totalFiles} files, ${tracker.totalChunks} chunks, ${tracker.totalEmbeddings} embeddings ===`
    )
  } catch (error) {
    ctx.logger.error(`Indexing failed: ${sanitizeEngineError(error)}`)
    throw error
  }
}

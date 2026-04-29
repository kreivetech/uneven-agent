import * as path from 'path'
import { processFile, getFilesRecursive } from '../../file-reader.js'
import { HARD_SKIP_BYTES, formatBytes } from '../../../../../domain/services/index-planner.js'
import { WorkerPool, ProgressTracker } from '../utils.js'
import type { EngineCtx } from '../../context.js'

/**
 * FileProcessor — Handles discovery and indexing of directories and individual files.
 */
export class FileProcessor {
  constructor(private ctx: EngineCtx, private tracker: ProgressTracker) {}

  /**
   * Scans and indexes all files within the configured directories.
   */
  async processDirectories(dirs: string[], skipPaths: Set<string>) {
    if (dirs.length === 0) return

    this.ctx.logger.info(`Files: Scanning ${dirs.length} directories`)

    for (const dir of dirs) {
      try {
        const absDir = path.resolve(this.ctx.projectRoot, dir)
        const fileList = await getFilesRecursive(absDir)
        
        const toIndex = await this.ctx.incrementalIndex.needsIndexing(fileList)
        this.ctx.logger.debug?.(
          `Files: ${fileList.length} files in ${dir} — ${toIndex.length} new/changed, ${fileList.length - toIndex.length} unchanged`
        )

        this.tracker.totalFiles += fileList.length

        await WorkerPool.run(toIndex, async (filePath) => {
          try {
            const result = await processFile(this.ctx, filePath, skipPaths, HARD_SKIP_BYTES, formatBytes)
            if (result) await this.tracker.track(result)
          } catch (error) {
            this.ctx.logger.warn?.(`Files: Error processing ${filePath}: ${error}`)
          }
        })
      } catch (error) {
        this.ctx.logger.warn?.(`Files: Error scanning directory ${dir}: ${error}`)
      }
    }
  }

  /**
   * Indexes specific individual files.
   */
  async processFiles(files: string[], skipPaths: Set<string>) {
    if (files.length === 0) return

    const absFiles = files.map(f => path.resolve(this.ctx.projectRoot, f))
    const toIndex = await this.ctx.incrementalIndex.needsIndexing(absFiles)
    
    this.ctx.logger.info(`Files: Processing ${files.length} specific files — ${toIndex.length} to index`)
    this.tracker.totalFiles += files.length

    await WorkerPool.run(toIndex, async (filePath) => {
      try {
        const result = await processFile(this.ctx, filePath, skipPaths, HARD_SKIP_BYTES, formatBytes)
        if (result) await this.tracker.track(result)
      } catch (error) {
        this.ctx.logger.warn?.(`Files: Error processing individual file ${filePath}: ${error}`)
      }
    })
  }
}

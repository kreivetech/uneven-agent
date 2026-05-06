import * as fs from 'fs/promises';
import * as path from 'path';
import type { Logger, AnalystJob, AnalystTask } from '../../interfaces/index.js';
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js';

/**
 * AnalystJobManager — Manages persistence and state for Data Analyst jobs.
 * Handles job lifecycle, task results caching, and write serialization.
 */
export class AnalystJobManager {
  private cacheDir: string;
  private logger: Logger;
  // Per-job write locks — serializes concurrent saveJobState() calls for the same job
  private _writeLocks = new Map<string, Promise<void>>();

  constructor(logger: Logger, baseDir: string = process.cwd()) {
    this.logger = logger;
    this.cacheDir = path.join(baseDir, '.uneven', 'cache', 'analyst');
  }

  /**
   * Initialize a new job with a set of tables
   */
  async createJob(id: string, dbUrl: string, tables: string[], goal: string): Promise<AnalystJob> {
    await this.ensureCacheDir();
    
    const job: AnalystJob = {
      id,
      startTime: Date.now(),
      goal,
      dbUrl,
      tasks: tables.map(table => ({
        id: `task_${table}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        tableName: table,
        status: 'pending',
        attempts: 0
      }))
    };

    await this.saveJobState(job);
    this.logger.info(`AnalystJobManager: Created job ${id} with ${tables.length} tasks`);
    return job;
  }

  /**
   * Save result of a specific task to disk
   */
  async saveTaskResult(jobId: string, tableName: string, result: any): Promise<string> {
    const fileName = `result_${jobId}_${tableName}.json`;
    const filePath = path.join(this.cacheDir, fileName);

    let serialized: string;
    try {
      serialized = JSON.stringify(result, null, 2);
    } catch (err) {
      this.logger.error(`AnalystJobManager: result for '${tableName}' is not JSON-serializable: ${sanitizeEngineError(err)}`);
      throw new Error(`saveTaskResult: serialization failed for ${tableName}`);
    }

    await fs.writeFile(filePath, serialized, 'utf-8');
    return filePath;
  }

  /**
   * Load job state from disk
   */
  async loadJobState(jobId: string): Promise<AnalystJob | null> {
    const filePath = path.join(this.cacheDir, `job_${jobId}.json`);
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(content);
    } catch (err) {
      // If file doesn't exist, it's not necessarily an error to log at high level
      this.logger.debug?.(`AnalystJobManager: could not load job ${jobId}: ${sanitizeEngineError(err)}`);
      return null;
    }
  }

  /**
   * Update job state on disk.
   * Writes are serialized per job-id to prevent concurrent read-modify-write races.
   */
  async saveJobState(job: AnalystJob): Promise<void> {
    const filePath = path.join(this.cacheDir, `job_${job.id}.json`);
    const previous = this._writeLocks.get(job.id) ?? Promise.resolve();
    
    const next = previous.then(async () => {
      try {
        await fs.writeFile(filePath, JSON.stringify(job, null, 2), 'utf-8');
      } catch (err) {
        this.logger.error(`AnalystJobManager: failed to save job state ${job.id}: ${sanitizeEngineError(err)}`);
        throw err;
      }
    });

    // Store without the rejection so the chain doesn't break on next call
    this._writeLocks.set(job.id, next.catch(() => {}));
    return next;
  }

  /**
   * List all pending or failed jobs in cache
   */
  async findIncompleteJobs(): Promise<string[]> {
    try {
      await this.ensureCacheDir();
      const files = await fs.readdir(this.cacheDir);
      return files
        .filter(f => f.startsWith('job_') && f.endsWith('.json'))
        .map(f => f.replace('job_', '').replace('.json', ''));
    } catch (err) {
      this.logger.warn(`AnalystJobManager: failed to list incomplete jobs: ${sanitizeEngineError(err)}`);
      return [];
    }
  }

  /**
   * Clear all analyst cache files
   */
  async clearCache(): Promise<number> {
    try {
      const files = await fs.readdir(this.cacheDir);
      let count = 0;
      for (const file of files) {
        try {
          await fs.unlink(path.join(this.cacheDir, file));
          count++;
        } catch (err) {
          this.logger.debug?.(`AnalystJobManager: could not delete ${file}: ${sanitizeEngineError(err)}`);
        }
      }
      this.logger.info(`AnalystJobManager: Cleared ${count} cache files`);
      return count;
    } catch (err) {
      this.logger.error(`AnalystJobManager: failed to clear cache: ${sanitizeEngineError(err)}`);
      return 0;
    }
  }

  private async ensureCacheDir(): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
  }
}

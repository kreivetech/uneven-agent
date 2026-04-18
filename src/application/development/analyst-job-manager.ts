import * as fs from 'fs/promises';
import * as path from 'path';
import { Logger } from '../../infrastructure/index.js';

export interface AnalystTask {
  id: string;
  tableName: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  resultPath?: string;
  error?: string;
  attempts: number;
}

export interface AnalystJob {
  id: string;
  startTime: number;
  goal: string;
  dbUrl: string;
  tasks: AnalystTask[];
}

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
      throw new Error(
        `saveTaskResult: result for '${tableName}' is not JSON-serializable: ${err instanceof Error ? err.message : String(err)}`
      );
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
    } catch {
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
    const next = previous.then(() =>
      fs.writeFile(filePath, JSON.stringify(job, null, 2), 'utf-8')
    );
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
    } catch {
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
        } catch { /* skip files that cannot be deleted (permissions, locks) */ }
      }
      this.logger.info(`AnalystJobManager: Cleared ${count} cache files`);
      return count;
    } catch {
      return 0;
    }
  }

  private async ensureCacheDir(): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
  }
}

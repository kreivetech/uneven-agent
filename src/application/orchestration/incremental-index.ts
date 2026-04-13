/**
 * Incremental Index
 *
 * Tracks file hashes to detect changes since the last index run.
 * Only modified or new files are re-embedded — unchanged files are skipped.
 *
 * State persisted at .uneven/index-state.json
 */

import * as fs from 'fs'
import * as crypto from 'crypto'
import * as path from 'path'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface FileRecord {
  path: string          // absolute path
  hash: string          // SHA-256 of file content
  size: number          // bytes
  indexedAt: string     // ISO 8601
  chunkIds: string[]    // vector store chunk IDs for this file
}

export interface IndexState {
  version: number
  createdAt: string
  updatedAt: string
  files: Record<string, FileRecord>   // keyed by absolute path
}

export type FileStatus = 'new' | 'modified' | 'unchanged' | 'deleted'

export interface FileChangeSet {
  new: string[]
  modified: string[]
  unchanged: string[]
  deleted: string[]
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STATE_FILE = '.uneven/index-state.json'
const STATE_VERSION = 1

// ─── IncrementalIndex ─────────────────────────────────────────────────────────

export class IncrementalIndex {
  private statePath: string
  private state: IndexState

  constructor(projectRoot: string = process.cwd()) {
    this.statePath = path.join(projectRoot, STATE_FILE)
    this.state = this.load()
  }

  // ── File Status ─────────────────────────────────────────────────────────────

  /**
   * Compute the status of a single file vs the last index.
   */
  status(filePath: string): FileStatus {
    const abs = path.resolve(filePath)

    if (!fs.existsSync(abs)) return 'deleted'

    const record = this.state.files[abs]
    if (!record) return 'new'

    const currentHash = this.hashFile(abs)
    return currentHash === record.hash ? 'unchanged' : 'modified'
  }

  /**
   * Compute the change set for a list of files.
   * Also detects deleted files (in state but no longer on disk).
   */
  diff(filePaths: string[]): FileChangeSet {
    const absSet = new Set(filePaths.map(f => path.resolve(f)))
    const result: FileChangeSet = { new: [], modified: [], unchanged: [], deleted: [] }

    // Check each provided file
    for (const abs of absSet) {
      const s = this.status(abs)
      if (s === 'new') result.new.push(abs)
      else if (s === 'modified') result.modified.push(abs)
      else if (s === 'unchanged') result.unchanged.push(abs)
      else result.deleted.push(abs)
    }

    // Find files in state that are no longer in the provided list (deleted from dirs)
    for (const abs of Object.keys(this.state.files)) {
      if (!absSet.has(abs) && !fs.existsSync(abs)) {
        result.deleted.push(abs)
      }
    }

    return result
  }

  /**
   * Returns only the files that need (re-)indexing: new + modified.
   */
  needsIndexing(filePaths: string[]): string[] {
    const changes = this.diff(filePaths)
    return [...changes.new, ...changes.modified]
  }

  // ── Record Updates ──────────────────────────────────────────────────────────

  /**
   * Record a file as successfully indexed.
   * Call this after embedding + storing all chunks for the file.
   */
  markIndexed(filePath: string, chunkIds: string[]): void {
    const abs = path.resolve(filePath)

    if (!fs.existsSync(abs)) return

    const stat = fs.statSync(abs)
    const hash = this.hashFile(abs)

    this.state.files[abs] = {
      path: abs,
      hash,
      size: stat.size,
      indexedAt: new Date().toISOString(),
      chunkIds,
    }

    this.state.updatedAt = new Date().toISOString()
  }

  /**
   * Remove a file from the index state (after it was deleted or removed from dirs).
   * Returns the chunk IDs that were associated with this file (for vector store cleanup).
   */
  removeFile(filePath: string): string[] {
    const abs = path.resolve(filePath)
    const record = this.state.files[abs]
    if (!record) return []

    delete this.state.files[abs]
    this.state.updatedAt = new Date().toISOString()

    return record.chunkIds
  }

  /**
   * Get stored chunk IDs for a file (needed to remove old chunks from vector store).
   */
  getChunkIds(filePath: string): string[] {
    const abs = path.resolve(filePath)
    return this.state.files[abs]?.chunkIds ?? []
  }

  // ── Persistence ─────────────────────────────────────────────────────────────

  /**
   * Persist state to disk. Call after a batch of markIndexed() calls.
   */
  save(): void {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true })
    // Atomic write: write to a temp file then rename.
    // rename() is atomic on POSIX — a concurrent reader never sees a partial file.
    const tmp = this.statePath + '.tmp'
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8')
      fs.renameSync(tmp, this.statePath)
    } catch (err) {
      // Clean up temp file so it does not silently replace state on next run
      try { fs.unlinkSync(tmp) } catch { /* already gone */ }
      throw err
    }
  }

  /**
   * Clear all state (used by `uneven reset`).
   */
  clear(): void {
    this.state = this.emptyState()
    if (fs.existsSync(this.statePath)) {
      fs.unlinkSync(this.statePath)
    }
  }

  /**
   * Summary stats for CLI output.
   */
  stats(): { total: number; lastUpdated: string | null } {
    return {
      total: Object.keys(this.state.files).length,
      lastUpdated: this.state.updatedAt || null,
    }
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private load(): IndexState {
    if (!fs.existsSync(this.statePath)) return this.emptyState()
    try {
      const raw = fs.readFileSync(this.statePath, 'utf8')
      const parsed = JSON.parse(raw) as IndexState
      if (parsed.version !== STATE_VERSION) return this.emptyState()
      return parsed
    } catch {
      return this.emptyState()
    }
  }

  private emptyState(): IndexState {
    return {
      version: STATE_VERSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      files: {},
    }
  }

  private hashFile(absPath: string): string {
    try {
      const content = fs.readFileSync(absPath)
      return crypto.createHash('sha256').update(content).digest('hex')
    } catch {
      return ''
    }
  }
}

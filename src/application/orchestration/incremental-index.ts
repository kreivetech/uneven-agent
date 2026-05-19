/**
 * Incremental Index
 *
 * Tracks file hashes to detect changes since the last index run.
 * Only modified or new files are re-embedded — unchanged files are skipped.
 *
 * State persisted at .uneven/index-state.json
 */

import * as fsSync from 'fs'
import * as fs from 'fs/promises'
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
   * Async: uses non-blocking I/O for hash computation.
   */
  async status(filePath: string): Promise<FileStatus> {
    const abs = path.resolve(filePath)

    try {
      await fs.access(abs)
    } catch {
      return 'deleted'
    }

    const record = this.state.files[abs]
    if (!record) return 'new'

    const currentHash = await this.hashFileAsync(abs)
    if (!currentHash) return 'deleted'  // file disappeared between access and readFile
    return currentHash === record.hash ? 'unchanged' : 'modified'
  }

  /**
   * Compute the change set for a list of files.
   * All status checks run concurrently via Promise.all.
   * Also detects deleted files (in state but no longer on disk).
   */
  async diff(filePaths: string[]): Promise<FileChangeSet> {
    const absSet = new Set(filePaths.map(f => path.resolve(f)))
    const result: FileChangeSet = { new: [], modified: [], unchanged: [], deleted: [] }

    // Check all files concurrently
    const entries = await Promise.all(
      [...absSet].map(async abs => ({ abs, s: await this.status(abs) }))
    )

    for (const { abs, s } of entries) {
      if (s === 'new') result.new.push(abs)
      else if (s === 'modified') result.modified.push(abs)
      else if (s === 'unchanged') result.unchanged.push(abs)
      else result.deleted.push(abs)
    }

    // Find files in state that are no longer on disk (deleted from dirs)
    const stalePaths = Object.keys(this.state.files).filter(abs => !absSet.has(abs))
    const staleChecks = await Promise.all(
      stalePaths.map(async abs => {
        try { await fs.access(abs); return null } catch { return abs }
      })
    )
    for (const abs of staleChecks) {
      if (abs !== null) result.deleted.push(abs)
    }

    return result
  }

  /**
   * Returns only the files that need (re-)indexing: new + modified.
   */
  async needsIndexing(filePaths: string[]): Promise<string[]> {
    const changes = await this.diff(filePaths)
    return [...changes.new, ...changes.modified]
  }

  // ── Record Updates ──────────────────────────────────────────────────────────

  /**
   * Record a file as successfully indexed.
   * Async: uses non-blocking stat and hash I/O.
   */
  async markIndexed(filePath: string, chunkIds: string[]): Promise<void> {
    const abs = path.resolve(filePath)

    let stat: fsSync.Stats
    try {
      stat = await fs.stat(abs)
    } catch {
      return
    }

    const hash = await this.hashFileAsync(abs)
    if (!hash) return  // file disappeared or became unreadable — skip to avoid empty-hash record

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
   * Record a file using a pre-computed hash and size.
   *
   * Use this when the caller already holds the file buffer — it avoids
   * reading the file a second time just to compute the hash.
   *
   * The hash must be a SHA-256 hex digest of the raw file bytes.
   */
  markIndexedWithHash(filePath: string, hash: string, size: number, chunkIds: string[]): void {
    if (!hash) throw new Error(`markIndexedWithHash: hash must not be empty (${filePath})`)
    if (size < 0) throw new Error(`markIndexedWithHash: size must be >= 0 (${filePath})`)
    if (!Array.isArray(chunkIds)) throw new Error(`markIndexedWithHash: chunkIds must be an array (${filePath})`)

    const abs = path.resolve(filePath)

    this.state.files[abs] = {
      path: abs,
      hash,
      size,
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
   * Scans all indexed files in the state. If any file is no longer accessible on disk,
   * it removes it from the state and saves the index state file immediately.
   * Returns the number of pruned files.
   */
  async pruneDeletedFiles(): Promise<number> {
    let pruned = 0
    for (const absPath of Object.keys(this.state.files)) {
      try {
        await fs.access(absPath)
      } catch {
        this.removeFile(absPath)
        pruned++
      }
    }
    if (pruned > 0) {
      await this.save()
    }
    return pruned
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
   * Asynchronous atomic write — rename() is atomic on POSIX so a concurrent
   * reader never sees a partial file.
   */
  async save(): Promise<void> {
    const dir = path.dirname(this.statePath)
    try {
      await fs.mkdir(dir, { recursive: true })
    } catch { /* exists */ }

    const tmp = this.statePath + '.tmp'
    try {
      await fs.writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8')
      await fs.rename(tmp, this.statePath)
    } catch (err) {
      try { fsSync.unlinkSync(tmp) } catch { /* already gone */ }
      throw err
    }
  }

  /**
   * Clear all state (used by `uneven reset`).
   */
  clear(): void {
    this.state = this.emptyState()
    if (fsSync.existsSync(this.statePath)) {
      fsSync.unlinkSync(this.statePath)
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

  /**
   * Generates a compact string map of all indexed files for LLM context.
   * Returns relative paths from the provided root.
   */
  getFilesMap(root: string): string {
    const absRoot = path.resolve(root)
    const paths = Object.keys(this.state.files)
      .map(abs => path.relative(absRoot, abs))
      .filter(rel => !rel.startsWith('..')) // only inside root
      .sort()

    if (paths.length === 0) return '(No files indexed in knowledge base)'

    // Cap the map so a large project cannot overflow the LLM context window.
    const MAX_FILES = 800
    if (paths.length > MAX_FILES) {
      return paths.slice(0, MAX_FILES).join('\n') +
        `\n... (${paths.length - MAX_FILES} more files — re-index or narrow dirs)`
    }
    return paths.join('\n')
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  /**
   * Compute SHA-256 hash of a raw file Buffer.
   * Use this when the caller already holds the buffer to avoid an extra read.
   */
  static hashBuffer(buf: Buffer): string {
    return crypto.createHash('sha256').update(buf).digest('hex')
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private load(): IndexState {
    if (!fsSync.existsSync(this.statePath)) return this.emptyState()
    try {
      const raw = fsSync.readFileSync(this.statePath, 'utf8')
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

  private async hashFileAsync(absPath: string): Promise<string> {
    try {
      const buf = await fs.readFile(absPath)
      return crypto.createHash('sha256').update(buf).digest('hex')
    } catch {
      return ''
    }
  }
}

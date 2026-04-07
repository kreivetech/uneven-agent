/**
 * Snapshot Manager
 *
 * Creates and restores file backups before any Timoro fix is applied.
 * Stored at .timoro/snapshots/{timestamp}-{hash}-{filename}
 *
 * Each snapshot is self-contained: the restore path is embedded in the
 * snapshot manifest so `timoro restore` can work without any external state.
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Snapshot {
  id: string              // UUID
  createdAt: string       // ISO 8601
  originalPath: string    // Absolute path of the original file
  backupPath: string      // Absolute path of the backup file
  reason: string          // Why the snapshot was taken (e.g. "autofix TS2339")
  size: number            // File size in bytes
  checksum: string        // SHA-256 of original content
}

export interface SnapshotManifest {
  snapshots: Snapshot[]
  maxSnapshots: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SNAPSHOTS_DIR = '.timoro/snapshots'
const MANIFEST_FILE = '.timoro/snapshots/manifest.json'
const MAX_SNAPSHOTS = 50   // Keep last 50 snapshots before pruning oldest

// ─── SnapshotManager ─────────────────────────────────────────────────────────

export class SnapshotManager {
  private snapshotsDir: string
  private manifestPath: string

  constructor(projectRoot: string = process.cwd()) {
    this.snapshotsDir = path.join(projectRoot, SNAPSHOTS_DIR)
    this.manifestPath = path.join(projectRoot, MANIFEST_FILE)
    this.ensureDir()
  }

  // ── Core Operations ─────────────────────────────────────────────────────────

  /**
   * Take a snapshot of a file before modifying it.
   * Returns the snapshot record.
   */
  async take(filePath: string, reason: string): Promise<Snapshot> {
    const absolutePath = path.resolve(filePath)

    if (!fs.existsSync(absolutePath)) {
      throw new Error(`Snapshot: file not found: ${absolutePath}`)
    }

    const content = fs.readFileSync(absolutePath)
    const checksum = crypto.createHash('sha256').update(content).digest('hex')
    const id = crypto.randomUUID()
    const timestamp = Date.now()
    const filename = path.basename(absolutePath)
    const shortHash = checksum.slice(0, 8)

    const backupName = `${timestamp}-${shortHash}-${filename}`
    const backupPath = path.join(this.snapshotsDir, backupName)

    // Write backup
    fs.writeFileSync(backupPath, content)

    const snapshot: Snapshot = {
      id,
      createdAt: new Date(timestamp).toISOString(),
      originalPath: absolutePath,
      backupPath,
      reason,
      size: content.length,
      checksum,
    }

    // Update manifest
    const manifest = this.readManifest()
    manifest.snapshots.push(snapshot)
    this.pruneOld(manifest)
    this.writeManifest(manifest)

    return snapshot
  }

  /**
   * Restore a file from snapshot by snapshot ID.
   * Returns true on success.
   */
  restore(snapshotId: string): Snapshot {
    const manifest = this.readManifest()
    const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

    if (!snapshot) {
      throw new Error(`Snapshot not found: ${snapshotId}`)
    }

    if (!fs.existsSync(snapshot.backupPath)) {
      throw new Error(`Backup file missing: ${snapshot.backupPath}`)
    }

    const backup = fs.readFileSync(snapshot.backupPath)

    // Verify checksum before restoring
    const checksum = crypto.createHash('sha256').update(backup).digest('hex')
    if (checksum !== snapshot.checksum) {
      throw new Error(`Snapshot ${snapshotId} checksum mismatch — backup may be corrupted`)
    }

    // Restore
    fs.mkdirSync(path.dirname(snapshot.originalPath), { recursive: true })
    fs.writeFileSync(snapshot.originalPath, backup)

    return snapshot
  }

  /**
   * Restore the most recent snapshot for a specific file.
   */
  restoreLatest(filePath: string): Snapshot {
    const absolutePath = path.resolve(filePath)
    const manifest = this.readManifest()

    const matching = manifest.snapshots
      .filter(s => s.originalPath === absolutePath)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

    if (matching.length === 0) {
      throw new Error(`No snapshots found for: ${filePath}`)
    }

    return this.restore(matching[0].id)
  }

  /**
   * List all snapshots, optionally filtered by file path.
   */
  list(filePath?: string): Snapshot[] {
    const manifest = this.readManifest()

    if (!filePath) {
      return [...manifest.snapshots].reverse() // newest first
    }

    const absolutePath = path.resolve(filePath)
    return manifest.snapshots
      .filter(s => s.originalPath === absolutePath)
      .reverse()
  }

  /**
   * Delete a specific snapshot by ID.
   */
  delete(snapshotId: string): void {
    const manifest = this.readManifest()
    const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

    if (!snapshot) return

    if (fs.existsSync(snapshot.backupPath)) {
      fs.unlinkSync(snapshot.backupPath)
    }

    manifest.snapshots = manifest.snapshots.filter(s => s.id !== snapshotId)
    this.writeManifest(manifest)
  }

  /**
   * Delete all snapshots for a file.
   */
  deleteAll(filePath?: string): void {
    const manifest = this.readManifest()

    const toDelete = filePath
      ? manifest.snapshots.filter(s => s.originalPath === path.resolve(filePath))
      : manifest.snapshots

    for (const snapshot of toDelete) {
      if (fs.existsSync(snapshot.backupPath)) {
        fs.unlinkSync(snapshot.backupPath)
      }
    }

    manifest.snapshots = filePath
      ? manifest.snapshots.filter(s => s.originalPath !== path.resolve(filePath))
      : []

    this.writeManifest(manifest)
  }

  /**
   * Returns disk usage of all snapshots in bytes.
   */
  diskUsage(): number {
    const manifest = this.readManifest()
    return manifest.snapshots.reduce((sum, s) => sum + s.size, 0)
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private ensureDir(): void {
    fs.mkdirSync(this.snapshotsDir, { recursive: true })
  }

  private readManifest(): SnapshotManifest {
    if (!fs.existsSync(this.manifestPath)) {
      return { snapshots: [], maxSnapshots: MAX_SNAPSHOTS }
    }
    try {
      const raw = fs.readFileSync(this.manifestPath, 'utf8')
      return JSON.parse(raw)
    } catch {
      return { snapshots: [], maxSnapshots: MAX_SNAPSHOTS }
    }
  }

  private writeManifest(manifest: SnapshotManifest): void {
    fs.writeFileSync(this.manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  }

  /**
   * Remove oldest snapshots when limit is exceeded, deleting their backup files too.
   */
  private pruneOld(manifest: SnapshotManifest): void {
    const max = manifest.maxSnapshots ?? MAX_SNAPSHOTS

    if (manifest.snapshots.length <= max) return

    const toRemove = manifest.snapshots
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(0, manifest.snapshots.length - max)

    for (const snapshot of toRemove) {
      if (fs.existsSync(snapshot.backupPath)) {
        fs.unlinkSync(snapshot.backupPath)
      }
    }

    manifest.snapshots = manifest.snapshots.filter(
      s => !toRemove.find(r => r.id === s.id)
    )
  }
}

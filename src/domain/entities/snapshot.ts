/**
 * Snapshot Manager
 *
 * Creates and restores file backups before any Uneven fix is applied.
 * Stored at .uneven/snapshots/{timestamp}-{hash}-{filename}
 *
 * Each snapshot is self-contained: the restore path is embedded in the
 * snapshot manifest so `uneven restore` can work without any external state.
 */

import * as fs from 'fs/promises'
import { mkdirSync } from 'fs'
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

const SNAPSHOTS_DIR = '.uneven/snapshots'
const MANIFEST_FILE = '.uneven/snapshots/manifest.json'
const MAX_SNAPSHOTS = 50   // Keep last 50 snapshots before pruning oldest

// ─── SnapshotManager ─────────────────────────────────────────────────────────

export class SnapshotManager {
  private snapshotsDir: string
  private manifestPath: string

  constructor(projectRoot: string = process.cwd()) {
    this.snapshotsDir = path.join(projectRoot, SNAPSHOTS_DIR)
    this.manifestPath = path.join(projectRoot, MANIFEST_FILE)
    // Sync mkdir in constructor — only runs once at startup
    mkdirSync(this.snapshotsDir, { recursive: true })
  }

  // ── Core Operations ─────────────────────────────────────────────────────────

  /**
   * Take a snapshot of a file before modifying it.
   * Returns the snapshot record.
   */
  async take(filePath: string, reason: string): Promise<Snapshot> {
    const absolutePath = path.resolve(filePath)

    const content = await fs.readFile(absolutePath)
      .catch(() => { throw new Error(`Snapshot: file not found: ${absolutePath}`) })

    const checksum = crypto.createHash('sha256').update(content).digest('hex')
    const id = crypto.randomUUID()
    const timestamp = Date.now()
    const filename = path.basename(absolutePath)
    const shortHash = checksum.slice(0, 8)

    const backupName = `${timestamp}-${shortHash}-${filename}`
    const backupPath = path.join(this.snapshotsDir, backupName)

    await fs.writeFile(backupPath, content)

    const snapshot: Snapshot = {
      id,
      createdAt: new Date(timestamp).toISOString(),
      originalPath: absolutePath,
      backupPath,
      reason,
      size: content.length,
      checksum,
    }

    const manifest = await this.readManifest()
    manifest.snapshots.push(snapshot)
    this.pruneOld(manifest)
    await this.writeManifest(manifest)

    return snapshot
  }

  /**
   * Restore a file from snapshot by snapshot ID.
   * Returns the restored snapshot.
   */
  async restore(snapshotId: string): Promise<Snapshot> {
    const manifest = await this.readManifest()
    const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

    if (!snapshot) {
      throw new Error(`Snapshot not found: ${snapshotId}`)
    }

    // Guard against tampered manifest paths escaping the project root
    const projectRoot = path.dirname(path.dirname(this.manifestPath)) // .uneven/snapshots/manifest.json → project
    const resolvedTarget = path.resolve(snapshot.originalPath)
    if (!resolvedTarget.startsWith(projectRoot + path.sep) && resolvedTarget !== projectRoot) {
      throw new Error(`Snapshot ${snapshotId} target path is outside project root — refusing restore`)
    }

    const backup = await fs.readFile(snapshot.backupPath)
      .catch(() => { throw new Error(`Backup file missing: ${snapshot.backupPath}`) })

    // Verify checksum before restoring
    const checksum = crypto.createHash('sha256').update(backup).digest('hex')
    if (checksum !== snapshot.checksum) {
      throw new Error(`Snapshot ${snapshotId} checksum mismatch — backup may be corrupted`)
    }

    await fs.mkdir(path.dirname(resolvedTarget), { recursive: true })
    await fs.writeFile(resolvedTarget, backup)

    return snapshot
  }

  /**
   * Restore the most recent snapshot for a specific file.
   */
  async restoreLatest(filePath: string): Promise<Snapshot> {
    const absolutePath = path.resolve(filePath)
    const manifest = await this.readManifest()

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
  async list(filePath?: string): Promise<Snapshot[]> {
    const manifest = await this.readManifest()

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
  async delete(snapshotId: string): Promise<void> {
    const manifest = await this.readManifest()
    const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

    if (!snapshot) return

    await fs.unlink(snapshot.backupPath).catch(() => {})

    manifest.snapshots = manifest.snapshots.filter(s => s.id !== snapshotId)
    await this.writeManifest(manifest)
  }

  /**
   * Delete all snapshots, optionally for a specific file only.
   */
  async deleteAll(filePath?: string): Promise<void> {
    const manifest = await this.readManifest()

    const toDelete = filePath
      ? manifest.snapshots.filter(s => s.originalPath === path.resolve(filePath))
      : manifest.snapshots

    await Promise.all(toDelete.map(s => fs.unlink(s.backupPath).catch(() => {})))

    manifest.snapshots = filePath
      ? manifest.snapshots.filter(s => s.originalPath !== path.resolve(filePath))
      : []

    await this.writeManifest(manifest)
  }

  /**
   * Returns disk usage of all snapshots in bytes.
   */
  async diskUsage(): Promise<number> {
    const manifest = await this.readManifest()
    return manifest.snapshots.reduce((sum, s) => sum + s.size, 0)
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private async readManifest(): Promise<SnapshotManifest> {
    try {
      const raw = await fs.readFile(this.manifestPath, 'utf8')
      return JSON.parse(raw)
    } catch {
      return { snapshots: [], maxSnapshots: MAX_SNAPSHOTS }
    }
  }

  private async writeManifest(manifest: SnapshotManifest): Promise<void> {
    await fs.writeFile(this.manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  }

  /**
   * Remove oldest snapshots when limit is exceeded, deleting their backup files.
   * Synchronous — called from take() before writeManifest.
   */
  private pruneOld(manifest: SnapshotManifest): void {
    const max = manifest.maxSnapshots ?? MAX_SNAPSHOTS

    if (manifest.snapshots.length <= max) return

    const sorted = [...manifest.snapshots].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )
    const toRemove = sorted.slice(0, manifest.snapshots.length - max)
    const removeIds = new Set(toRemove.map(s => s.id))

    // Best-effort async deletion — don't await, manifest update is the source of truth
    for (const snapshot of toRemove) {
      fs.unlink(snapshot.backupPath).catch(() => {})
    }

    manifest.snapshots = manifest.snapshots.filter(s => !removeIds.has(s.id))
  }
}

import * as fs from 'fs/promises'
import { mkdirSync } from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

export interface Snapshot {
  id: string
  createdAt: string
  originalPath: string
  backupPath: string
  reason: string
  size: number
  checksum: string
}

export interface SnapshotManifest {
  snapshots: Snapshot[]
  maxSnapshots: number
}

const SNAPSHOTS_DIR = '.uneven/snapshots'
const MANIFEST_FILE = '.uneven/snapshots/manifest.json'
const MAX_SNAPSHOTS = 50

export class SnapshotManager {
  private snapshotsDir: string
  private manifestPath: string
  private queue: Promise<any> = Promise.resolve()

  constructor(projectRoot: string = process.cwd()) {
    this.snapshotsDir = path.join(projectRoot, SNAPSHOTS_DIR)
    this.manifestPath = path.join(projectRoot, MANIFEST_FILE)
    // Sync mkdir in constructor — only runs once at startup
    mkdirSync(this.snapshotsDir, { recursive: true })
  }

  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => {})
    return next
  }

  async take(filePath: string, reason: string): Promise<Snapshot> {
    return this.enqueue(async () => {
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
    })
  }

  async restore(snapshotId: string): Promise<Snapshot> {
    return this.enqueue(async () => {
      const manifest = await this.readManifest()
      const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

      if (!snapshot) {
        throw new Error(`Snapshot not found: ${snapshotId}`)
      }

      // Guard against tampered manifest paths escaping the project root
      const projectRoot = path.dirname(path.dirname(path.dirname(this.manifestPath))) // .uneven/snapshots/manifest.json → project
      const resolvedTarget = path.resolve(snapshot.originalPath)
      if (!resolvedTarget.startsWith(projectRoot + path.sep) && resolvedTarget !== projectRoot) {
        throw new Error(`Snapshot ${snapshotId} target path is outside project root — refusing restore`)
      }

      const backup = await fs.readFile(snapshot.backupPath)
        .catch(() => { throw new Error(`Backup file missing: ${snapshot.backupPath}`) })

      const checksum = crypto.createHash('sha256').update(backup).digest('hex')
      if (checksum !== snapshot.checksum) {
        throw new Error(`Snapshot ${snapshotId} checksum mismatch — backup may be corrupted`)
      }

      await fs.mkdir(path.dirname(resolvedTarget), { recursive: true })
      await fs.writeFile(resolvedTarget, backup)

      return snapshot
    })
  }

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

  async delete(snapshotId: string): Promise<void> {
    return this.enqueue(async () => {
      const manifest = await this.readManifest()
      const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

      if (!snapshot) return

      await fs.unlink(snapshot.backupPath).catch(() => {})

      manifest.snapshots = manifest.snapshots.filter(s => s.id !== snapshotId)
      await this.writeManifest(manifest)
    })
  }

  async deleteAll(filePath?: string): Promise<void> {
    return this.enqueue(async () => {
      const manifest = await this.readManifest()

      const toDelete = filePath
        ? manifest.snapshots.filter(s => s.originalPath === path.resolve(filePath))
        : manifest.snapshots

      await Promise.all(toDelete.map(s => fs.unlink(s.backupPath).catch(() => {})))

      manifest.snapshots = filePath
        ? manifest.snapshots.filter(s => s.originalPath !== path.resolve(filePath))
        : []

      await this.writeManifest(manifest)
    })
  }

  async diskUsage(): Promise<number> {
    const manifest = await this.readManifest()
    return manifest.snapshots.reduce((sum, s) => sum + s.size, 0)
  }

  private async readManifest(): Promise<SnapshotManifest> {
    try {
      const raw = await fs.readFile(this.manifestPath, 'utf8')
      return JSON.parse(raw)
    } catch {
      return { snapshots: [], maxSnapshots: MAX_SNAPSHOTS }
    }
  }

  private async writeManifest(manifest: SnapshotManifest): Promise<void> {
    const tmpPath = `${this.manifestPath}.tmp`
    try {
      await fs.writeFile(tmpPath, JSON.stringify(manifest, null, 2), 'utf8')
      try {
        await fs.rename(tmpPath, this.manifestPath)
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
          await fs.copyFile(tmpPath, this.manifestPath)
          await fs.unlink(tmpPath)
        } else {
          throw err
        }
      }
    } catch (error) {
      const exists = await fs.access(tmpPath).then(() => true).catch(() => false)
      if (exists) await fs.unlink(tmpPath).catch(() => {})
      throw error
    }
  }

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

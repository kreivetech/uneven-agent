import * as fs from 'fs/promises'
import { mkdirSync } from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { isNativeAvailable, snapshotTake, snapshotRestore, snapshotList, snapshotDelete } from '../../infrastructure/adapters/bridge.js'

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
  private projectRoot: string
  private queue: Promise<any> = Promise.resolve()

  constructor(projectRoot: string = process.cwd()) {
    this.projectRoot = path.resolve(projectRoot)
    this.snapshotsDir = path.join(this.projectRoot, SNAPSHOTS_DIR)
    this.manifestPath = path.join(this.projectRoot, MANIFEST_FILE)
    mkdirSync(this.snapshotsDir, { recursive: true })
  }

  private async enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => {})
    return next
  }

  async take(filePath: string, reason: string): Promise<Snapshot> {
    if (isNativeAvailable()) {
      const napi = await snapshotTake(filePath, reason)
      return {
        id: napi.id,
        createdAt: napi.created_at,
        originalPath: napi.original_path,
        backupPath: napi.backup_path,
        reason: napi.reason,
        size: napi.size,
        checksum: napi.checksum
      }
    }

    return this.enqueue(async () => {
      const absolutePath = path.resolve(filePath)
      this.validatePath(absolutePath)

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
    if (isNativeAvailable()) {
      const napi = await snapshotRestore(snapshotId)
      return {
        id: napi.id,
        createdAt: napi.created_at,
        originalPath: napi.original_path,
        backupPath: napi.backup_path,
        reason: napi.reason,
        size: napi.size,
        checksum: napi.checksum
      }
    }

    return this.enqueue(async () => {
      const manifest = await this.readManifest()
      const snapshot = manifest.snapshots.find(s => s.id === snapshotId)

      if (!snapshot) throw new Error(`Snapshot not found: ${snapshotId}`)

      const resolvedTarget = path.resolve(snapshot.originalPath)
      this.validatePath(resolvedTarget)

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
    const list = await this.list(filePath)
    if (list.length === 0) throw new Error(`No snapshots found for: ${filePath}`)
    return this.restore(list[0].id)
  }

  async list(filePath?: string): Promise<Snapshot[]> {
    if (isNativeAvailable()) {
      const napiList = await snapshotList()
      const list = napiList.map(napi => ({
        id: napi.id,
        createdAt: napi.created_at,
        originalPath: napi.original_path,
        backupPath: napi.backup_path,
        reason: napi.reason,
        size: napi.size,
        checksum: napi.checksum
      }))

      if (!filePath) return list
      const absolutePath = path.resolve(filePath)
      return list.filter(s => s.originalPath === absolutePath)
    }

    const manifest = await this.readManifest()
    if (!filePath) return [...manifest.snapshots].reverse()
    const absolutePath = path.resolve(filePath)
    return manifest.snapshots.filter(s => s.originalPath === absolutePath).reverse()
  }

  async delete(snapshotId: string): Promise<void> {
    if (isNativeAvailable()) {
      await snapshotDelete(snapshotId)
      return
    }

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
    const list = await this.list(filePath)
    for (const s of list) {
      await this.delete(s.id)
    }
  }

  async diskUsage(): Promise<number> {
    const list = await this.list()
    return list.reduce((sum, s) => sum + s.size, 0)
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
    await fs.writeFile(tmpPath, JSON.stringify(manifest, null, 2), 'utf8')
    await fs.rename(tmpPath, this.manifestPath).catch(async (err) => {
      if (err.code === 'EXDEV') {
        await fs.copyFile(tmpPath, this.manifestPath)
        await fs.unlink(tmpPath)
      } else throw err
    })
  }

  private pruneOld(manifest: SnapshotManifest): void {
    const max = manifest.maxSnapshots ?? MAX_SNAPSHOTS
    if (manifest.snapshots.length <= max) return
    const sorted = [...manifest.snapshots].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )
    const toRemove = sorted.slice(0, manifest.snapshots.length - max)
    const removeIds = new Set(toRemove.map(s => s.id))
    for (const snapshot of toRemove) {
      fs.unlink(snapshot.backupPath).catch(() => {})
    }
  manifest.snapshots = manifest.snapshots.filter(s => !removeIds.has(s.id))
  }

  private validatePath(filePath: string): void {
    const resolved = path.resolve(filePath)
    const root = this.projectRoot
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      throw new Error(`Snapshot: target path is outside project root: ${resolved}`)
    }
  }
}

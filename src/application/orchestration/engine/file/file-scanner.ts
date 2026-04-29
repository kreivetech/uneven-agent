import * as path from 'path'
import * as fs from 'fs/promises'
import { IGNORED_DIRS, SUPPORTED_EXTENSIONS, IGNORED_EXTENSIONS } from '../../../../infrastructure/utils/file-constants.js'

/**
 * FileScanner — Efficiently scans directories for supported files.
 * Handles recursive nesting, symlinks, and circular reference protection.
 */
export class FileScanner {
  private static MAX_DEPTH = 10

  /**
   * Scans a directory recursively for files matching supported extensions.
   */
  async scan(dir: string, visited = new Set<string>(), depth = 0): Promise<string[]> {
    if (depth > FileScanner.MAX_DEPTH) return []

    const realDir = await fs.realpath(dir).catch(() => null)
    if (!realDir || visited.has(realDir)) return []
    visited.add(realDir)

    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    const files: string[] = []
    const subdirs: string[] = []

    for (const entry of entries) {
      const name = entry.name.toLowerCase()
      // Skip hidden files and ignored directories
      if (name.startsWith('.') || IGNORED_DIRS.has(name)) continue

      const fullPath = path.join(dir, entry.name)
      const isDir = await this.isDirectory(entry, fullPath)

      if (isDir) {
        subdirs.push(fullPath)
      } else {
        if (this.isSupported(entry.name)) {
          files.push(fullPath)
        }
      }
    }

    if (subdirs.length > 0) {
      const results = await Promise.all(subdirs.map(d => this.scan(d, visited, depth + 1)))
      for (const res of results) files.push(...res)
    }

    return files
  }

  private async isDirectory(entry: any, fullPath: string): Promise<boolean> {
    if (entry.isDirectory()) return true
    if (entry.isSymbolicLink()) {
      try {
        const stats = await fs.stat(fullPath)
        return stats.isDirectory()
      } catch {
        return false
      }
    }
    return false
  }

  private isSupported(fileName: string): boolean {
    const ext = path.extname(fileName).toLowerCase()
    if (IGNORED_EXTENSIONS.has(ext)) return false
    return SUPPORTED_EXTENSIONS.has(ext)
  }
}

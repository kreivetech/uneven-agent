import { createHash } from 'crypto'
import { readFile } from 'fs/promises'
import type { Logger } from '../../../../interfaces/index.js'

/**
 * IntegrityGuard — Ensures files are in the expected state before applying fixes.
 */
export class IntegrityGuard {
  /**
   * Generates a SHA-256 checksum for a file.
   */
  static async getChecksum(filePath: string, logger?: Logger): Promise<string | undefined> {
    try {
      const content = await readFile(filePath, 'utf-8')
      return createHash('sha256').update(content).digest('hex')
    } catch (err) {
      logger?.debug?.(`IntegrityGuard: Could not read file for checksum: ${filePath}`)
      return undefined
    }
  }

  /**
   * Validates if the current file checksum matches the expected one.
   */
  static async validate(filePath: string, expected: string, logger?: Logger): Promise<boolean> {
    if (!expected) return true // No guard provided
    const current = await this.getChecksum(filePath, logger)
    return current === expected
  }
}

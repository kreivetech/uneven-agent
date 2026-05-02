import * as path from 'path'
import { Logger } from '../../../../../interfaces/index.js'

/**
 * WordReader — Specialized reader for Word (.docx) files.
 */
export class WordReader {
  static async read(logger: Logger, filePath: string, buffer: Buffer): Promise<string> {
    try {
      // @ts-ignore
      const mammoth: any = await import('mammoth').catch(() => null)
      if (!mammoth) {
        logger.warn(`Word: mammoth dependency not found — skipping ${filePath}`)
        return ''
      }

      const result = await mammoth.extractRawText({ buffer })
      return [`## Word Document: ${path.basename(filePath)}`, '', result.value].join('\n')
    } catch (err) {
      logger.warn(`Word: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }
}

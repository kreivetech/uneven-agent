import * as fs from 'fs/promises'
import { readExcelFile, readDocxFile, readPdfFile } from '../format-readers.js'
import type { Logger } from '../../../../interfaces/index.js'

/**
 * ContentExtractor — Strategy-based service to extract text from various file formats.
 */
export class ContentExtractor {
  constructor(private logger: Logger, private dataSecurity?: any) {}

  /**
   * Extracts text content from a file buffer based on its extension.
   */
  async extract(filePath: string, buffer: Buffer): Promise<string> {
    const ext = filePath.split('.').pop()?.toLowerCase() || ''

    try {
      switch (ext) {
        case 'xlsx':
        case 'xls':
        case 'csv':
          return await readExcelFile(this.logger, filePath, buffer, this.dataSecurity)
        
        case 'docx':
          return await readDocxFile(this.logger, filePath, buffer)
        
        case 'pdf':
          return await readPdfFile(this.logger, filePath, buffer)
        
        default:
          return buffer.toString('utf-8')
      }
    } catch (err) {
      this.logger.warn?.(`ContentExtractor: Failed to parse ${filePath}: ${err}`)
      return ''
    }
  }

  /**
   * Fast binary detection: checks if a buffer contains a null byte (common in non-text files).
   */
  static isBinary(buffer: Buffer): boolean {
    const len = Math.min(buffer.length, 1024)
    for (let i = 0; i < len; i++) {
      if (buffer[i] === 0) return true
    }
    return false
  }

  /**
   * Checks if the extension belongs to a known structured document format.
   */
  static isStructuredDoc(filePath: string): boolean {
    const ext = filePath.split('.').pop()?.toLowerCase() || ''
    return ['xlsx', 'xls', 'csv', 'docx', 'pdf'].includes(ext)
  }
}

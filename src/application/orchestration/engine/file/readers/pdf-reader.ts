import * as path from 'path'
import { Logger } from '../../../../../interfaces/index.js'

/**
 * PDFReader — Specialized reader for PDF files.
 */
export class PDFReader {
  static async read(logger: Logger, filePath: string, buffer: Buffer): Promise<string> {
    try {
      // @ts-ignore
      const pdf: any = await import('pdf-parse/lib/pdf-parse.js').then(m => m.default ?? m).catch(() => null)
      if (!pdf) {
        logger.warn(`PDF: pdf-parse dependency not found — skipping ${filePath}`)
        return ''
      }

      const data = await pdf(buffer)
      return [`## PDF Document: ${path.basename(filePath)}`, '', data.text].join('\n')
    } catch (err) {
      logger.warn(`PDF: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }
}

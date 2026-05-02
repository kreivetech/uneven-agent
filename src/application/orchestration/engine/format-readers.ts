import * as fs from 'fs/promises'
import type { Logger } from '../../../interfaces/index.js'
import type { DataSecurityContext } from '../../analysis/data-security/context.js'
import { CSVReader } from './file/readers/csv-reader.js'
import { ExcelReader } from './file/readers/excel-reader.js'
import { WordReader } from './file/readers/word-reader.js'
import { PDFReader } from './file/readers/pdf-reader.js'

/**
 * readExcelFile — Extracts structured data from Excel (.xlsx) and CSV files.
 * Orchestrates calls to specialized CSV and Excel readers.
 */
export async function readExcelFile(
  logger: Logger, 
  filePath: string, 
  rawBuffer?: Buffer,
  security?: DataSecurityContext
): Promise<string> {
  const ext = filePath.split('.').pop()?.toLowerCase()
  const buffer = rawBuffer ?? await fs.readFile(filePath)

  if (ext === 'csv') {
    return await CSVReader.read(filePath, buffer, security)
  }

  if (ext === 'xls') {
    logger.warn(`Excel: .xls (legacy binary format) is not supported — skipping ${filePath}`)
    return ''
  }

  return await ExcelReader.read(logger, filePath, buffer, security)
}

/**
 * readDocxFile — Extracts text from Word documents via specialized WordReader.
 */
export async function readDocxFile(logger: Logger, filePath: string, rawBuffer?: Buffer): Promise<string> {
  const buffer = rawBuffer ?? await fs.readFile(filePath)
  return await WordReader.read(logger, filePath, buffer)
}

/**
 * readPdfFile — Extracts text from PDF documents via specialized PDFReader.
 */
export async function readPdfFile(logger: Logger, filePath: string, rawBuffer?: Buffer): Promise<string> {
  const buffer = rawBuffer ?? await fs.readFile(filePath)
  return await PDFReader.read(logger, filePath, buffer)
}

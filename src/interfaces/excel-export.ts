/**
 * Excel Export Interfaces — standardizing query export results.
 */

export interface ExportOptions {
  outputDir: string
  fileName?: string
  sheetName?: string
  /** Freeze header row (default: true) */
  freezeHeader?: boolean
  /** Auto-fit column widths (default: true) */
  autoFit?: boolean
}

export interface ExportResult {
  filePath: string
  sheets: number
  rowsWritten: number
}

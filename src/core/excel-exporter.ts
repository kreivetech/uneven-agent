/**
 * ExcelExporter — converts query results to formatted .xlsx files
 * using exceljs. Each query result becomes one sheet.
 * Multiple queries in a session become multiple sheets in one workbook.
 */

import * as path from 'path'
import type { QueryResult } from './data-analyst.js'

// exceljs is loaded dynamically so this file compiles even before npm install.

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

export class ExcelExporter {
  /**
   * Export a single query result to an xlsx file.
   */
  async exportSingle(result: QueryResult, options: ExportOptions): Promise<ExportResult> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ExcelJS: any = await Promise.resolve().then(() => require('exceljs')).catch(() => {
      throw new Error('exceljs not installed. Run: npm install exceljs')
    })
    const wb: any = new ExcelJS.Workbook()
    wb.creator = 'Timoro Data Analyst'
    wb.created = new Date()

    const sheetName = sanitizeSheetName(options.sheetName ?? 'Query Result')
    const ws: any = wb.addWorksheet(sheetName)

    this.applySheet(ws, result, options)

    const fileName = options.fileName ?? `query-result-${timestamp()}.xlsx`
    const filePath = path.join(options.outputDir, fileName)

    await wb.xlsx.writeFile(filePath)

    return { filePath, sheets: 1, rowsWritten: result.rows.length }
  }

  /**
   * Export multiple query results into one workbook, one sheet per result.
   */
  async exportMultiple(
    results: Array<{ result: QueryResult; sheetName: string }>,
    options: ExportOptions
  ): Promise<ExportResult> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ExcelJS: any = await Promise.resolve().then(() => require('exceljs')).catch(() => {
      throw new Error('exceljs not installed. Run: npm install exceljs')
    })
    const wb: any = new ExcelJS.Workbook()
    wb.creator = 'Timoro Data Analyst'
    wb.created = new Date()

    let totalRows = 0

    for (const { result, sheetName } of results) {
      const ws: any = wb.addWorksheet(sanitizeSheetName(sheetName))
      this.applySheet(ws, result, options)
      totalRows += result.rows.length
    }

    const fileName = options.fileName ?? `analysis-${timestamp()}.xlsx`
    const filePath = path.join(options.outputDir, fileName)

    await wb.xlsx.writeFile(filePath)

    return { filePath, sheets: results.length, rowsWritten: totalRows }
  }

  // ─────────────────────────────────────────────────────────────────────────────

  private applySheet(ws: any, result: QueryResult, options: ExportOptions): void {
    if (result.columns.length === 0) return

    // Header row
    ws.addRow(result.columns)
    const headerRow = ws.getRow(1)
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F4E79' }, // dark blue
    }
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' }
    headerRow.height = 20

    // Data rows
    for (const row of result.rows) {
      const values = result.columns.map(col => {
        const v = row[col]
        if (v instanceof Date) return v
        if (v === null || v === undefined) return ''
        if (typeof v === 'object') return JSON.stringify(v)
        return v
      })
      ws.addRow(values)
    }

    // Alternating row colors
    for (let i = 2; i <= result.rows.length + 1; i++) {
      if (i % 2 === 0) {
        ws.getRow(i).fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF0F4F8' }, // very light blue-grey
        }
      }
    }

    // Auto-fit column widths
    if (options.autoFit !== false) {
      ws.columns.forEach((col: any, idx: number) => {
        const header = result.columns[idx] ?? ''
        const sampleValues = result.rows.slice(0, 50).map(r => {
          const v = r[header]
          return v == null ? '' : String(v)
        })
        const maxLen = Math.max(
          header.length,
          ...sampleValues.map(s => s.length)
        )
        col.width = Math.min(Math.max(maxLen + 2, 10), 60)
      })
    }

    // Freeze header row
    if (options.freezeHeader !== false) {
      ws.views = [{ state: 'frozen', ySplit: 1 }]
    }

    // Auto-filter on header
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: result.rows.length + 1, column: result.columns.length },
    }

    // Border on header
    for (let c = 1; c <= result.columns.length; c++) {
      ws.getCell(1, c).border = {
        bottom: { style: 'medium', color: { argb: 'FF1F4E79' } },
      }
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sanitizeSheetName(name: string): string {
  // Excel sheet names: max 31 chars, no special characters
  return name.replace(/[\\/?*[\]:]/g, '-').slice(0, 31)
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

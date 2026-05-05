import * as path from 'path'
import type { QueryResult } from './data-analyst/index.js'
import { ExportOptions, ExportResult } from '../../interfaces/excel-export.js'
import { timestamp } from '../../utils/dashboard-helpers.js'
import { sanitizeSheetName, formatValueForExcel } from '../../utils/excel-helpers.js'

/**
 * ExcelExporter — converts query results to formatted .xlsx files.
 * Refactored for clean architecture and modularity.
 */
export class ExcelExporter {
  /**
   * Export a single query result to an xlsx file.
   */
  async exportSingle(result: QueryResult, options: ExportOptions): Promise<ExportResult> {
    const ExcelJS = await this.loadExcelJS()
    const wb = new ExcelJS.Workbook()
    wb.creator = 'Uneven Data Analyst'
    wb.created = new Date()

    const name = sanitizeSheetName(options.sheetName ?? 'Query Result')
    const ws = wb.addWorksheet(name)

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
    const ExcelJS = await this.loadExcelJS()
    const wb = new ExcelJS.Workbook()
    wb.creator = 'Uneven Data Analyst'
    wb.created = new Date()

    let totalRows = 0

    for (const { result, sheetName } of results) {
      const ws = wb.addWorksheet(sanitizeSheetName(sheetName))
      this.applySheet(ws, result, options)
      totalRows += result.rows.length
    }

    const fileName = options.fileName ?? `analysis-${timestamp()}.xlsx`
    const filePath = path.join(options.outputDir, fileName)

    await wb.xlsx.writeFile(filePath)

    return { filePath, sheets: results.length, rowsWritten: totalRows }
  }

  private async loadExcelJS(): Promise<any> {
    try {
      const { default: ExcelJS } = await import('exceljs')
      return ExcelJS
    } catch (err: any) {
      if (err.code === 'MODULE_NOT_FOUND') {
        throw new Error('exceljs not installed. Run: npm install exceljs')
      }
      throw err
    }
  }

  private applySheet(ws: any, result: QueryResult, options: ExportOptions): void {
    if (result.columns.length === 0) return

    // Header row styling
    ws.addRow(result.columns)
    const headerRow = ws.getRow(1)
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' }
    headerRow.height = 20

    // Apply header background only to columns with data
    for (let c = 1; c <= result.columns.length; c++) {
      const cell = headerRow.getCell(c)
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1F4E79' }, // Dark Blue
      }
      cell.border = {
        bottom: { style: 'medium', color: { argb: 'FF1F4E79' } },
      }
    }

    // Data rows
    for (const row of result.rows) {
      const values = result.columns.map(col => formatValueForExcel(row[col], col))
      const addedRow = ws.addRow(values)
      
      // Apply cell formatting for money
      result.columns.forEach((col, idx) => {
        const isMoney = /price|total|revenue|salary|amount|tax|cost|fee|sum|balance|vlr|valor|pagamento/i.test(col)
        if (isMoney) {
          const isBRL = /vlr|valor|real|brl|pagamento/i.test(col)
          const cell = addedRow.getCell(idx + 1)
          cell.numFmt = isBRL ? '"R$" #,##0.00' : '"$" #,##0.00'
        }
      })
    }

    // Alternating row background (zebra stripes) - column restricted
    for (let i = 2; i <= result.rows.length + 1; i++) {
      if (i % 2 === 0) {
        const row = ws.getRow(i)
        for (let c = 1; c <= result.columns.length; c++) {
          row.getCell(c).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF0F4F8' }, // Light Grey-Blue
          }
        }
      }
    }

    // Auto-fit column widths
    if (options.autoFit !== false) {
      ws.columns.forEach((col: any, idx: number) => {
        const header = result.columns[idx] ?? ''
        const sampleValues = result.rows.slice(0, 50).map(r => String(r[header] ?? ''))
        const maxLen = Math.max(header.length, ...sampleValues.map(s => s.length))
        col.width = Math.min(Math.max(maxLen + 2, 10), 60)
      })
    }

    // Sheet layout options
    if (options.freezeHeader !== false) {
      ws.views = [{ state: 'frozen', ySplit: 1 }]
    }

    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: result.rows.length + 1, column: result.columns.length },
    }

  }
}

import { Logger } from '../../../../../interfaces/index.js'
import { DataSecurityContext } from '../../../../analysis/data-security/context.js'

/**
 * ExcelReader — Specialized reader for modern Excel (.xlsx) files.
 */
export class ExcelReader {
  static async read(logger: Logger, filePath: string, buffer: Buffer, security?: DataSecurityContext): Promise<string> {
    try {
      // @ts-ignore
      const ExcelJS: any = await import('exceljs').then(m => m.default ?? m).catch(() => null)
      if (!ExcelJS) {
        logger.warn(`Excel: exceljs not available — skipping ${filePath}`)
        return ''
      }

      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(buffer)

      const sections: string[] = []
      const ROW_LIMIT = 500

      const maskValue = (colName: string, val: any) => {
        if (!security) return val
        // @ts-ignore
        if (security.isBlockedColumn(colName)) return '***REDACTED***'
        return val
      }

      workbook.eachSheet((sheet: any) => {
        const rows: string[][] = []
        let header: string[] = []

        sheet.eachRow((row: any, rowNum: number) => {
          if (rows.length >= ROW_LIMIT) return

          const cells: string[] = row.values.slice(1).map((v: any) => {
            if (v === null || v === undefined) return ''
            if (typeof v === 'object' && 'result' in v) return String(v.result ?? '')
            return String(v)
          })

          if (rowNum === 1) { 
            header = cells 
          } else { 
            const masked = cells.map((val, idx) => maskValue(header[idx], val))
            rows.push(masked) 
          }
        })

        if (header.length === 0 && rows.length === 0) return

        sections.push([
          `## Sheet: ${sheet.name}`,
          '',
          `| ${header.join(' | ')} |`,
          `| ${header.map(() => '---').join(' | ')} |`,
          ...rows.map(r => `| ${r.join(' | ')} |`),
        ].join('\n'))
      })

      return sections.join('\n\n')
    } catch (err) {
      logger.warn(`Excel: Failed to read ${filePath}: ${err}`)
      return ''
    }
  }
}

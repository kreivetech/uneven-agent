import * as path from 'path'
import * as fs from 'fs/promises'
import type { Logger } from '../../../infrastructure/io/logger/index.js'
import type { DataSecurityContext } from '../../analysis/data-security/context.js'

export async function readExcelFile(
  logger: Logger, 
  filePath: string, 
  rawBuffer?: Buffer,
  security?: DataSecurityContext
): Promise<string> {
  const ext = filePath.split('.').pop()?.toLowerCase()

  const maskValue = (colName: string, val: any) => {
    if (!security) return val
    // @ts-ignore - access private for internal engine check
    if (security.isBlockedColumn(colName)) return '***REDACTED***'
    return val
  }

  if (ext === 'csv') {
    const raw = rawBuffer ? rawBuffer.toString('utf-8') : await fs.readFile(filePath, 'utf-8')
    const lines = raw.split(/\r?\n/).filter(l => l.trim())
    if (lines.length === 0) return ''

    const parseCsvLine = (line: string) => {
      const result = []
      let cell = '', inQuotes = false
      for (let i = 0; i < line.length; i++) {
        const char = line[i]
        if (char === '"' && line[i + 1] === '"') { cell += '"'; i++ }
        else if (char === '"') inQuotes = !inQuotes
        else if (char === ',' && !inQuotes) { result.push(cell.trim()); cell = '' }
        else cell += char
      }
      result.push(cell.trim())
      return result.map(v => v.replace(/^"|"$/g, ''))
    }

    const rawHeader = parseCsvLine(lines[0])
    const rows = lines.slice(1, 201).map(line => {
      const parsed = parseCsvLine(line)
      return parsed.map((val, idx) => maskValue(rawHeader[idx], val))
    })

    return [
      `## CSV Data: ${path.basename(filePath)}`,
      '',
      `| ${rawHeader.join(' | ')} |`,
      `| ${rawHeader.map(() => '---').join(' | ')} |`,
      ...rows.map(r => `| ${r.join(' | ')} |`),
    ].join('\n')
  }

  if (ext === 'xls') {
    logger.warning(`Excel: .xls (legacy binary format) is not supported — skipping ${filePath}`)
    return ''
  }

  try {
    // @ts-ignore
    const ExcelJS: any = await import('exceljs').then(m => m.default ?? m).catch(() => null)
    if (!ExcelJS) {
      logger.warning(`Excel: exceljs not available — skipping ${filePath}`)
      return ''
    }

    const workbook = new ExcelJS.Workbook()
    if (rawBuffer) {
      await workbook.xlsx.load(rawBuffer)
    } else {
      await workbook.xlsx.readFile(filePath)
    }

    const sections: string[] = []
    const ROW_LIMIT = 500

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
        `## ${sheet.name}`,
        '',
        `| ${header.join(' | ')} |`,
        `| ${header.map(() => '---').join(' | ')} |`,
        ...rows.map(r => `| ${r.join(' | ')} |`),
      ].join('\n'))
    })

    return sections.join('\n\n')
  } catch (err) {
    logger.warning(`Excel: Failed to read ${filePath}: ${err}`)
    return ''
  }
}

export async function readDocxFile(logger: Logger, filePath: string, rawBuffer?: Buffer): Promise<string> {
  try {
    // @ts-ignore
    const mammoth: any = await import('mammoth').catch(() => null)
    if (!mammoth) {
      logger.warning(`Word: mammoth dependency not found — skipping ${filePath}`)
      return ''
    }

    const buffer = rawBuffer ?? await fs.readFile(filePath)
    const result = await mammoth.extractRawText({ buffer })

    return [`## Word Document: ${path.basename(filePath)}`, '', result.value].join('\n')
  } catch (err) {
    logger.warning(`Word: Failed to read ${filePath}: ${err}`)
    return ''
  }
}

export async function readPdfFile(logger: Logger, filePath: string, rawBuffer?: Buffer): Promise<string> {
  try {
    // @ts-ignore
    const pdf: any = await import('pdf-parse/lib/pdf-parse.js').catch(() => null)
    if (!pdf) {
      logger.warning(`PDF: pdf-parse dependency not found — skipping ${filePath}`)
      return ''
    }

    const buffer = rawBuffer ?? await fs.readFile(filePath)
    const data = await pdf(buffer)

    return [`## PDF Document: ${path.basename(filePath)}`, '', data.text].join('\n')
  } catch (err) {
    logger.warning(`PDF: Failed to read ${filePath}: ${err}`)
    return ''
  }
}

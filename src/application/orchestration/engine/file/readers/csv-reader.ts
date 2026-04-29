import * as path from 'path'
import { DataSecurityContext } from '../../../../analysis/data-security/context.js'

/**
 * CSVReader — Specialized reader for CSV files with data masking support.
 */
export class CSVReader {
  static async read(filePath: string, buffer: Buffer, security?: DataSecurityContext): Promise<string> {
    const raw = buffer.toString('utf-8')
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

    const maskValue = (colName: string, val: any) => {
      if (!security) return val
      // @ts-ignore
      if (security.isBlockedColumn(colName)) return '***REDACTED***'
      return val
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
}

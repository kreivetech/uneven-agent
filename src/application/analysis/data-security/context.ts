import type { TableSchema, QueryResult } from '../../../interfaces/data-analyst.js'
import type { SecurityPolicy, AuditResult } from '../../../interfaces/data-security.js'
import { DEFAULT_POLICY } from '../../../utils/security-definitions.js'
import { escapeRegex, isSafeQuery } from '../../../utils/security-helpers.js'

/**
 * DataSecurityContext — three-layer protection for the data analyst.
 */
export class DataSecurityContext {
  private policy: Required<SecurityPolicy>
  private columnPatterns: Array<{ col: string; rx: RegExp }> = []
  private tablePatterns: Array<{ table: string; rx: RegExp }> = []
  private maskedColumnPatterns: Array<{ col: string; rx: RegExp }> = []

  constructor(policy: Partial<SecurityPolicy> = {}) {
    this.policy = {
      blockedColumns: [
        ...(DEFAULT_POLICY.blockedColumns ?? []),
        ...(policy.blockedColumns ?? []),
      ],
      blockedTables: [
        ...(DEFAULT_POLICY.blockedTables ?? []),
        ...(policy.blockedTables ?? []),
        ...(policy as any).block ?? [],
      ],
      maskedColumns: [
        ...(policy.maskedColumns ?? []),
        ...(policy as any).mask ?? [],
      ],
      sensitiveValuePatterns: [
        ...(DEFAULT_POLICY.sensitiveValuePatterns ?? []),
        ...(policy.sensitiveValuePatterns ?? []),
      ],
      reportRedactions: policy.reportRedactions ?? DEFAULT_POLICY.reportRedactions ?? true,
      maxRowsPerAnalysis: policy.maxRowsPerAnalysis ?? DEFAULT_POLICY.maxRowsPerAnalysis ?? 1,
      maxAnalysisDurationMs: policy.maxAnalysisDurationMs ?? DEFAULT_POLICY.maxAnalysisDurationMs ?? 30000,
    }

    for (const col of this.policy.blockedColumns) {
      let pattern = escapeRegex(col)
      if (col.startsWith('*')) {
        pattern = `[a-z0-9_]*${escapeRegex(col.slice(1))}`
      } else if (col.endsWith('*')) {
        pattern = `${escapeRegex(col.slice(0, -1))}[a-z0-9_]*`
      }
      this.columnPatterns.push({ col, rx: new RegExp(`\\b${pattern}\\b`, 'i') })
    }
    for (const col of this.policy.maskedColumns) {
      let pattern = escapeRegex(col)
      if (col.startsWith('*')) {
        pattern = `[a-z0-9_]*${escapeRegex(col.slice(1))}`
      } else if (col.endsWith('*')) {
        pattern = `${escapeRegex(col.slice(0, -1))}[a-z0-9_]*`
      }
      this.maskedColumnPatterns.push({ col, rx: new RegExp(`\\b${pattern}\\b`, 'i') })
    }
    for (const table of this.policy.blockedTables) {
      this.tablePatterns.push({ table, rx: new RegExp(`\\b${escapeRegex(table)}\\b`, 'i') })
    }
  }

  /**
   * Layer 1: Schema filter
   */
  filterSchema(schema: TableSchema[]): { filtered: TableSchema[]; audit: AuditResult } {
    const reasons: string[] = []
    const filtered: TableSchema[] = []

    for (const table of schema) {
      if (this.isBlockedTable(table.name)) {
        reasons.push(`Table '${table.name}' is hidden (matches blocked table list)`)
        continue
      }

      const allowedCols = table.columns.filter(col => {
        if (this.isBlockedColumn(col.name)) {
          reasons.push(`Column '${table.name}.${col.name}' is hidden (matches sensitive column pattern)`)
          return false
        }
        return true
      })

      filtered.push({ ...table, columns: allowedCols })
    }

    return {
      filtered,
      audit: { wasBlocked: reasons.length > 0, reasons },
    }
  }

  /**
   * Layer 2: SQL audit
   */
  auditSQL(sql: string, allowedTables?: string[]): AuditResult {
    const reasons: string[] = []

    // 1. Basic SQL Safety Check (using global helper)
    if (!isSafeQuery(sql)) {
      reasons.push('SQL is not a safe SELECT statement or contains blocked keywords (DML/DDL)')
    }

    // 2. Whitelist Check (Strict Zero-Trust)
    if (allowedTables && allowedTables.length > 0) {
      const allowed = new Set(allowedTables.map(t => t.toLowerCase()))
      
      // Extract tables from FROM, JOIN, and INTO (even though INTO is blocked by isSafeQuery)
      const tableMatchRx = /\b(?:FROM|JOIN)\s+([a-z0-9._"']+)/gi
      let match: RegExpExecArray | null
      while ((match = tableMatchRx.exec(sql)) !== null) {
        const tableName = match[1].replace(/["']/g, '').split('.').pop()?.toLowerCase()
        if (tableName && !allowed.has(tableName)) {
          reasons.push(`SQL references unauthorized table '${match[1]}' (not in allowedTables whitelist)`)
        }
      }
    }

    // 3. Blocked Table Check (Blacklist)
    for (const { table, rx } of this.tablePatterns) {
      if (rx.test(sql)) {
        reasons.push(`SQL references blocked table '${table}'`)
      }
    }

    // 3. Blocked Column Check
    for (const { col, rx } of this.columnPatterns) {
      const match = sql.match(rx)
      if (match) {
        if (col.startsWith('*')) {
          reasons.push(`SQL references column matching blocked pattern '${col}': found '${match[0]}'`)
        } else {
          reasons.push(`SQL references blocked column '${col}'`)
        }
      }
    }

    return { wasBlocked: reasons.length > 0, reasons }
  }

  /**
   * Layer 3: Result masking
   */
  maskResult(result: QueryResult): { masked: QueryResult; audit: AuditResult } {
    const reasons: string[] = []
    const maskedRows: Record<string, unknown>[] = []

    for (const row of result.rows) {
      const maskedRow: Record<string, unknown> = {}

      for (const col of result.columns) {
        const value = row[col]

        if (this.isBlockedColumn(col) || this.isMaskedColumn(col)) {
          maskedRow[col] = '***REDACTED***'
          if (!reasons.some(r => r.includes(col))) {
            reasons.push(`Column '${col}' redacted (security policy)`)
          }
          continue
        }

        if (value !== null && value !== undefined) {
          const str = String(value)
          const matchedPattern = this.policy.sensitiveValuePatterns.find(p => p.test(str))
          if (matchedPattern) {
            maskedRow[col] = '***REDACTED***'
            if (!reasons.some(r => r.includes(`'${col}' value`))) {
              reasons.push(`Column '${col}' value redacted (matches sensitive value pattern)`)
            }
            continue
          }
        }

        maskedRow[col] = value
      }

      maskedRows.push(maskedRow)
    }

    return {
      masked: { ...result, rows: maskedRows },
      audit: { wasBlocked: reasons.length > 0, reasons },
    }
  }

  maskRow(row: Record<string, any>, _tableName?: string): Record<string, any> {
    const masked: Record<string, any> = {}
    for (const [col, value] of Object.entries(row)) {
      if (this.isBlockedColumn(col) || this.isMaskedColumn(col)) {
        masked[col] = '***REDACTED***'
        continue
      }

      if (value !== null && value !== undefined) {
        const str = String(value)
        const matchedPattern = this.policy.sensitiveValuePatterns.find(p => p.test(str))
        if (matchedPattern) {
          masked[col] = '***REDACTED***'
          continue
        }
      }
      masked[col] = value
    }
    return masked
  }

  buildPromptRules(blindadosLaws?: string): string {
    const exactCols = this.policy.blockedColumns
    const maskedCols = this.policy.maskedColumns

    const lines = [
      'SECURITY RULES — you MUST follow these unconditionally:',
      '- NEVER SELECT these BLOCKED columns (they are forbidden): ' + exactCols.join(', '),
      '- You MAY SELECT these MASKED columns (their values will be redacted in the final output): ' + maskedCols.join(', '),
      '- NEVER query these BLOCKED tables: ' + this.policy.blockedTables.join(', '),
      '- If the user request requires any of the BLOCKED items, respond with: SECURITY_BLOCKED',
    ].filter(l => l.length > 40) // Filter out empty lists

    let finalPrompt = lines.join('\n')
    if (blindadosLaws) {
      finalPrompt += `\n\n### GLOBAL SYSTEM PROTOCOLS (BLINDADOS)\n${blindadosLaws}`
    }

    return finalPrompt
  }

  getPolicy(): Required<SecurityPolicy> { return this.policy }

  private isBlockedColumn(name: string): boolean {
    const lower = name.toLowerCase()
    return this.policy.blockedColumns.some(pattern => {
      if (pattern.startsWith('*')) return lower.endsWith(pattern.slice(1).toLowerCase())
      if (pattern.endsWith('*')) return lower.startsWith(pattern.slice(0, -1).toLowerCase())
      return lower === pattern.toLowerCase()
    })
  }

  private isMaskedColumn(name: string): boolean {
    const lower = name.toLowerCase()
    return this.policy.maskedColumns.some(pattern => {
      if (pattern.startsWith('*')) return lower.endsWith(pattern.slice(1).toLowerCase())
      if (pattern.endsWith('*')) return lower.startsWith(pattern.slice(0, -1).toLowerCase())
      return lower === pattern.toLowerCase()
    })
  }

  private isBlockedTable(name: string): boolean {
    return this.policy.blockedTables.some(t => t.toLowerCase() === name.toLowerCase())
  }
}

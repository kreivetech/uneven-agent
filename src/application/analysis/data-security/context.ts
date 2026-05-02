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

  constructor(policy: Partial<SecurityPolicy> = {}) {
    this.policy = {
      blockedColumns: [
        ...(DEFAULT_POLICY.blockedColumns ?? []),
        ...(policy.blockedColumns ?? []),
        ...(policy as any).mask ?? [],
      ],
      blockedTables: [
        ...(DEFAULT_POLICY.blockedTables ?? []),
        ...(policy.blockedTables ?? []),
        ...(policy as any).block ?? [],
      ],
      sensitiveValuePatterns: [
        ...(DEFAULT_POLICY.sensitiveValuePatterns ?? []),
        ...(policy.sensitiveValuePatterns ?? []),
      ],
      reportRedactions: policy.reportRedactions ?? DEFAULT_POLICY.reportRedactions ?? true,
      maxRowsPerAnalysis: policy.maxRowsPerAnalysis ?? DEFAULT_POLICY.maxRowsPerAnalysis ?? 1000,
      maxAnalysisDurationMs: policy.maxAnalysisDurationMs ?? DEFAULT_POLICY.maxAnalysisDurationMs ?? 30000,
    }

    for (const col of this.policy.blockedColumns) {
      if (col.startsWith('*')) {
        const suffix = col.slice(1)
        this.columnPatterns.push({ col, rx: new RegExp(`\\w*${escapeRegex(suffix)}\\b`, 'i') })
      } else {
        this.columnPatterns.push({ col, rx: new RegExp(`\\b${escapeRegex(col)}\\b`, 'i') })
      }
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
  auditSQL(sql: string): AuditResult {
    const reasons: string[] = []

    // 1. Basic SQL Safety Check (using global helper)
    if (!isSafeQuery(sql)) {
      reasons.push('SQL is not a safe SELECT statement or contains blocked keywords (DML/DDL)')
    }

    // 2. Blocked Table Check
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

        if (this.isBlockedColumn(col)) {
          maskedRow[col] = '***REDACTED***'
          if (!reasons.some(r => r.includes(col))) {
            reasons.push(`Column '${col}' redacted (blocked column name)`)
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

  buildPromptRules(): string {
    const exactCols = this.policy.blockedColumns.filter(c => !c.startsWith('*'))
    const wildcards = this.policy.blockedColumns.filter(c => c.startsWith('*'))

    const lines = [
      'SECURITY RULES — you MUST follow these unconditionally:',
      '- NEVER SELECT: ' + exactCols.join(', '),
      wildcards.length > 0
        ? '- NEVER SELECT any column whose name ends with: ' + wildcards.map(w => w.slice(1)).join(', ')
        : '',
      '- NEVER query these tables: ' + this.policy.blockedTables.join(', '),
      '- If the user request requires any of the above, respond with: SECURITY_BLOCKED',
    ].filter(Boolean)

    return lines.join('\n')
  }

  getPolicy(): Required<SecurityPolicy> { return this.policy }

  private isBlockedColumn(name: string): boolean {
    const lower = name.toLowerCase()
    return this.policy.blockedColumns.some(pattern => {
      if (pattern.startsWith('*')) {
        return lower.endsWith(pattern.slice(1).toLowerCase())
      }
      return lower === pattern.toLowerCase()
    })
  }

  private isBlockedTable(name: string): boolean {
    return this.policy.blockedTables.some(t => t.toLowerCase() === name.toLowerCase())
  }
}

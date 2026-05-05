/**
 * Dashboard Helpers — logic and formatting utilities for dashboard generation.
 */

export function isNumeric(v: unknown): boolean {
  return typeof v === 'number' || (typeof v === 'string' && v !== '' && !isNaN(Number(v)))
}

export function isDateLike(colName: string, value: unknown): boolean {
  const nameHint = /date|time|month|year|week|day|created|updated|at$/i.test(colName)
  const valueHint = value instanceof Date ||
    (typeof value === 'string' && /^\d{4}-\d{2}/.test(value))
  return nameHint || valueHint
}

export function esc(s: string): string {
  if (typeof s !== 'string') return String(s ?? '')
  return s.replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#039;')
}

export function timestamp(): string {
  const d = new Date()
  const offset = d.getTimezoneOffset() * 60000
  const local = new Date(d.getTime( ) - offset)
  return local.toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

export type ChartType = 'line' | 'bar' | 'doughnut' | 'scatter' | 'table' | 'pie'

/**
 * Converts snake_case or technical names into human-readable titles.
 * Example: 'order_total' -> 'Order Total'
 */
export function humanize(s: string): string {
  if (!s) return ''
  return s
    .replace(/^u\.|^o\.|^i\./g, '') // Remove common SQL aliases
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, l => l.toUpperCase())
    .trim()
}

/**
 * Detects the best chart type based on the data shape and types.
 */
export function detectChartType(columns: string[], rows: Record<string, unknown>[]): ChartType {
  if (rows.length === 0 || columns.length === 0) return 'table'

  const sample = rows.slice(0, 5)
  const firstNonNull = (col: string) => sample.find(r => r[col] !== null && r[col] !== undefined)?.[col]
  const numericCols = columns.filter(c => isNumeric(firstNonNull(c)))
  const dateCols    = columns.filter(c => isDateLike(c, firstNonNull(c)))
  const textCols    = columns.filter(c => !numericCols.includes(c) && !dateCols.includes(c))

  if (dateCols.length >= 1 && numericCols.length >= 1) return 'line'
  if (columns.length === 2 && textCols.length === 1 && numericCols.length === 1 && rows.length <= 15) return 'doughnut'
  if (textCols.length >= 1 && numericCols.length === 1 && rows.length <= 50) return 'bar'
  if (numericCols.length >= 2) return 'scatter'

  return 'table'
}

/**
 * Detects if a column is likely to contain currency values.
 */
export function isMoneyCol(name: string): boolean {
  return /price|total|revenue|salary|amount|tax|cost|fee|sum|balance|vlr|valor|pagamento/i.test(name)
}

/**
 * Formats a numeric value for professional display, including currency support.
 */
export function formatValue(v: unknown, colName?: string): string {
  if (v === null || v === undefined) return '-'
  if (typeof v !== 'number') {
    const num = Number(v)
    if (isNaN(num) || v === '') return String(v)
    v = num
  }
  
  const n = v as number
  const isMoney = colName && isMoneyCol(colName)

  if (isMoney) {
    // Basic auto-detection for R$ vs $ (if it were real app we'd use locale)
    const isBRL = /vlr|valor|real|brl|pagamento/i.test(colName!)
    const symbol = isBRL ? 'R$' : '$'
    return `${symbol} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

/**
 * Escapes </script> inside JSON to prevent premature termination of 
 * <script> blocks in the generated HTML.
 */
export function escapeScript(json: string): string {
  return json.replace(/<\/script>/gi, '<\\/script>')
}

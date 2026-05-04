/**
 * Excel Helpers — utilities for sanitizing names and formatting data for Excel.
 */

/**
 * Sanitizes a string to be a valid Excel sheet name.
 * Rules: max 31 characters, no special characters like \ / ? * [ ].
 */
export function sanitizeSheetName(name: string): string {
  if (!name) return 'Sheet1'
  return name.replace(/[\\/?*[\]:]/g, '-').slice(0, 31)
}

/**
 * Formats a value for Excel cell insertion.
 */
export function formatValueForExcel(v: unknown, colName?: string): any {
  if (v instanceof Date) return v
  if (v === null || v === undefined) return ''
  
  if (typeof v === 'number' && colName) {
    const isMoney = /price|total|revenue|salary|amount|tax|cost|fee|sum|balance|vlr|valor|pagamento/i.test(colName)
    if (isMoney) {
      const isBRL = /vlr|valor|real|brl|pagamento/i.test(colName)
      // ExcelJS cell formatting is better handled at cell level, 
      // but for simple value-based formatting we can return a formatted string or keep number.
      // We will keep as number but ExcelExporter will apply the numFmt.
      return v
    }
  }

  if (typeof v === 'object') {
    try {
      return JSON.stringify(v)
    } catch {
      return '[Complex Object]'
    }
  }
  return v
}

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
export function formatValueForExcel(v: unknown): any {
  if (v instanceof Date) return v
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v)
    } catch {
      return '[Complex Object]'
    }
  }
  return v
}

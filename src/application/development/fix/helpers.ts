/**
 * Extract a named field from structured LLM output.
 * Handles single-line and multi-line values.
 *
 * Stop only at the next KNOWN field name — the previous `[A-Z_]+:` lookahead
 * would incorrectly truncate multiline values containing comment lines like
 * "// IMPORTANT_NOTE: ..." or Python type annotations.
 */
export function extractField(text: string, field: string): string | null {
  const regex = new RegExp(
    `^${field}:\\s*(.+?)(?=\\n(?:EXPLANATION|FIX|BEFORE_CODE|AFTER_CODE):|$)`,
    'ms'
  )
  const match = text.match(regex)
  return match ? match[1].trim() : null
}

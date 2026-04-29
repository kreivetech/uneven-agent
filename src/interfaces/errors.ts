/**
 * Standardized error structure captured from terminal output or proactive analysis.
 */
export interface ParsedError {
  type: 'compiler' | 'runtime' | 'linter' | 'test' | 'proactive-scan' | 'unknown'
  severity: 'error' | 'warning' | 'info'
  file: string
  line: number
  column: number
  message: string
  code: string
  context: string[]
  fullOutput: string
}

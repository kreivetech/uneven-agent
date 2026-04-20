export interface ParsedError {
  type: 'compiler' | 'runtime' | 'linter' | 'test' | 'unknown'
  severity: 'error' | 'warning' | 'info'
  file: string
  line: number
  column: number
  message: string
  code: string
  context: string[]
  fullOutput: string
}

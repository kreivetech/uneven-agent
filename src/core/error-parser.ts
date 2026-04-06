/**
 * Error parser for Timoro - Phase 3
 *
 * Extracts errors from terminal output and parses them into structured format
 */

export interface ParsedError {
  type: 'compiler' | 'runtime' | 'linter' | 'test' | 'unknown'
  severity: 'error' | 'warning' | 'info'
  file: string
  line: number
  column: number
  message: string
  code: string
  context: string[] // Lines of context
  fullOutput: string
}

export class ErrorParser {
  /**
   * Parse terminal output for errors
   */
  static parse(output: string): ParsedError[] {
    const errors: ParsedError[] = []
    const lines = output.split('\n')

    // Try different error patterns
    errors.push(...parseTypeScriptErrors(lines))
    errors.push(...parseRustErrors(lines))
    errors.push(...parsePythonErrors(lines))
    errors.push(...parseGenericErrors(lines))

    return errors
  }
}

/**
 * Parse TypeScript/JavaScript errors
 */
function parseTypeScriptErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Match: src/file.ts(10,5): error TS2339: Property 'x' does not exist
    const match = line.match(/^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+([A-Z0-9]+):\s*(.+)$/)

    if (match) {
      const [, file, lineNum, colNum, severity, code, message] = match

      errors.push({
        type: 'compiler',
        severity: severity as 'error' | 'warning',
        file,
        line: parseInt(lineNum),
        column: parseInt(colNum),
        message,
        code,
        context: getContext(lines, parseInt(lineNum)),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse Rust errors
 */
function parseRustErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Match: error[E0425]: cannot find value `x` in this scope
    // or: error: expected expression, found `}`
    if (line.match(/^error(\[E\d+\])?:/)) {
      const codeMatch = line.match(/\[E(\d+)\]/)
      const code = codeMatch ? `E${codeMatch[1]}` : 'unknown'

      // Extract message
      const msgMatch = line.match(/^error(?:\[[^\]]+\])?: (.+)$/)
      const message = msgMatch ? msgMatch[1] : line.substring(6)

      // Look for file:line info in previous lines
      let file = 'unknown'
      let lineNum = 0
      let colNum = 0

      for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
        const fileLine = lines[j]
        const fileMatch = fileLine.match(/-->\s+(.+?):(\d+):(\d+)/)

        if (fileMatch) {
          file = fileMatch[1]
          lineNum = parseInt(fileMatch[2])
          colNum = parseInt(fileMatch[3])
          break
        }
      }

      errors.push({
        type: 'compiler',
        severity: 'error',
        file,
        line: lineNum,
        column: colNum,
        message,
        code,
        context: getContext(lines, lineNum),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse Python errors
 */
function parsePythonErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Match: File "script.py", line 10, in <module>
    const fileMatch = line.match(/File "(.+?)",\s*line\s+(\d+)/)

    if (fileMatch) {
      const [, file, lineNum] = fileMatch

      // Next line usually has the error type and message
      if (i + 1 < lines.length) {
        const errorLine = lines[i + 1]
        const [errorType, errorMsg] = errorLine.split(':', 2)

        errors.push({
          type: 'runtime',
          severity: 'error',
          file,
          line: parseInt(lineNum),
          column: 0,
          message: errorMsg?.trim() || errorLine,
          code: errorType?.trim() || 'PythonError',
          context: getContext(lines, parseInt(lineNum)),
          fullOutput: `${line}\n${errorLine}`,
        })
      }
    }
  }

  return errors
}

/**
 * Parse generic error patterns
 */
function parseGenericErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Match: ERROR: or FATAL: or similar
    if (line.match(/^\s*(ERROR|FATAL|WARN):\s+(.+)$/i)) {
      const match = line.match(/^\s*(ERROR|FATAL|WARN):\s+(.+)$/i)

      if (match) {
        errors.push({
          type: 'unknown',
          severity: match[1].toLowerCase() as 'error' | 'warning',
          file: 'unknown',
          line: 0,
          column: 0,
          message: match[2],
          code: match[1],
          context: [line],
          fullOutput: line,
        })
      }
    }
  }

  return errors
}

/**
 * Get surrounding context lines
 */
function getContext(lines: string[], lineNum: number, contextLines = 2): string[] {
  const start = Math.max(0, lineNum - 1 - contextLines)
  const end = Math.min(lines.length, lineNum + contextLines)

  return lines.slice(start, end)
}

/**
 * Extract stack trace from error output
 */
export function extractStackTrace(output: string): string[] {
  const lines = output.split('\n')
  const stackLines: string[] = []
  let inStack = false

  for (const line of lines) {
    if (line.match(/^\s*at\s+/) || line.match(/^\s*File\s+"/)) {
      inStack = true
    }

    if (inStack) {
      stackLines.push(line)

      // End of stack trace
      if (line.trim() === '' && stackLines.length > 0) {
        break
      }
    }
  }

  return stackLines
}

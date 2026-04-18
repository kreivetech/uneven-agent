/**
 * Error parser for Uneven - Phase 3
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
   * Parse terminal output for errors.
   *
   * Performs a single pre-scan over the raw output to detect which language
   * formats are actually present, then runs only the relevant parsers.
   * This avoids the previous O(lines × 9) multi-pass approach where every
   * parser iterated all lines regardless of content.
   */
  static parse(output: string): ParsedError[] {
    const errors: ParsedError[] = []
    const lines = output.split('\n')

    // Quick marker scan — each check is O(1) on the raw string
    const hasTS       = output.includes('): error TS') || output.includes('): warning TS')
    const hasRust     = output.includes('\nerror[E') || output.includes('\nerror:') || output.includes(' --> ')
    const hasPython   = output.includes('Traceback') || output.includes('File "')
    const hasGo       = output.includes('.go:')
    const hasJava     = output.includes('.java:') || output.includes('Exception in thread')
    const hasPHP      = output.includes('\nPHP ') || output.startsWith('PHP ')
    const hasRuby     = output.includes('.rb:')
    const hasCobol    = output.includes('.cbl:') || output.includes('.cob:')
    const hasAssembly = output.includes('.asm:') || output.includes('.nasm:') || output.includes('.s:')
    const hasGeneric  = /\b(ERROR|FATAL|WARN):/i.test(output)

    if (hasTS)       errors.push(...parseTypeScriptErrors(lines))
    if (hasRust)     errors.push(...parseRustErrors(lines))
    if (hasPython)   errors.push(...parsePythonErrors(lines))
    if (hasGo)       errors.push(...parseGoErrors(lines))
    if (hasJava)     errors.push(...parseJavaErrors(lines))
    if (hasPHP)      errors.push(...parsePHPErrors(lines))
    if (hasRuby)     errors.push(...parseRubyErrors(lines))
    if (hasCobol)    errors.push(...parseCobolErrors(lines))
    if (hasAssembly) errors.push(...parseAssemblyErrors(lines))
    if (hasGeneric)  errors.push(...parseGenericErrors(lines))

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
        context: getContext(lines, i),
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

      // Look for the " --> file:line:col" annotation in the lines AFTER
      // the error header. Rust compiler output is:
      //   error[E0425]: cannot find value `x`    ← line i
      //    --> src/main.rs:10:5                  ← line i+1 (or i+2)
      // The previous code searched BACKWARDS (i-1 … i-5) and never found
      // the location, leaving every Rust error as unknown:0:0.
      let file = 'unknown'
      let lineNum = 0
      let colNum = 0
      let arrowIdx = i  // track where --> was found for context

      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const fileMatch = lines[j].match(/-->\s+(.+?):(\d+):(\d+)/)
        if (fileMatch) {
          file = fileMatch[1]
          lineNum = parseInt(fileMatch[2])
          colNum = parseInt(fileMatch[3])
          arrowIdx = j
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
        context: getContext(lines, arrowIdx),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse Python errors
 */
// Matches a Python exception line: "ExceptionClass: message" or "ExceptionClass"
const PYTHON_EXCEPTION_LINE = /^([A-Za-z][A-Za-z0-9_.]*(?:Error|Exception|Warning|KeyboardInterrupt|SystemExit|GeneratorExit|StopIteration))\s*(?::\s*(.+))?$/

function parsePythonErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Match: File "script.py", line 10, in <module>
    const fileMatch = line.match(/File "(.+?)",\s*line\s+(\d+)/)
    if (!fileMatch) continue

    const [, file, lineNum] = fileMatch

    // In a Python traceback, each "File" frame is followed by the code line
    // that was executing — NOT the exception. The exception appears at the END
    // of the traceback (after all frames). Only emit an error for the LAST
    // "File" frame in the traceback: i.e., when lines[i+2] (skip the code
    // line) is the actual exception line matching ExceptionClass: message.
    // This prevents emitting one ParsedError per frame with wrong code/message.
    const nextFrame = lines[i + 1]  // code line being executed (skip it)
    const exceptionLine = lines[i + 2]  // candidate exception line

    if (exceptionLine !== undefined) {
      const excMatch = exceptionLine.match(PYTHON_EXCEPTION_LINE)
      if (excMatch) {
        const [, exceptionType, exMessage] = excMatch
        errors.push({
          type: 'runtime',
          severity: 'error',
          file,
          line: parseInt(lineNum),
          column: 0,
          message: exMessage?.trim() || exceptionType,
          code: exceptionType,
          context: getContext(lines, i),
          fullOutput: `${line}\n${nextFrame ?? ''}\n${exceptionLine}`,
        })
      }
    }
  }

  return errors
}

/**
 * Parse Go errors
 * Formats:
 *   ./main.go:10:5: undefined: myFunc
 *   ./main.go:15:1: syntax error: unexpected }
 */
function parseGoErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // go build / go vet: file.go:line:col: message
    const match = line.match(/^(.+\.go):(\d+):(\d+):\s+(.+)$/)
    if (match) {
      const [, file, lineNum, colNum, message] = match

      // Classify code from message keywords
      let code = 'GO'
      if (message.includes('undefined:') || message.includes('declared and not used') || message.includes('imported and not used')) {
        code = 'GO_UNDEF'
      } else if (message.startsWith('syntax error')) {
        code = 'GO_SYNTAX'
      } else if (message.includes('cannot use') || message.includes('cannot convert')) {
        code = 'GO_TYPE'
      } else if (message.includes('declared but not used')) {
        code = 'GO_UNUSED'
      }

      errors.push({
        type: 'compiler',
        severity: 'error',
        file,
        line: parseInt(lineNum),
        column: parseInt(colNum),
        message,
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse Java errors
 * Formats:
 *   Main.java:10: error: cannot find symbol
 *   Exception in thread "main" java.lang.NullPointerException
 *     at Main.main(Main.java:10)
 */
function parseJavaErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // javac: file.java:line: error: message
    const compileMatch = line.match(/^(.+\.java):(\d+):\s+error:\s+(.+)$/)
    if (compileMatch) {
      const [, file, lineNum, message] = compileMatch

      let code = 'JAVA'
      if (message.includes('cannot find symbol')) code = 'JAVA_UNDEF'
      else if (message.includes("';' expected") || message.includes("'(' expected")) code = 'JAVA_SYNTAX'
      else if (message.includes('incompatible types') || message.includes('cannot be converted')) code = 'JAVA_TYPE'
      else if (message.includes('unreachable statement')) code = 'JAVA_UNREACHABLE'
      else if (message.includes('missing return')) code = 'JAVA_RETURN'

      errors.push({
        type: 'compiler',
        severity: 'error',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
      continue
    }

    // Runtime: Exception in thread "main" SomeException: message
    const runtimeMatch = line.match(/^Exception in thread ".+?"\s+([\w.]+(?:Exception|Error))(?::\s*(.+))?$/)
    if (runtimeMatch) {
      const [, exceptionType, exMessage] = runtimeMatch

      // Find at ... (Main.java:line) for location
      let file = 'unknown'
      let lineNum = 0
      for (let j = i + 1; j < Math.min(lines.length, i + 10); j++) {
        const atMatch = lines[j].match(/\s+at\s+[\w.]+\((.+\.java):(\d+)\)/)
        if (atMatch) {
          file = atMatch[1]
          lineNum = parseInt(atMatch[2])
          break
        }
      }

      errors.push({
        type: 'runtime',
        severity: 'error',
        file,
        line: lineNum,
        column: 0,
        message: exMessage || exceptionType,
        code: exceptionType.split('.').pop() || 'JAVA_RUNTIME',
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse PHP errors
 * Formats:
 *   PHP Fatal error:  Call to undefined function foo() in /path/file.php on line 10
 *   PHP Parse error:  syntax error, unexpected '}' in /path/file.php on line 15
 *   PHP Warning:  Undefined variable $x in /path/file.php on line 20
 */
function parsePHPErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // PHP Fatal/Parse/Warning/Notice
    const match = line.match(/^PHP\s+(Fatal error|Parse error|Warning|Notice|Deprecated):\s+(.+?)\s+in\s+(.+?)\s+on\s+line\s+(\d+)/)
    if (match) {
      const [, level, message, file, lineNum] = match

      let code = 'PHP'
      let type: ParsedError['type'] = 'runtime'
      if (level === 'Fatal error') {
        type = 'runtime'
        if (message.includes('Call to undefined')) code = 'PHP_UNDEF_FUNC'
        else if (message.includes('Class') && message.includes('not found')) code = 'PHP_UNDEF_CLASS'
        else code = 'PHP_FATAL'
      } else if (level === 'Parse error') {
        type = 'compiler'
        code = 'PHP_SYNTAX'
      } else if (level === 'Warning') {
        type = 'runtime'
        if (message.includes('Undefined variable')) code = 'PHP_UNDEF_VAR'
        else code = 'PHP_WARN'
      } else if (level === 'Notice') {
        type = 'runtime'
        code = 'PHP_NOTICE'
      } else {
        type = 'runtime'
        code = 'PHP_DEPRECATED'
      }

      errors.push({
        type,
        severity: level === 'Fatal error' || level === 'Parse error' ? 'error' : 'warning',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse Ruby errors
 * Formats:
 *   /path/file.rb:10:in `method': undefined local variable or method `x' (NameError)
 *   /path/file.rb:15: syntax error, unexpected end-of-input
 *   file.rb:10:in `method': undefined method `foo' for nil (NoMethodError)
 */
function parseRubyErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Ruby error with exception class: file:line:in 'method': message (ExceptionClass)
    const withException = line.match(/^(.+\.rb):(\d+):(?:in\s+`.+?':\s*)?(.+?)\s+\((\w+Error|\w+Exception)\)\s*$/)
    if (withException) {
      const [, file, lineNum, message, exceptionClass] = withException

      let code = exceptionClass
      let type: ParsedError['type'] = 'runtime'
      if (exceptionClass === 'SyntaxError') type = 'compiler'

      errors.push({
        type,
        severity: 'error',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
      continue
    }

    // Ruby syntax error without exception class: file:line: syntax error, message
    const syntaxMatch = line.match(/^(.+\.rb):(\d+):\s*(syntax error.+)$/)
    if (syntaxMatch) {
      const [, file, lineNum, message] = syntaxMatch

      errors.push({
        type: 'compiler',
        severity: 'error',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code: 'SyntaxError',
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

/**
 * Parse COBOL errors
 * Format: Main.cbl:10: error: message
 */
function parseCobolErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^(.+\.(?:cbl|cob)):(\d+):\s+(error|warning):\s+(.+)$/i)
    if (match) {
      const [, file, lineNum, severity, message] = match
      errors.push({
        type: 'compiler',
        severity: severity.toLowerCase() === 'warning' ? 'warning' : 'error',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code: 'COBOL_ERR',
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }
  return errors
}

/**
 * Parse Assembly errors (NASM/GAS)
 * Format: main.asm:10: error: message
 */
function parseAssemblyErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Match common asm error patterns
    const match = line.match(/^(.+\.(?:asm|s|nasm|inc)):(\d+):\s+(error|warning|fatal):\s+(.+)$/i)
    if (match) {
      const [, file, lineNum, severity, message] = match
      errors.push({
        type: 'compiler',
        severity: (severity.toLowerCase() === 'warning' ? 'warning' : 'error'),
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code: 'ASM_ERR',
        context: getContext(lines, i),
        fullOutput: line,
      })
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

    // Match: ERROR: or FATAL: or WARN: or similar
    const match = line.match(/^\s*(ERROR|FATAL|WARN):\s+(.+)$/i)
    if (match) {
      // Map to the valid ParsedError severity union.
      // 'FATAL'.toLowerCase() === 'fatal' and 'WARN'.toLowerCase() === 'warn' —
      // neither is a valid member of 'error'|'warning'|'info', so the previous
      // `as` cast silently produced wrong runtime values that never matched
      // downstream severity checks.
      const keyword = match[1].toUpperCase()
      const severity: ParsedError['severity'] =
        keyword === 'WARN' ? 'warning' : 'error'

      errors.push({
        type: 'unknown',
        severity,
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

  return errors
}

/**
 * Get surrounding context lines from terminal output.
 *
 * @param lines   - The terminal output split into lines.
 * @param lineIdx - 0-based index of the matched error line within `lines`.
 *                  Callers must pass the loop variable `i`, NOT the source
 *                  file line number. Using the source line number (e.g. 847)
 *                  to index a 30-line terminal output always produced an empty
 *                  or out-of-range slice — useless context.
 */
function getContext(lines: string[], lineIdx: number, contextLines = 2): string[] {
  const start = Math.max(0, lineIdx - contextLines)
  const end = Math.min(lines.length, lineIdx + contextLines + 1)

  return lines.slice(start, end)
}

/**
 * Read the enclosing code block from the actual source file on disk.
 *
 * Strategy:
 *  1. Walk backwards from errorLine to find the start of the enclosing
 *     function/class/method (keyword boundary or brace depth reset).
 *  2. Walk forwards to find the matching closing brace.
 *  3. Fall back to ±30 lines if no block boundary is found.
 *
 * Returns { lines, startLine } where startLine is 1-indexed.
 */
export async function readCodeBlockFromFile(
  filePath: string,
  errorLine: number,
  maxBlockLines = 80
): Promise<{ lines: string[]; startLine: number } | null> {
  try {
    const { readFile } = await import('fs/promises')
    const content = await readFile(filePath, 'utf-8')
    const all = content.split('\n')

    if (all.length === 0) return null

    const errIdx = Math.min(Math.max(errorLine - 1, 0), all.length - 1)

    // ── Walk backwards to find block start ────────────────────────────────────
    // Look for a function/class/method declaration within 60 lines above
    const BLOCK_START_PATTERN =
      /^\s*(export\s+)?(default\s+)?(async\s+)?function\s+\w+|^\s*(export\s+)?(abstract\s+)?class\s+\w+|^\s*(private|public|protected|static|async|override)?\s*(async\s+)?\w+\s*\(.*\)\s*(:\s*\S+)?\s*\{/

    let blockStart = errIdx
    let braceDepth = 0

    for (let i = errIdx; i >= Math.max(0, errIdx - 60); i--) {
      const line = all[i]
      // Count braces on this line
      for (const ch of line) {
        if (ch === '}') braceDepth++
        else if (ch === '{') braceDepth--
      }
      // If we went below 0 depth, this line opens an enclosing block
      if (braceDepth < 0) {
        blockStart = i
        break
      }
      // Explicit function/class keyword is a reliable start signal
      if (BLOCK_START_PATTERN.test(line) && i < errIdx) {
        blockStart = i
        break
      }
    }

    // ── Walk forwards to find block end ───────────────────────────────────────
    braceDepth = 0
    let blockEnd = errIdx

    for (let i = blockStart; i < Math.min(all.length, blockStart + maxBlockLines); i++) {
      const line = all[i]
      for (const ch of line) {
        if (ch === '{') braceDepth++
        else if (ch === '}') braceDepth--
      }
      blockEnd = i
      if (braceDepth <= 0 && i > blockStart) break
    }

    // ── Fallback: ±30 lines if block detection found nothing useful ───────────
    if (blockEnd - blockStart < 2) {
      blockStart = Math.max(0, errIdx - 30)
      blockEnd   = Math.min(all.length - 1, errIdx + 30)
    }

    return {
      lines: all.slice(blockStart, blockEnd + 1),
      startLine: blockStart + 1,
    }
  } catch {
    return null
  }
}

/**
 * Extract stack trace from error output.
 * Includes the exception message line that precedes the first frame so callers
 * receive a complete, readable trace rather than just the raw frame list.
 */
export function extractStackTrace(output: string): string[] {
  const lines = output.split('\n')
  const stackLines: string[] = []
  let inStack = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (!inStack && (line.match(/^\s*at\s+/) || line.match(/^\s*File\s+"/))) {
      inStack = true
      // Capture the exception header that precedes the first frame
      // (e.g. "Error: Cannot read properties of undefined" or "Traceback …").
      if (i > 0 && lines[i - 1].trim() !== '') {
        stackLines.push(lines[i - 1])
      }
    }

    if (inStack) {
      stackLines.push(line)

      // End of stack trace — blank line after at least one frame
      if (line.trim() === '' && stackLines.length > 1) {
        break
      }
    }
  }

  return stackLines
}

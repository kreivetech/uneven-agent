import type { ParsedError } from './types.js'
import { getContext } from './helpers.js'

// Safety: limit line length to avoid ReDoS on massive log lines
const MAX_LINE_LENGTH = 4096

export function parseTypeScriptErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > MAX_LINE_LENGTH) continue

    // Regex hardened: anchored first segments, avoided greddy catch-all at start
    const match = line.match(/^([^(\n]+?)\((\d+),(\d+)\):\s*(error|warning)\s+([A-Z0-9]+):\s*(.*)$/)
    if (match) {
      const [, file, lineNum, colNum, severity, code, message] = match
      errors.push({
        type: 'compiler',
        severity: severity as 'error' | 'warning',
        file,
        line: parseInt(lineNum),
        column: parseInt(colNum),
        message: message.trim(),
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

export function parseRustErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > MAX_LINE_LENGTH) continue

    // Rigid check for Rust error line or panic
    if (!line.startsWith('error') && !line.startsWith('warning') && !line.includes('panicked at')) continue

    const panicMatch = line.match(/thread '.*' panicked at '(.*)', (.*):(\d+):(\d+)/)
    if (panicMatch) {
      errors.push({
        type: 'runtime',
        severity: 'error',
        file: panicMatch[2],
        line: parseInt(panicMatch[3]),
        column: parseInt(panicMatch[4]),
        message: panicMatch[1].trim(),
        code: 'Panic',
        context: getContext(lines, i),
        fullOutput: line,
      })
      continue
    }

    const match = line.match(/^(?:error|warning)(?:\[(E\d+)\])?:\s*(.*)$/)
    if (!match) continue

    const code = match[1] || 'unknown'
    const message = match[2].trim()

    let file = 'unknown', lineNum = 0, colNum = 0, arrowIdx = i

    for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
      const subLine = lines[j]
      if (subLine.length > MAX_LINE_LENGTH) continue

      const fileMatch = subLine.match(/-->\s+([^:\n]+):(\d+):(\d+)/)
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
      severity: line.startsWith('error') ? 'error' : 'warning',
      file,
      line: lineNum,
      column: colNum,
      message,
      code,
      context: getContext(lines, arrowIdx),
      fullOutput: line,
    })
  }

  return errors
}

export function parseGoErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > MAX_LINE_LENGTH) continue

    // Check for runtime panics in Go
    if (line.startsWith('panic: ')) {
      let file = 'unknown', lineNum = 0
      const message = line.replace('panic: ', '').trim()
      
      // Look ahead for the goroutine stack trace file path
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        const traceLine = lines[j]
        const traceMatch = traceLine.match(/\t([^:\n]+):(\d+)/)
        if (traceMatch && !traceMatch[1].includes('runtime/')) {
          file = traceMatch[1]
          lineNum = parseInt(traceMatch[2])
          break
        }
      }

      errors.push({
        type: 'runtime',
        severity: 'error',
        file,
        line: lineNum,
        column: 0,
        message,
        code: 'Panic',
        context: getContext(lines, i),
        fullOutput: lines.slice(i, i + 4).join('\n'),
      })
      continue
    }

    // Anchored regex for Go compilation errors (filename.go:line:col: message)
    const match = line.match(/^([^:\n]+\.go):(\d+):(\d+):\s*(.*)$/)
    if (!match) continue

    const [, file, lineNum, colNum, message] = match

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
      message: message.trim(),
      code,
      context: getContext(lines, i),
      fullOutput: line,
    })
  }

  return errors
}

export function parseJavaErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > MAX_LINE_LENGTH) continue

    const compileMatch = line.match(/^([^:\n]+\.java):(\d+):\s+error:\s*(.*)$/)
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
        message: message.trim(),
        code,
        context: getContext(lines, i),
        fullOutput: line,
      })
      continue
    }

    const runtimeMatch = line.match(/^Exception in thread "([^"]+)"\s+([\w.]+(?:Exception|Error))(?::\s*(.*))?$/)
    if (runtimeMatch) {
      const [, thread, exceptionType, exMessage] = runtimeMatch

      let file = 'unknown', lineNum = 0
      for (let j = i + 1; j < Math.min(lines.length, i + 10); j++) {
        const subLine = lines[j]
        if (subLine.length > MAX_LINE_LENGTH) continue

        const atMatch = subLine.match(/^\s+at\s+[\w.]+\(([^:\n]+\.java):(\d+)\)/)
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
        message: (exMessage || exceptionType).trim(),
        code: exceptionType.split('.').pop() || 'JAVA_RUNTIME',
        context: getContext(lines, i),
        fullOutput: line,
      })
    }
  }

  return errors
}

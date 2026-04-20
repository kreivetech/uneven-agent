import type { ParsedError } from './types.js'
import { getContext } from './helpers.js'

export function parseTypeScriptErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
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

export function parseRustErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.match(/^error(\[E\d+\])?:/)) continue

    const codeMatch = line.match(/\[E(\d+)\]/)
    const code = codeMatch ? `E${codeMatch[1]}` : 'unknown'
    const msgMatch = line.match(/^error(?:\[[^\]]+\])?: (.+)$/)
    const message = msgMatch ? msgMatch[1] : line.substring(6)

    let file = 'unknown', lineNum = 0, colNum = 0, arrowIdx = i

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

  return errors
}

export function parseGoErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^(.+\.go):(\d+):(\d+):\s+(.+)$/)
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
      message,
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

    const runtimeMatch = line.match(/^Exception in thread ".+?"\s+([\w.]+(?:Exception|Error))(?::\s*(.+))?$/)
    if (runtimeMatch) {
      const [, exceptionType, exMessage] = runtimeMatch

      let file = 'unknown', lineNum = 0
      for (let j = i + 1; j < Math.min(lines.length, i + 10); j++) {
        const atMatch = lines[j].match(/\s+at\s+[\w.]+\((.+\.java):(\d+)\)/)
        if (atMatch) { file = atMatch[1]; lineNum = parseInt(atMatch[2]); break }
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

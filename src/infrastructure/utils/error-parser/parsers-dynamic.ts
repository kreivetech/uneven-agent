import type { ParsedError } from './types.js'
import { getContext } from './helpers.js'

const PYTHON_EXCEPTION_LINE = /^(?:.*:\s*)?([A-Za-z][A-Za-z0-9_.]*(?:Error|Exception|Warning|KeyboardInterrupt|SystemExit|GeneratorExit|StopIteration))\s*(?::\s*(.+))?$/

export function parsePythonErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let file: string | undefined
    let lineNum: string | undefined

    const fileMatch = line.match(/File "(.+?)",\s*line\s+(\d+)/)
    const pyCompileMatch = line.match(/\((.+?),\s*line\s+(\d+)\)/)

    if (fileMatch) {
      [, file, lineNum] = fileMatch
    } else if (pyCompileMatch) {
      [, file, lineNum] = pyCompileMatch
    }

    if (!file || !lineNum) continue
    
    // Search forward for the next exception line (up to 5 lines, including current line)
    for (let j = 0; j <= 5 && (i + j) < lines.length; j++) {
      const candidateLine = lines[i + j]
      const excMatch = candidateLine.match(PYTHON_EXCEPTION_LINE)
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
          fullOutput: lines.slice(i, i + j + 1).join('\n'),
        })
        // Skip ahead so we don't re-process the same traceback frame
        i += j
        break
      }
    }
  }

  return errors
}

export function parsePHPErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^PHP\s+(Fatal error|Parse error|Warning|Notice|Deprecated):\s+(.+?)\s+in\s+(.+?)\s+on\s+line\s+(\d+)/)
    if (!match) continue

    const [, level, message, file, lineNum] = match

    let code = 'PHP'
    let type: ParsedError['type'] = 'runtime'
    if (level === 'Fatal error') {
      if (message.includes('Call to undefined')) code = 'PHP_UNDEF_FUNC'
      else if (message.includes('Class') && message.includes('not found')) code = 'PHP_UNDEF_CLASS'
      else code = 'PHP_FATAL'
    } else if (level === 'Parse error') {
      type = 'compiler'; code = 'PHP_SYNTAX'
    } else if (level === 'Warning') {
      code = message.includes('Undefined variable') ? 'PHP_UNDEF_VAR' : 'PHP_WARN'
    } else if (level === 'Notice') {
      code = 'PHP_NOTICE'
    } else {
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

  return errors
}

export function parseRubyErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    const withException = line.match(/^(.+\.rb):(\d+):(?:in\s+`.+?':\s*)?(.+?)\s+\((\w+Error|\w+Exception)\)\s*$/)
    if (withException) {
      const [, file, lineNum, message, exceptionClass] = withException
      errors.push({
        type: exceptionClass === 'SyntaxError' ? 'compiler' : 'runtime',
        severity: 'error',
        file,
        line: parseInt(lineNum),
        column: 0,
        message,
        code: exceptionClass,
        context: getContext(lines, i),
        fullOutput: line,
      })
      continue
    }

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

export function parseCobolErrors(lines: string[]): ParsedError[] {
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

export function parseAssemblyErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^(.+\.(?:asm|s|nasm|inc)):(\d+):\s+(error|warning|fatal):\s+(.+)$/i)
    if (match) {
      const [, file, lineNum, severity, message] = match
      errors.push({
        type: 'compiler',
        severity: severity.toLowerCase() === 'warning' ? 'warning' : 'error',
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

export function parseGenericErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(/^\s*(ERROR|FATAL|WARN):\s+(.+)$/i)
    if (match) {
      const keyword = match[1].toUpperCase()
      const severity: ParsedError['severity'] = keyword === 'WARN' ? 'warning' : 'error'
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

export function parseNodeErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    
    // Check for V8 Error header (e.g. TypeError: message)
    const errMatch = line.match(/^([A-Za-z0-9_.]*(?:Error|Exception)):\s*(.*)$/)
    if (errMatch && i + 1 < lines.length && lines[i + 1].trim().startsWith('at ')) {
      const exceptionType = errMatch[1]
      const exMessage = errMatch[2]

      let file = 'unknown'
      let lineNum = 0
      let colNum = 0
      let contextStart = i

      // Find the first relevant 'at' frame that has a file path
      for (let j = 1; j <= 5 && (i + j) < lines.length; j++) {
        const frameLine = lines[i + j]
        if (!frameLine.trim().startsWith('at ')) continue

        // e.g. "    at foo (/path/to/file.js:10:5)" or "    at /path/to/file.js:10:5"
        const frameMatch = frameLine.match(/\(?((?:\/|[A-Za-z]:\\)[^:\n]+):(\d+):(\d+)\)?/) || frameLine.match(/\(?([^:\n]+):(\d+):(\d+)\)?/)
        
        if (frameMatch && !frameMatch[1].includes('node:internal')) {
          file = frameMatch[1]
          lineNum = parseInt(frameMatch[2])
          colNum = parseInt(frameMatch[3])
          break
        }
      }

      errors.push({
        type: 'runtime',
        severity: 'error',
        file,
        line: lineNum,
        column: colNum,
        message: exMessage.trim() || exceptionType,
        code: exceptionType,
        context: getContext(lines, contextStart),
        fullOutput: lines.slice(i, i + 6).join('\n'),
      })

      // Skip the rest of the stack trace
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('at ')) {
        i++
      }
    }
  }

  return errors
}

export function parseWebBundlerErrors(lines: string[]): ParsedError[] {
  const errors: ParsedError[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Vite Plugin Error
    if (line.includes('[vite]') && line.toLowerCase().includes('error:')) {
      let file = 'unknown', lineNum = 0, colNum = 0
      const messageMatch = line.match(/error:\s*(.*)/i)
      const message = messageMatch ? messageMatch[1].trim() : line.trim()
      
      for (let j = 1; j <= 5 && (i + j) < lines.length; j++) {
        const subLine = lines[i + j]
        const fileMatch = subLine.match(/File:\s*([^:\n]+):(\d+):(\d+)/) || subLine.match(/([^:\n\s]+\.(?:svelte|vue|astro|tsx|jsx|js|ts)):(\d+):(\d+)/)
        if (fileMatch) {
          file = fileMatch[1].trim()
          lineNum = parseInt(fileMatch[2])
          colNum = parseInt(fileMatch[3])
          break
        }
      }

      if (file !== 'unknown') {
        const ext = file.split('.').pop()?.toUpperCase() || 'WEB'
        errors.push({
          type: 'compiler',
          severity: 'error',
          file,
          line: lineNum,
          column: colNum,
          message,
          code: `${ext}_ERR`,
          context: getContext(lines, i),
          fullOutput: lines.slice(i, i + 6).join('\n')
        })
      }
      continue
    }

    // Webpack / Turbopack / Next.js Syntax Error
    const syntaxMatch = line.match(/Syntax error:\s*([^:\n\s]+?)(?:\s*\((\d+):(\d+)\)|:(\d+):(\d+))/)
    if (syntaxMatch) {
      const file = syntaxMatch[1].trim()
      const lineNum = parseInt(syntaxMatch[2] || syntaxMatch[4])
      const colNum = parseInt(syntaxMatch[3] || syntaxMatch[5])
      const ext = file.split('.').pop()?.toUpperCase() || 'WEB'

      errors.push({
        type: 'compiler',
        severity: 'error',
        file,
        line: lineNum,
        column: colNum,
        message: 'Syntax error during module build',
        code: `${ext}_ERR`,
        context: getContext(lines, i),
        fullOutput: lines.slice(i, i + 8).join('\n')
      })
      continue
    }

    // Vite / Esbuild [ERROR] prefix
    if (line.includes('[ERROR]') || line.includes('✘ [ERROR]')) {
      let file = 'unknown', lineNum = 0, colNum = 0
      const messageMatch = line.match(/\[ERROR\]\s*(.*)/)
      const message = messageMatch ? messageMatch[1].trim() : line.trim()

      for (let j = 1; j <= 6 && (i + j) < lines.length; j++) {
        const subLine = lines[i + j]
        const fileMatch = subLine.match(/([^:\n\s]+\.(?:svelte|vue|astro|tsx|jsx|ts|js)):(\d+):(\d+)/)
        if (fileMatch) {
          file = fileMatch[1].trim()
          lineNum = parseInt(fileMatch[2])
          colNum = parseInt(fileMatch[3])
          break
        }
      }

      if (file !== 'unknown') {
        const ext = file.split('.').pop()?.toUpperCase() || 'WEB'
        errors.push({
          type: 'compiler',
          severity: 'error',
          file,
          line: lineNum,
          column: colNum,
          message,
          code: `${ext}_ERR`,
          context: getContext(lines, i),
          fullOutput: lines.slice(i, i + 6).join('\n')
        })
      }
      continue
    }
  }

  return errors
}

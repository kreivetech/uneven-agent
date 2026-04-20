/**
 * Get surrounding context lines from terminal output.
 *
 * @param lineIdx - 0-based index of the matched error line within `lines`.
 *                  Must be the loop variable `i`, NOT the source file line number.
 */
export function getContext(lines: string[], lineIdx: number, contextLines = 2): string[] {
  const start = Math.max(0, lineIdx - contextLines)
  const end = Math.min(lines.length, lineIdx + contextLines + 1)
  return lines.slice(start, end)
}

/**
 * Read the enclosing code block from the actual source file on disk.
 *
 * Walks backwards to find the enclosing function/class boundary, then forwards
 * to find the matching closing brace. Falls back to ±30 lines if no boundary found.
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

    const BLOCK_START_PATTERN =
      /^\s*(export\s+)?(default\s+)?(async\s+)?function\s+\w+|^\s*(export\s+)?(abstract\s+)?class\s+\w+|^\s*(private|public|protected|static|async|override)?\s*(async\s+)?\w+\s*\(.*\)\s*(:\s*\S+)?\s*\{/

    let blockStart = errIdx
    let braceDepth = 0

    for (let i = errIdx; i >= Math.max(0, errIdx - 60); i--) {
      const line = all[i]
      for (const ch of line) {
        if (ch === '}') braceDepth++
        else if (ch === '{') braceDepth--
      }
      if (braceDepth < 0) { blockStart = i; break }
      if (BLOCK_START_PATTERN.test(line) && i < errIdx) { blockStart = i; break }
    }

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

    if (blockEnd - blockStart < 2) {
      blockStart = Math.max(0, errIdx - 30)
      blockEnd   = Math.min(all.length - 1, errIdx + 30)
    }

    return { lines: all.slice(blockStart, blockEnd + 1), startLine: blockStart + 1 }
  } catch {
    return null
  }
}

/**
 * Extract stack trace from error output.
 * Includes the exception message line that precedes the first frame.
 */
export function extractStackTrace(output: string): string[] {
  const lines = output.split('\n')
  const stackLines: string[] = []
  let inStack = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (!inStack && (line.match(/^\s*at\s+/) || line.match(/^\s*File\s+"/))) {
      inStack = true
      if (i > 0 && lines[i - 1].trim() !== '') {
        stackLines.push(lines[i - 1])
      }
    }

    if (inStack) {
      stackLines.push(line)
      if (line.trim() === '' && stackLines.length > 1) break
    }
  }

  return stackLines
}

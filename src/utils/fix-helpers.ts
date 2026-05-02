import { createHash } from 'crypto'

/**
 * Validates if a code suggestion contains actual executable code 
 * rather than just comments or empty lines.
 */
export function isEffectiveCodeChange(code: string): boolean {
  const trimmed = code.trim()
  if (!trimmed) return false
  
  const commentPatterns = [
    /^\/\//,    // JS/TS line comment
    /^\/\*/,    // JS/TS block comment
    /^\*/,      // JS/TS mid-block comment
    /^#/,       // Python/Shell comment
    /^"""/,     // Python docstring
    /^'''/,     // Python docstring
  ]
  
  return !commentPatterns.some(pattern => pattern.test(trimmed))
}

/**
 * Applies a code patch to a string, preserving the indentation of the original line.
 */
export function applyPatchToString(content: string, line: number, patchCode: string): string {
  const lines = content.split('\n')
  const targetIdx = line - 1
  
  if (targetIdx < 0 || targetIdx >= lines.length) {
    throw new Error(`Line number ${line} is out of range`)
  }
  
  const originalLine = lines[targetIdx]
  const indentation = originalLine.match(/^\s*/)?.[0] || ''
  
  const patchedLines = patchCode.split('\n').map((l, i) => 
    i === 0 ? l : indentation + l
  )
  
  lines.splice(targetIdx, 1, ...patchedLines)
  return lines.join('\n')
}

/**
 * Generates a SHA-256 checksum of the content for concurrency protection.
 */
export function generateChecksum(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

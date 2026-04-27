import type { ParsedError } from './types.js'
import { parseTypeScriptErrors, parseRustErrors, parseGoErrors, parseJavaErrors } from './parsers-compiled.js'
import { parsePythonErrors, parsePHPErrors, parseRubyErrors, parseCobolErrors, parseAssemblyErrors, parseGenericErrors, parseNodeErrors, parseWebBundlerErrors } from './parsers-dynamic.js'

export type { ParsedError } from './types.js'
export { readCodeBlockFromFile, extractStackTrace } from './helpers.js'

export class ErrorParser {
  /**
   * Parse terminal output for errors.
   *
   * Pre-scans the raw output to detect which language formats are present,
   * then runs only the relevant parsers — avoids O(lines × 9) multi-pass.
   */
  static parse(output: string): ParsedError[] {
    const errors: ParsedError[] = []
    const lines = output.split('\n')

    const hasTS       = output.includes('): error TS') || output.includes('): warning TS')
    const hasRust     = output.includes('\nerror[E') || output.includes('\nerror:') || output.includes(' --> ') || output.includes('panicked at')
    const hasPython   = output.includes('Traceback') || output.includes('File "') || output.includes('.py, line') || output.includes('Sorry: ')
    const hasGo       = output.includes('.go:')
    const hasJava     = output.includes('.java:') || output.includes('Exception in thread')
    const hasPHP      = output.includes('\nPHP ') || output.startsWith('PHP ')
    const hasRuby     = output.includes('.rb:')
    const hasCobol      = output.includes('.cbl:') || output.includes('.cob:')
    const hasAssembly   = output.includes('.asm:') || output.includes('.nasm:') || output.includes('.s:')
    const hasNode       = output.includes('\n    at ') && (output.includes('Error:') || output.includes('Exception:'))
    const hasWebBundler = output.includes('[vite]') || output.includes('Syntax error:') || output.includes('[ERROR]')
    const hasGeneric    = /\b(ERROR|FATAL|WARN):/i.test(output)

    if (hasTS)       errors.push(...parseTypeScriptErrors(lines))
    if (hasRust)     errors.push(...parseRustErrors(lines))
    if (hasPython)   errors.push(...parsePythonErrors(lines))
    if (hasGo)       errors.push(...parseGoErrors(lines))
    if (hasJava)     errors.push(...parseJavaErrors(lines))
    if (hasPHP)      errors.push(...parsePHPErrors(lines))
    if (hasRuby)     errors.push(...parseRubyErrors(lines))
    if (hasCobol)      errors.push(...parseCobolErrors(lines))
    if (hasAssembly)   errors.push(...parseAssemblyErrors(lines))
    if (hasNode)       errors.push(...parseNodeErrors(lines))
    if (hasWebBundler) errors.push(...parseWebBundlerErrors(lines))
    if (hasGeneric)    errors.push(...parseGenericErrors(lines))

    return errors
  }
}

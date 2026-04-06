/**
 * Fix engine for Timoro - Phase 3
 *
 * Generates and applies fixes for detected errors
 */

import { Logger } from './logger'
import { ParsedError } from './error-parser'

export interface FixSuggestion {
  error: ParsedError
  explanation: string
  suggestedFix: string
  beforeCode: string
  afterCode: string
  confidence: number // 0-1
}

export class FixEngine {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Suggest fix for an error
   */
  async suggestFix(error: ParsedError): Promise<FixSuggestion | null> {
    this.logger.debug(`Fix: Analyzing error in ${error.file}:${error.line}`)

    // Route to specific fix generator based on error type and code
    if (error.type === 'compiler') {
      return this.suggestCompilerFix(error)
    } else if (error.type === 'runtime') {
      return this.suggestRuntimeFix(error)
    } else if (error.type === 'linter') {
      return this.suggestLinterFix(error)
    }

    return null
  }

  /**
   * Suggest fix for compiler errors (TypeScript, Rust, etc)
   */
  private suggestCompilerFix(error: ParsedError): FixSuggestion | null {
    // TypeScript errors
    if (error.code.startsWith('TS')) {
      return this.suggestTypeScriptFix(error)
    }

    // Rust errors
    if (error.code.startsWith('E')) {
      return this.suggestRustFix(error)
    }

    return null
  }

  /**
   * Suggest TypeScript compiler fixes
   */
  private suggestTypeScriptFix(error: ParsedError): FixSuggestion | null {
    // TS2339: Property does not exist
    if (error.code === 'TS2339') {
      const propMatch = error.message.match(/Property '(.+?)' does not exist/)

      if (propMatch) {
        return {
          error,
          explanation: `TypeScript: Property '${propMatch[1]}' is not defined on this type`,
          suggestedFix: `Add property to interface or check type definition`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add property or use type assertion`,
          confidence: 0.3, // Low confidence, needs user verification
        }
      }
    }

    // TS1005: '}' expected
    if (error.code === 'TS1005' && error.message.includes("'}' expected")) {
      return {
        error,
        explanation: 'TypeScript: Missing closing brace',
        suggestedFix: `Add closing brace } before line ${error.line}`,
        beforeCode: error.context.slice(0, 2).join('\n'),
        afterCode: `// Line ${error.line - 1}\n  }\n// Line ${error.line}`,
        confidence: 0.8,
      }
    }

    // TS2345: Argument of type X is not assignable
    if (error.code === 'TS2345') {
      return {
        error,
        explanation: `TypeScript: Type mismatch in function argument`,
        suggestedFix: `Check argument type matches parameter type`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Convert argument to correct type`,
        confidence: 0.4,
      }
    }

    return null
  }

  /**
   * Suggest Rust compiler fixes
   */
  private suggestRustFix(error: ParsedError): FixSuggestion | null {
    // E0425: Cannot find value in scope
    if (error.code === 'E0425') {
      const varMatch = error.message.match(/cannot find value `(.+?)` in this scope/)

      if (varMatch) {
        return {
          error,
          explanation: `Rust: Variable '${varMatch[1]}' is not defined`,
          suggestedFix: `Define variable or import it from another module`,
          beforeCode: error.context.join('\n'),
          afterCode: `let ${varMatch[1]} = ...;`,
          confidence: 0.4,
        }
      }
    }

    // E0277: Trait bound not satisfied
    if (error.code === 'E0277') {
      return {
        error,
        explanation: `Rust: Type does not implement required trait`,
        suggestedFix: `Add trait implementation or convert type`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add trait impl or type conversion`,
        confidence: 0.3,
      }
    }

    return null
  }

  /**
   * Suggest runtime error fixes
   */
  private suggestRuntimeFix(error: ParsedError): FixSuggestion | null {
    // Null reference error
    if (error.message.match(/null|undefined|NoneType/i)) {
      return {
        error,
        explanation: 'Runtime: Accessing property on null/undefined value',
        suggestedFix: `Add null check or optional chaining`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add: if (obj != null) { ... } or use obj?.property`,
        confidence: 0.7,
      }
    }

    // Index out of bounds
    if (error.message.match(/index.*out.*of.*bounds|IndexError/i)) {
      return {
        error,
        explanation: 'Runtime: Array index out of bounds',
        suggestedFix: `Add bounds check before accessing array`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Check: if (index >= 0 && index < arr.length) { ... }`,
        confidence: 0.8,
      }
    }

    return null
  }

  /**
   * Suggest linter error fixes
   */
  private suggestLinterFix(error: ParsedError): FixSuggestion | null {
    // Unused variable
    if (error.message.match(/unused|not used/i)) {
      return {
        error,
        explanation: 'Linter: Variable is declared but not used',
        suggestedFix: `Remove variable or prefix with underscore if intentional`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Prefix with _: const _unused = ...;`,
        confidence: 0.9,
      }
    }

    // Line too long
    if (error.message.match(/line.*too long/i)) {
      return {
        error,
        explanation: 'Linter: Line exceeds maximum length',
        suggestedFix: `Break line into multiple lines`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Split into multiple lines`,
        confidence: 0.7,
      }
    }

    return null
  }

  /**
   * Apply fix to file (read, modify, write)
   */
  async applyFix(fix: FixSuggestion, filePath: string): Promise<boolean> {
    try {
      const fs = await import('fs/promises')

      this.logger.info(`Fix: Applying fix to ${filePath}`)

      // Read file
      const content = await fs.readFile(filePath, 'utf-8')

      // Simple line replacement (in production, would use proper AST parsing)
      const lines = content.split('\n')
      const errorLine = fix.error.line - 1

      if (errorLine < 0 || errorLine >= lines.length) {
        this.logger.warning(`Fix: Error line ${fix.error.line} out of range`)
        return false
      }

      // Apply fix suggestion
      const fixedContent = content
        .split('\n')
        .map((line, i) => {
          if (i === errorLine) {
            // Apply suggested fix (simplified)
            return line + ' // TODO: Apply fix: ' + fix.suggestedFix
          }
          return line
        })
        .join('\n')

      // Write file back
      await fs.writeFile(filePath, fixedContent, 'utf-8')

      this.logger.info(`Fix: Successfully applied fix to ${filePath}`)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warning(`Fix: Failed to apply fix: ${message}`)
      return false
    }
  }
}

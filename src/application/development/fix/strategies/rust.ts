import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const RustStrategy: FixStrategy = {
  name: 'rust',

  canHandle(error: ParsedError): boolean {
    return /^E\d{4}$/.test(error.code) || error.file.endsWith('.rs')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Undefined value (E0425)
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

    // 2. Missing Trait (E0277)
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
}

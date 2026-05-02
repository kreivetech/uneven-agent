import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const PHPStrategy: FixStrategy = {
  name: 'php',

  canHandle(error: ParsedError): boolean {
    return error.code.startsWith('PHP') || error.file.endsWith('.php')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    switch (error.code) {
      case 'PHP_UNDEF_FUNC': {
        const fnMatch = error.message.match(/Call to undefined function (.+?)\(/)
        return {
          error,
          explanation: `PHP: Function '${fnMatch?.[1] ?? 'unknown'}' is not defined`,
          suggestedFix: `Define the function, install the extension, or check the function name spelling`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Define: function ${fnMatch?.[1] ?? 'myFunc'}() { ... }`,
          confidence: 0.6,
        }
      }
      case 'PHP_UNDEF_CLASS': {
        const clsMatch = error.message.match(/Class ".+?" not found|Class '(.+?)' not found/)
        return {
          error,
          explanation: `PHP: Class not found — missing autoload or use statement`,
          suggestedFix: `Add use statement or ensure autoloader covers the class`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add: use Namespace\\${clsMatch?.[1] ?? 'ClassName'};`,
          confidence: 0.65,
        }
      }
      case 'PHP_SYNTAX':
        return {
          error,
          explanation: `PHP: Parse error — ${error.message}`,
          suggestedFix: `Check for missing semicolons, mismatched braces, or unclosed strings near line ${error.line}`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Review syntax near line ${error.line}`,
          confidence: 0.7,
        }
      case 'PHP_UNDEF_VAR': {
        const varMatch = error.message.match(/Undefined variable:?\s*\$?(\w+)/)
        return {
          error,
          explanation: `PHP: Variable $${varMatch?.[1] ?? 'x'} is used before being defined`,
          suggestedFix: `Initialize the variable before use, or check for typos in variable name`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add: $${varMatch?.[1] ?? 'x'} = null; before first use`,
          confidence: 0.85,
        }
      }
      case 'PHP_FATAL':
        return {
          error,
          explanation: `PHP: Fatal error — ${error.message}`,
          suggestedFix: `Inspect the error message and resolve the root cause`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Fix the underlying cause: ${error.message.slice(0, 60)}`,
          confidence: 0.3,
        }
    }
    return null
  }
}

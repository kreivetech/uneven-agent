import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const JavaScriptStrategy: FixStrategy = {
  name: 'javascript',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ['js', 'jsx', 'mjs', 'cjs'].includes(ext || '') || error.code === 'JS_SYNTAX'
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Optional Chaining for Null/Undefined Property Access (high confidence)
    if (error.message.includes('Cannot read properties of undefined') || error.message.includes('Cannot read properties of null')) {
      const propMatch = error.message.match(/reading '(.+?)'/)
      return {
        error,
        explanation: `JavaScript: Cannot read property '${propMatch?.[1] ?? 'prop'}' on null or undefined`,
        suggestedFix: `Add optional chaining (?.) or safety checks before accessing '${propMatch?.[1] ?? 'prop'}'`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Use optional chaining: object?.${propMatch?.[1] ?? 'property'}`,
        confidence: 0.85,
      }
    }

    // 2. ReferenceError: Variable not defined
    if (error.message.includes('is not defined') || error.code === 'ReferenceError') {
      const nameMatch = error.message.match(/(?:name\s+)?['"]?(\w+)['"]?\s+is not defined/)
      return {
        error,
        explanation: `JavaScript: Variable '${nameMatch?.[1] ?? 'var'}' is not defined`,
        suggestedFix: `Check if '${nameMatch?.[1] ?? 'var'}' is declared, imported, or misspelled`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Ensure ${nameMatch?.[1] ?? 'variable'} is imported or declared`,
        confidence: 0.3,
      }
    }

    // 3. Generic Syntax Error (like console.log( << or unclosed tokens)
    if (error.message.includes('SyntaxError') || error.message.includes('Unexpected token') || error.code === 'SyntaxError') {
      return {
        error,
        explanation: `JavaScript: Syntax error — ${error.message}`,
        suggestedFix: `Check for unmatched parenthesis, brackets, or invalid syntax near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Fix syntax near line ${error.line}`,
        confidence: 0.3,
      }
    }

    return null
  }
}

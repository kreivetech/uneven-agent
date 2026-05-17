import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const NodeStrategy: FixStrategy = {
  name: 'node',

  canHandle(error: ParsedError): boolean {
    return ['TypeError', 'ReferenceError', 'SyntaxError', 'Error'].includes(error.code) && 
           (error.file.endsWith('.js') || error.file.endsWith('.cjs') || error.file.endsWith('.mjs'))
  },

  suggest(error: ParsedError): FixSuggestion | null {
    switch (error.code) {
      case 'TypeError':
        if (error.message.includes('is not a function')) {
          return {
            error,
            explanation: `Node.js: Type error — ${error.message}`,
            suggestedFix: `Check if the variable is correctly initialized and is actually a function`,
            beforeCode: error.context.join('\n'),
            afterCode: `// Verify typeof object === 'function' before calling`,
            confidence: 0.65,
          }
        }
        if (error.message.includes('Cannot read properties of undefined') || error.message.includes('Cannot read properties of null')) {
          return {
            error,
            explanation: `Node.js: Cannot read property on null or undefined`,
            suggestedFix: `Add optional chaining (?.) or an explicit null check before accessing the property`,
            beforeCode: error.context.join('\n'),
            afterCode: `// Use optional chaining: obj?.property`,
            confidence: 0.85,
          }
        }
        break
      case 'ReferenceError':
        return {
          error,
          explanation: `Node.js: Reference error — ${error.message}`,
          suggestedFix: `Ensure the variable is declared and in scope before it is accessed, or check for typos`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Ensure variable is imported or defined`,
          confidence: 0.75,
        }
      case 'SyntaxError':
        return {
          error,
          explanation: `Node.js: Syntax error — ${error.message}`,
          suggestedFix: `Check for missing brackets, quotes, or invalid syntax near line ${error.line}`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Review syntax near line ${error.line}`,
          confidence: 0.3,
        }
    }
    return null
  }
}

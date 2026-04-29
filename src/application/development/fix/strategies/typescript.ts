import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const TypeScriptStrategy: FixStrategy = {
  name: 'typescript',

  canHandle(error: ParsedError): boolean {
    return error.code.startsWith('TS') || error.file.endsWith('.ts') || error.file.endsWith('.tsx')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Missing Property (TS2339)
    if (error.code === 'TS2339') {
      const propMatch = error.message.match(/Property '(.+?)' does not exist/)
      if (propMatch) {
        return {
          error,
          explanation: `TypeScript: Property '${propMatch[1]}' is not defined on this type`,
          suggestedFix: `Add property to interface or check type definition`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add property or use type assertion`,
          confidence: 0.3,
        }
      }
    }

    // 2. Syntax — Missing Brace (TS1005)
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

    // 3. Type Mismatch in Argument (TS2345)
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
}

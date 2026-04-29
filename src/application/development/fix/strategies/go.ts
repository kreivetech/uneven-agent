import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const GoStrategy: FixStrategy = {
  name: 'go',

  canHandle(error: ParsedError): boolean {
    return error.code.startsWith('GO') || error.file.endsWith('.go')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    if (error.code === 'GO_UNDEF') {
      const undefinedMatch = error.message.match(/undefined:\s+(\S+)/)
      const unusedMatch   = error.message.match(/(\S+) declared (and|but) not used/)
      const importMatch   = error.message.match(/"(.+?)" imported and not used/)

      if (undefinedMatch) {
        return {
          error,
          explanation: `Go: '${undefinedMatch[1]}' is not defined in this scope`,
          suggestedFix: `Import the package or define '${undefinedMatch[1]}' before use`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add import or define: var ${undefinedMatch[1]} = ...`,
          confidence: 0.5,
        }
      }
      if (unusedMatch) {
        return {
          error,
          explanation: `Go: Variable '${unusedMatch[1]}' is declared but never used`,
          suggestedFix: `Remove the variable or use it (Go requires all declared variables to be used)`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Remove: ${unusedMatch[1]} declaration, or use _ assignment`,
          confidence: 0.9,
        }
      }
      if (importMatch) {
        return {
          error,
          explanation: `Go: Package '${importMatch[1]}' is imported but not used`,
          suggestedFix: `Remove the unused import`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Remove: import "${importMatch[1]}"`,
          confidence: 0.95,
        }
      }
    }

    if (error.code === 'GO_SYNTAX') {
      return {
        error,
        explanation: `Go: Syntax error — ${error.message}`,
        suggestedFix: `Check for missing brackets, braces, or semicolons near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Review syntax near line ${error.line}`,
        confidence: 0.6,
      }
    }

    if (error.code === 'GO_TYPE') {
      const typeMatch = error.message.match(/cannot use (.+?) \((?:variable of )?type (.+?)\) as (?:type )?(.+?)(?:\s|$)/)
      if (typeMatch) {
        return {
          error,
          explanation: `Go: Type mismatch — got ${typeMatch[2]}, expected ${typeMatch[3]}`,
          suggestedFix: `Convert '${typeMatch[1]}' to ${typeMatch[3]}, e.g. ${typeMatch[3]}(${typeMatch[1]})`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Use type conversion: ${typeMatch[3]}(${typeMatch[1]})`,
          confidence: 0.7,
        }
      }
    }

    return null
  }
}

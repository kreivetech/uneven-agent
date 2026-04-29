import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const PythonStrategy: FixStrategy = {
  name: 'python',

  canHandle(error: ParsedError): boolean {
    return ['SyntaxError', 'IndentationError', 'NameError', 'TypeError', 'ImportError'].includes(error.code) || 
           error.file.endsWith('.py')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    switch (error.code) {
      case 'SyntaxError':
        return {
          error,
          explanation: `Python: Syntax error — ${error.message}`,
          suggestedFix: `Check for missing colons, mismatched brackets, or indentation issues near line ${error.line}`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Review syntax near line ${error.line}`,
          confidence: 0.7,
        }
      case 'IndentationError':
        return {
          error,
          explanation: `Python: Indentation error — mismatched whitespace`,
          suggestedFix: `Ensure consistent use of 4 spaces for indentation`,
          beforeCode: error.context.join('\n'),
          afterCode: `    # Use 4 spaces for this block`,
          confidence: 0.85,
        }
      case 'NameError': {
        const nameMatch = error.message.match(/name ['"](\w+)['"] is not defined/)
        return {
          error,
          explanation: `Python: Variable '${nameMatch?.[1] ?? 'x'}' is not defined`,
          suggestedFix: `Initialize the variable or check for typos`,
          beforeCode: error.context.join('\n'),
          afterCode: `${nameMatch?.[1] ?? 'x'} = None`,
          confidence: 0.6,
        }
      }
    }
    return null
  }
}

import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const LinterStrategy: FixStrategy = {
  name: 'linter',

  canHandle(error: ParsedError): boolean {
    return error.type === 'linter' || error.message.match(/unused|not used|line.*too long/i) !== null
  },

  suggest(error: ParsedError): FixSuggestion | null {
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
}

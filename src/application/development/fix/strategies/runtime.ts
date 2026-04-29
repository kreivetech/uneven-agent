import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const RuntimeStrategy: FixStrategy = {
  name: 'runtime',

  canHandle(error: ParsedError): boolean {
    return error.type === 'runtime' || error.message.match(/null|undefined|NoneType|index.*out.*of.*bounds|IndexError/i) !== null
  },

  suggest(error: ParsedError): FixSuggestion | null {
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
}

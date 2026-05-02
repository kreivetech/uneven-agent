import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const RubyStrategy: FixStrategy = {
  name: 'ruby',

  canHandle(error: ParsedError): boolean {
    return ['NameError', 'NoMethodError', 'SyntaxError', 'LoadError', 'TypeError'].includes(error.code) || 
           error.file.endsWith('.rb')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    switch (error.code) {
      case 'NameError': {
        const nameMatch = error.message.match(/undefined local variable or method [`'](\w+)['`]/)
        return {
          error,
          explanation: `Ruby: '${nameMatch?.[1] ?? 'identifier'}' is not defined in this scope`,
          suggestedFix: `Define the variable or method before using it, or check for typos`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Define: ${nameMatch?.[1] ?? 'x'} = nil`,
          confidence: 0.6,
        }
      }
      case 'NoMethodError': {
        const methodMatch = error.message.match(/undefined method [`'](\w+)['`] for (.+)/)
        if (methodMatch) {
          const isNil = methodMatch[2].includes('nil')
          return {
            error,
            explanation: `Ruby: Method '${methodMatch[1]}' does not exist on ${methodMatch[2]}`,
            suggestedFix: isNil
              ? `Add nil guard before calling '${methodMatch[1]}': use &. safe navigation or check for nil`
              : `Check method spelling or ensure object has method '${methodMatch[1]}'`,
            beforeCode: error.context.join('\n'),
            afterCode: isNil
              ? `# Use safe navigation: obj&.${methodMatch[1]}`
              : `# Check: object.respond_to?(:${methodMatch[1]})`,
            confidence: isNil ? 0.85 : 0.5,
          }
        }
        break
      }
      case 'SyntaxError':
        return {
          error,
          explanation: `Ruby: Syntax error — ${error.message}`,
          suggestedFix: `Check for missing end keywords, mismatched brackets, or unclosed strings near line ${error.line}`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Review syntax near line ${error.line}`,
          confidence: 0.65,
        }
      case 'LoadError': {
        const libMatch = error.message.match(/cannot load such file -- (.+)/)
        return {
          error,
          explanation: `Ruby: Cannot load '${libMatch?.[1] ?? 'library'}' — gem missing or wrong path`,
          suggestedFix: `Run 'gem install ${libMatch?.[1]?.split('/')[0] ?? 'gem-name'}' or add to Gemfile`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Add to Gemfile: gem '${libMatch?.[1]?.split('/')[0] ?? 'gem-name'}'`,
          confidence: 0.8,
        }
      }
      case 'TypeError':
        return {
          error,
          explanation: `Ruby: Type error — ${error.message}`,
          suggestedFix: `Check object types match expected types before the operation`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Check: obj.is_a?(ExpectedClass)`,
          confidence: 0.5,
        }
    }
    return null
  }
}

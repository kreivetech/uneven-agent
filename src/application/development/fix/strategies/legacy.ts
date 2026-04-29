import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const LegacyStrategy: FixStrategy = {
  name: 'legacy',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ['cbl', 'cob', 'asm', 's', 'nasm'].includes(ext || '') || 
           error.code === 'COBOL_ERR' || error.code === 'ASM_ERR'
  },

  suggest(error: ParsedError): FixSuggestion | null {
    const ext = error.file.split('.').pop()?.toLowerCase()

    if (ext === 'cbl' || ext === 'cob' || error.code === 'COBOL_ERR') {
      return {
        error,
        explanation: `COBOL: Syntax error near line ${error.line}`,
        suggestedFix: `Check for missing periods (.), correct division/section headers, or invalid picture clauses`,
        beforeCode: error.context.join('\n'),
        afterCode: `      * Ensure valid COBOL syntax and area margins`,
        confidence: 0.5,
      }
    }

    if (['asm', 's', 'nasm'].includes(ext || '') || error.code === 'ASM_ERR') {
      return {
        error,
        explanation: `Assembly: Undefined symbol or label`,
        suggestedFix: `Ensure the label or variable is defined in the data/bss section or imported correctly`,
        beforeCode: error.context.join('\n'),
        afterCode: `; Define the label or variable`,
        confidence: 0.5,
      }
    }

    return null
  }
}

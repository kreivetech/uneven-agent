import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const COBOLStrategy: FixStrategy = {
  name: 'cobol',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ['cob', 'cbl', 'cpy'].includes(ext || '') || error.code === 'COBOL_SYNTAX'
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Missing Period error
    if (error.message.toLowerCase().includes('missing period') || error.message.toLowerCase().includes('expected period') || error.message.toLowerCase().includes('period expected')) {
      return {
        error,
        explanation: 'COBOL: Missing period (.) terminator',
        suggestedFix: `Add a period '.' at the end of the statement or paragraph near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `* Ensure instruction ends with a period .`,
        confidence: 0.3,
      }
    }

    // 2. Division structure error
    if (error.message.toLowerCase().includes('division') || error.message.toLowerCase().includes('section')) {
      return {
        error,
        explanation: 'COBOL: Invalid Division or Section declaration or sequence',
        suggestedFix: 'Verify the sequence: IDENTIFICATION DIVISION, ENVIRONMENT DIVISION, DATA DIVISION, PROCEDURE DIVISION',
        beforeCode: error.context.join('\n'),
        afterCode: `* Verify standard division structure`,
        confidence: 0.3,
      }
    }

    // 3. Columns Alignment / Margin error (Area A / Area B)
    if (error.message.toLowerCase().includes('margin') || error.message.toLowerCase().includes('column') || error.message.toLowerCase().includes('area a') || error.message.toLowerCase().includes('area b')) {
      return {
        error,
        explanation: 'COBOL: Area A/B Margin alignment error',
        suggestedFix: 'Ensure Area A declarations (columns 8-11) and Area B statements (columns 12-72) follow COBOL fixed-format rules',
        beforeCode: error.context.join('\n'),
        afterCode: `* Adjust spacing to align with COBOL fixed layout margins`,
        confidence: 0.3,
      }
    }

    // 4. Generic COBOL compile error
    return {
      error,
      explanation: `COBOL: Compilation error — ${error.message}`,
      suggestedFix: `Review COBOL statements near line ${error.line}`,
      beforeCode: error.context.join('\n'),
      afterCode: `* Review COBOL syntax near line ${error.line}`,
      confidence: 0.3,
    }
  }
}

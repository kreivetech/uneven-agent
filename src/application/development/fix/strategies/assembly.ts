import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const AssemblyStrategy: FixStrategy = {
  name: 'assembly',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ['asm', 's'].includes(ext || '') || error.code === 'ASM_SYNTAX'
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Mismatched operand size
    if (error.message.toLowerCase().includes('size') || error.message.toLowerCase().includes('mismatch') || error.message.toLowerCase().includes('operand type')) {
      return {
        error,
        explanation: 'Assembly: Instruction operand size mismatch',
        suggestedFix: 'Ensure register size (e.g., RAX vs EAX vs AX vs AL) matches the memory pointer or source operand size',
        beforeCode: error.context.join('\n'),
        afterCode: `; Verify operand sizes match`,
        confidence: 0.3,
      }
    }

    // 2. Invalid register
    if (error.message.toLowerCase().includes('register') || error.message.toLowerCase().includes('invalid operand')) {
      return {
        error,
        explanation: 'Assembly: Invalid register name or addressing mode',
        suggestedFix: 'Check for typos in register names or verify the addressing mode is supported by the target architecture',
        beforeCode: error.context.join('\n'),
        afterCode: `; Check register naming or addressing mode`,
        confidence: 0.3,
      }
    }

    // 3. Missing or undefined label/symbol
    if (error.message.toLowerCase().includes('undefined symbol') || error.message.toLowerCase().includes('label') || error.message.toLowerCase().includes('not declared')) {
      return {
        error,
        explanation: 'Assembly: Undefined symbol or label reference',
        suggestedFix: 'Verify the label is declared in the current file or exported/imported via global/extern directives',
        beforeCode: error.context.join('\n'),
        afterCode: `; Ensure label is defined or declared extern`,
        confidence: 0.3,
      }
    }

    // 4. Generic Assembly compile error
    return {
      error,
      explanation: `Assembly: Syntax or assembly error — ${error.message}`,
      suggestedFix: `Check assembly instructions and alignment near line ${error.line}`,
      beforeCode: error.context.join('\n'),
      afterCode: `; Review assembly syntax near line ${error.line}`,
      confidence: 0.3,
    }
  }
}

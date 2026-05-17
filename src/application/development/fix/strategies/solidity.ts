import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const SolidityStrategy: FixStrategy = {
  name: 'solidity',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    return ext === 'sol' || error.code === 'SOLIDITY_ERR' || error.message.includes('solc')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Missing SPDX License Identifier
    if (error.message.includes('SPDX license identifier') || error.message.includes('SPDX-License-Identifier')) {
      return {
        error,
        explanation: 'Solidity: SPDX license identifier is missing at the beginning of the source file.',
        suggestedFix: 'Add the "// SPDX-License-Identifier: MIT" comment on line 1 of the file',
        beforeCode: error.context.join('\n'),
        afterCode: `// SPDX-License-Identifier: MIT\n${error.context.join('\n')}`,
        confidence: 0.95,
      }
    }

    // 2. Missing Visibility Specifier (Solidity 0.8+ requires explicit visibility)
    if (
      error.message.includes('No visibility specified') || 
      error.message.includes('Visibility must be') ||
      error.message.includes('visibility')
    ) {
      return {
        error,
        explanation: 'Solidity: State variable or function is missing explicit visibility specifier (public, internal, private, external).',
        suggestedFix: 'Add appropriate visibility specifier to the declaration signature',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// function myFunction() public {\n// }`,
        confidence: 0.85,
      }
    }

    // 3. State Mutability Warning (can be pure or view)
    if (error.message.includes('restricted to pure') || error.message.includes('restricted to view')) {
      const isPure = error.message.includes('pure')
      return {
        error,
        explanation: `Solidity: Function state mutability can be restricted to ${isPure ? 'pure' : 'view'}.`,
        suggestedFix: `Add the "${isPure ? 'pure' : 'view'}" keyword to the function signature`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// function myFunc() public ${isPure ? 'pure' : 'view'} {\n// }`,
        confidence: 0.85,
      }
    }

    return null
  }
}

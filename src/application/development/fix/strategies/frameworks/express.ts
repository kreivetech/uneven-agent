import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasNpmDependency } from './detector.js'

export const ExpressJSStrategy: FixStrategy = {
  name: 'express',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (!['js', 'ts'].includes(ext || '')) return false

    const projRoot = findProjectRoot(error.file)
    const isExpressProject = hasNpmDependency(projRoot, 'express')

    const hasExpressSignature = error.message.includes('Cannot set headers after they are sent') || 
                                 error.message.includes('HeadersAlreadySent') ||
                                 error.message.includes('req, res, next') ||
                                 error.message.toLowerCase().includes('express')

    return isExpressProject || hasExpressSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Headers already sent
    if (
      error.message.includes('Cannot set headers') ||
      error.message.includes('HeadersAlreadySent')
    ) {
      return {
        error,
        explanation: 'Express: Attempting to send headers/response after it has already been sent to the client.',
        suggestedFix: 'Ensure to "return" early after calling res.send(), res.json(), or res.redirect() to prevent subsequent executions.',
        beforeCode: error.context.join('\n'),
        afterCode: `return ${error.context.join('\n')}`,
        confidence: 0.85,
      }
    }

    // 2. Incorrect signature for error handling middleware
    if (
      error.message.includes('error middleware') ||
      (error.message.includes('next') && error.message.includes('signature') && error.message.includes('middleware'))
    ) {
      return {
        error,
        explanation: 'Express: Error handling middleware must declare exactly 4 parameters (err, req, res, next) to be registered correctly.',
        suggestedFix: 'Update the function signature to contain all 4 parameters.',
        beforeCode: error.context.join('\n'),
        afterCode: `(err: any, req: any, res: any, next: any) => {\n  ${error.context.join('\n')}\n}`,
        confidence: 0.90,
      }
    }

    return null
  }
}

import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot } from './detector.js'
import * as fs from 'fs'
import * as path from 'path'

export const GinStrategy: FixStrategy = {
  name: 'gin',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'go') return false

    const projRoot = findProjectRoot(error.file)
    const isGoProject = fs.existsSync(path.join(projRoot, 'go.mod'))

    const hasGinSignature = error.message.includes('gin') || 
                             error.message.includes('ShouldBindJSON') ||
                             error.message.includes('BindJSON') || 
                             error.message.includes('gin.Context')

    return isGoProject || hasGinSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. JSON Binding Pointer Mismatch (ShouldBindJSON requires pointer)
    if (
      (error.message.includes('ShouldBindJSON') || error.message.includes('BindJSON')) && 
      (error.message.includes('pointer') || error.message.includes('non-pointer') || error.message.includes('invalid argument'))
    ) {
      return {
        error,
        explanation: 'Go/Gin: JSON binding function (ShouldBindJSON/BindJSON) requires a pointer to write the parsed request body.',
        suggestedFix: 'Prepend an ampersand (&) to the struct argument in ShouldBindJSON to pass it by reference',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// var req MyRequestStruct\n// if err := c.ShouldBindJSON(&req); err != nil { }`,
        confidence: 0.85,
      }
    }

    // 2. Missing Context Parameter in Route Handler Signature
    if (
      error.message.includes('cannot use') && 
      error.message.includes('type func') && 
      error.message.includes('as type gin.HandlerFunc')
    ) {
      return {
        error,
        explanation: 'Go/Gin: Route handler function signature does not match gin.HandlerFunc.',
        suggestedFix: 'Ensure your route handler function signature accepts exactly one parameter: "c *gin.Context"',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// func MyHandler(c *gin.Context) {\n// }`,
        confidence: 0.85,
      }
    }

    return null
  }
}

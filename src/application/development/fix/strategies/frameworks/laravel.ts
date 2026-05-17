import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot } from './detector.js'
import * as fs from 'fs'
import * as path from 'path'

export const LaravelStrategy: FixStrategy = {
  name: 'laravel',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'php') return false

    const projRoot = findProjectRoot(error.file)
    const isLaravelProject = fs.existsSync(path.join(projRoot, 'artisan')) || 
                             fs.existsSync(path.join(projRoot, 'composer.json'))

    const hasLaravelSignature = error.message.includes('Laravel') || 
                                 error.message.includes('MassAssignmentException') ||
                                 error.message.includes('fillable') || 
                                 error.message.includes('CSRF')

    return isLaravelProject || hasLaravelSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Mass Assignment Protection
    if (
      error.message.includes('MassAssignmentException') ||
      (error.message.includes('Add') && error.message.includes('fillable') && error.message.includes('mass assignment'))
    ) {
      const fieldMatch = error.message.match(/Add\s+\[?([\w_]+)\]?\s+to/i)
      const fieldName = fieldMatch?.[1] ?? 'field_name'
      return {
        error,
        explanation: `Laravel: Mass assignment protection blocks inserting '${fieldName}' directly into the model database entry.`,
        suggestedFix: `Add '${fieldName}' to the $fillable array (or specify $guarded) in your Model class`,
        beforeCode: error.context.join('\n'),
        afterCode: `// In your Model class:\nprotected $fillable = [\n    '${fieldName}',\n];`,
        confidence: 0.9,
      }
    }

    // 2. CSRF Token Mismatch
    if (error.message.includes('TokenMismatchException') || error.message.includes('CSRF token mismatch')) {
      return {
        error,
        explanation: 'Laravel: State-changing HTTP request (POST, PUT, DELETE) failed due to missing or invalid CSRF token.',
        suggestedFix: 'Add the @csrf directive inside your blade form, or pass the X-CSRF-TOKEN header in AJAX requests',
        beforeCode: error.context.join('\n'),
        afterCode: `<form method="POST" action="...">\n    @csrf\n    ...`,
        confidence: 0.85,
      }
    }

    return null
  }
}

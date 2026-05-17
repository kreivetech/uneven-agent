import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot } from './detector.js'
import * as fs from 'fs'
import * as path from 'path'

export const RailsStrategy: FixStrategy = {
  name: 'rails',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'rb') return false

    const projRoot = findProjectRoot(error.file)
    const isRailsProject = fs.existsSync(path.join(projRoot, 'Gemfile')) || 
                           fs.existsSync(path.join(projRoot, 'config', 'application.rb'))

    const hasRailsSignature = error.message.includes('Rails') || 
                               error.message.includes('ActionController') ||
                               error.message.includes('ActiveRecord') || 
                               error.message.includes('ParameterMissing')

    return isRailsProject || hasRailsSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. ParameterMissing (Strong Parameters)
    if (
      error.message.includes('ParameterMissing') || 
      (error.message.includes('param is missing or the value is empty') && error.message.includes('ActionController'))
    ) {
      const paramMatch = error.message.match(/missing\s+or\s+the\s+value\s+is\s+empty:\s+(\w+)/i) || 
                         error.message.match(/key\s+not\s+found:\s+["':]?(\w+)/i)
      const paramName = paramMatch?.[1] ?? 'model_name'
      return {
        error,
        explanation: `Ruby on Rails: Strong Parameters check failed because the expected root payload key '${paramName}' is missing.`,
        suggestedFix: `Ensure your request payload wraps the input under a '${paramName}' JSON key, or modify controller to permit flat parameters`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Controller Example:\n# params.require(:${paramName}).permit(:field1, :field2)`,
        confidence: 0.85,
      }
    }

    // 2. ActiveRecord::RecordNotFound
    if (error.message.includes('RecordNotFound') || error.message.includes("Couldn't find")) {
      return {
        error,
        explanation: 'Ruby on Rails: Querying database with find() failed to locate the record, raising a 404 exception.',
        suggestedFix: 'Use find_by() which returns nil instead of throwing an exception, or rescue RecordNotFound in controller',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// @user = User.find_by(id: params[:id])`,
        confidence: 0.4,
      }
    }

    return null
  }
}

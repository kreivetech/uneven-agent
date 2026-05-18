import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasPythonDependency } from './detector.js'

export const DjangoStrategy: FixStrategy = {
  name: 'django',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'py') return false

    const projRoot = findProjectRoot(error.file)
    const isDjangoProject = hasPythonDependency(projRoot, 'django')

    const hasDjangoSignature = error.message.includes('NoReverseMatch') || 
                                error.message.includes('Reverse for') || 
                                error.message.includes('csrf') ||
                                error.message.includes('CSRF') ||
                                error.message.toLowerCase().includes('django')

    return isDjangoProject || hasDjangoSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Reverse matching pattern missing / incorrect argument count
    if (
      error.message.includes('NoReverseMatch') ||
      error.message.includes('Reverse for')
    ) {
      const matchRoute = error.message.match(/Reverse for\s+['"]?([\w\-:]+)['"]?\s+/)
      const routeName = matchRoute?.[1] ?? 'url_name'
      return {
        error,
        explanation: `Django: Reverse URL matching failed for route '${routeName}'.`,
        suggestedFix: `Check path name inside your urls.py and confirm the URL parameters are passed correctly.`,
        beforeCode: error.context.join('\n'),
        afterCode: `reverse('${routeName}', args=[id])`,
        confidence: 0.80,
      }
    }

    // 2. CSRF token missing / decorator issue
    if (
      error.message.includes('csrf') ||
      error.message.includes('CSRF')
    ) {
      return {
        error,
        explanation: 'Django: CSRF verification failed or CSRF token is missing in the request.',
        suggestedFix: 'Add the @csrf_exempt decorator (for API views) or ensure {% csrf_token %} is placed inside HTML forms.',
        beforeCode: error.context.join('\n'),
        afterCode: `@csrf_exempt\n${error.context.join('\n')}`,
        confidence: 0.85,
      }
    }

    return null
  }
}

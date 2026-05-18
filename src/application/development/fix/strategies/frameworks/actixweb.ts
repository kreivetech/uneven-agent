import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasCargoDependency } from './detector.js'

export const ActixWebStrategy: FixStrategy = {
  name: 'actixweb',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'rs') return false

    const projRoot = findProjectRoot(error.file)
    const isActixProject = hasCargoDependency(projRoot, 'actix-web')

    const hasActixSignature = error.message.includes('Responder') || 
                               error.message.includes('web::Path') || 
                               error.message.includes('web::Json') ||
                               error.message.toLowerCase().includes('actix')

    return isActixProject || hasActixSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Responder Trait Bounds not satisfied
    if (
      error.message.includes('Responder') &&
      (error.message.includes('not implemented') || error.message.includes('not satisfied'))
    ) {
      return {
        error,
        explanation: 'Actix-web: Handler function must return a type implementing the Responder trait.',
        suggestedFix: 'Wrap the return value in web::Json(data), return HttpResponse, or return impl Responder',
        beforeCode: error.context.join('\n'),
        afterCode: `impl Responder {\n  HttpResponse::Ok().json(${error.context.join('\n')})\n}`,
        confidence: 0.80,
      }
    }

    // 2. Extractor signature mismatches
    if (
      error.message.includes('Extractor') ||
      (error.message.includes('Path') && error.message.includes('extractor')) ||
      (error.message.includes('Json') && error.message.includes('extractor'))
    ) {
      return {
        error,
        explanation: 'Actix-web: Route path/body arguments must be wrapped in matching web::Path<T> or web::Json<T> extractors.',
        suggestedFix: 'Wrap the parameter type with web::Path or web::Json in the route handler signature.',
        beforeCode: error.context.join('\n'),
        afterCode: `web::Path(${error.context.join('\n')})`,
        confidence: 0.80,
      }
    }

    return null
  }
}

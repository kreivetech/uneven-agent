import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot } from './detector.js'
import * as fs from 'fs'
import * as path from 'path'

export const AxumStrategy: FixStrategy = {
  name: 'axum',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'rs') return false

    const projRoot = findProjectRoot(error.file)
    const isRustProject = fs.existsSync(path.join(projRoot, 'Cargo.toml'))

    const hasAxumSignature = error.message.includes('axum') || 
                              error.message.includes('Extractor') ||
                              error.message.includes('FromRequest') || 
                              error.message.includes('Handler')

    return isRustProject || hasAxumSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Axum Extractor Order Constraint (State or other extractors after Body extractor)
    if (
      error.message.includes('cannot be used after') || 
      (error.message.includes('axum') && error.message.includes('extractor') && error.message.includes('order'))
    ) {
      return {
        error,
        explanation: 'Rust/Axum: State or request extractors are declared in the incorrect order. Extractor consuming the request body must be last.',
        suggestedFix: 'Reorder function arguments so that the State extractor or paths/queries come before JSON/Form body extractors',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// async fn handler(\n//     State(state): State<AppState>,\n//     Json(payload): Json<MyPayload>,\n// ) -> impl IntoResponse {}`,
        confidence: 0.85,
      }
    }

    // 2. Missing Send/Sync Bounds (Compile-time Thread Safety issue in Async Route Futures)
    if (
      error.message.includes('the trait bound') && 
      (error.message.includes('Send') || error.message.includes('Sync')) &&
      error.message.includes('axum')
    ) {
      return {
        error,
        explanation: 'Rust/Axum: Route handler future is not Thread Safe (missing Send/Sync trait bounds), likely due to holding a non-Send type like MutexGuard across an await point.',
        suggestedFix: 'Ensure all variables held across await points are Thread Safe, or drop non-Send guards explicitly before calling await',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// {\n//     let _guard = mutex.lock().unwrap();\n// }\n// do_async_work().await; // drop guard before await`,
        confidence: 0.4,
      }
    }

    return null
  }
}

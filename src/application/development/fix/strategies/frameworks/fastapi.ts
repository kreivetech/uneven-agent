import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasPythonDependency } from './detector.js'

export const FastAPIStrategy: FixStrategy = {
  name: 'fastapi',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'py') return false

    // Traverse upwards to find sub-project root and check if 'fastapi' is a dependency
    const projRoot = findProjectRoot(error.file)
    const isFastAPIProject = hasPythonDependency(projRoot, 'fastapi')

    // Or check if the error is explicitly fastapi or pydantic related
    const hasFastAPISignature = error.message.includes('fastapi') || 
                                error.message.includes('Pydantic') || 
                                error.message.includes('ValidationError') ||
                                error.message.includes('Path parameter')

    return isFastAPIProject || hasFastAPISignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Path parameter mismatch
    if (
      error.message.includes('Path parameter') && 
      (error.message.includes('not defined') || error.message.includes('missing'))
    ) {
      const paramMatch = error.message.match(/parameter\s+['"]?(\w+)['"]?\s+/)
      return {
        error,
        explanation: `FastAPI: Route parameter '${paramMatch?.[1] ?? 'param'}' defined in route decorator is missing from the function signature.`,
        suggestedFix: `Add '${paramMatch?.[1] ?? 'param'}' to your route handler function arguments`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n@app.get("/items/{item_id}")\ndef read_item(item_id: int):`,
        confidence: 0.85,
      }
    }

    // 2. Missing async/await in path operation calling async code
    if (
      error.message.includes('coroutine') && 
      (error.message.includes('was never awaited') || error.message.includes('await'))
    ) {
      return {
        error,
        explanation: 'FastAPI: A coroutine was never awaited inside the route handler.',
        suggestedFix: 'Ensure you await the coroutine function or mark the route function as async def',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\nasync def read_data():\n    data = await db.fetch_all()`,
        confidence: 0.4, // Let LLM apply precision changes
      }
    }

    return null
  }
}

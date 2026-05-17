import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasNpmDependency } from './detector.js'

export const NextJSStrategy: FixStrategy = {
  name: 'nextjs',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (!['js', 'jsx', 'ts', 'tsx'].includes(ext || '')) return false

    // Traverse upwards to find sub-project root and check if 'next' is a dependency
    const projRoot = findProjectRoot(error.file)
    const isNextProject = hasNpmDependency(projRoot, 'next')

    // Or check if the error is explicitly nextjs related
    const hasNextSignature = error.message.includes('Next.js') || 
                             error.message.includes('next/router') || 
                             error.message.includes('next/navigation') ||
                             (error.message.includes('useState') && error.message.includes('Server Component')) ||
                             (error.message.includes('useState') && error.message.includes('Client Component')) ||
                             (error.message.includes('params') && error.message.includes('Promise'))

    return isNextProject || hasNextSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. React Hook used in Server Component (requires "use client")
    if (
      (error.message.includes('useState') || error.message.includes('useEffect') || error.message.includes('useContext')) &&
      (error.message.includes('Server Component') || error.message.includes('only works in a Client Component') || error.message.includes('client-only'))
    ) {
      return {
        error,
        explanation: 'Next.js: React hooks can only be used in Client Components. Add the "use client" directive.',
        suggestedFix: 'Add the "use client" directive at the very top of the file',
        beforeCode: error.context.join('\n'),
        afterCode: `"use client";\n\n${error.context.join('\n')}`,
        confidence: 0.95,
      }
    }

    // 2. Next.js 15: Page params or searchParams must be awaited (TS/JS error)
    if (
      error.message.includes('params') && 
      (error.message.includes('should be awaited') || error.message.includes('property does not exist on type Promise') || error.message.includes('Promise'))
    ) {
      return {
        error,
        explanation: 'Next.js 15: Page route parameters (params or searchParams) are now Promises and must be awaited.',
        suggestedFix: 'Make the page/layout function async and await params before destructuring or reading properties',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\nasync function Page({ params }: { params: Promise<any> }) {\n  const resolvedParams = await params;\n}`,
        confidence: 0.4, // Lower confidence to let LLM fallback rewrite the signature precisely
      }
    }

    return null
  }
}

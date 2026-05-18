import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasNpmDependency } from './detector.js'

export const NuxtJSStrategy: FixStrategy = {
  name: 'nuxt',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (!['vue', 'js', 'jsx', 'ts', 'tsx'].includes(ext || '')) return false

    const projRoot = findProjectRoot(error.file)
    const isNuxtProject = hasNpmDependency(projRoot, 'nuxt')

    const hasNuxtSignature = error.message.includes('useRuntimeConfig') || 
                             error.message.includes('useNuxtApp') || 
                             error.message.includes('Hydration node mismatch') ||
                             error.message.includes('definePageMeta') ||
                             error.message.includes('defineNuxtConfig') ||
                             error.message.includes('Text content did not match server-rendered HTML')

    return isNuxtProject || hasNuxtSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. SSR Hydration Mismatch
    if (
      error.message.includes('Hydration') ||
      error.message.includes('server-rendered HTML') ||
      (error.message.includes('window is not defined') && error.file.endsWith('.vue'))
    ) {
      return {
        error,
        explanation: 'Nuxt: SSR Hydration mismatch detected. Browser-only API or element rendered mismatch between server and client.',
        suggestedFix: 'Wrap the client-only block in a <ClientOnly> component or check for "process.client" before execution.',
        beforeCode: error.context.join('\n'),
        afterCode: `<ClientOnly>\n  ${error.context.join('\n')}\n</ClientOnly>`,
        confidence: 0.85,
      }
    }

    // 2. Auto-imports missing inside test/linter environment
    if (
      error.message.includes('cannot find name') &&
      (error.message.includes('useRuntimeConfig') || error.message.includes('useNuxtApp') || error.message.includes('useRoute') || error.message.includes('useRouter'))
    ) {
      const matchName = error.message.match(/name\s+['"]?(\w+)['"]?/)
      const compName = matchName?.[1] ?? 'useRuntimeConfig'
      return {
        error,
        explanation: `Nuxt: Auto-imported composable '${compName}' is not resolved in this context.`,
        suggestedFix: `Add an explicit import for '${compName}' from '#app' or '#imports'`,
        beforeCode: error.context.join('\n'),
        afterCode: `import { ${compName} } from '#app'\n\n${error.context.join('\n')}`,
        confidence: 0.85,
      }
    }

    return null
  }
}

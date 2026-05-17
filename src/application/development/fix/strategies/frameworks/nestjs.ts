import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot, hasNpmDependency } from './detector.js'

export const NestJSStrategy: FixStrategy = {
  name: 'nestjs',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (!['js', 'ts'].includes(ext || '')) return false

    // Traverse upwards to find sub-project root and check if '@nestjs/core' is a dependency
    const projRoot = findProjectRoot(error.file)
    const isNestProject = hasNpmDependency(projRoot, '@nestjs/core') || hasNpmDependency(projRoot, '@nestjs/common')

    // Or check if the error is explicitly nestjs related
    const hasNestSignature = error.message.includes('Nest cannot resolve dependency') || 
                             error.message.includes('Circular dependency') || 
                             error.message.includes('NestJS') ||
                             error.message.includes('Injectable') ||
                             error.message.includes('Nest')

    return isNestProject || hasNestSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. Circular dependency
    if (
      error.message.includes('Circular dependency') ||
      (error.message.includes('Nest cannot resolve dependency') && error.message.includes('circular'))
    ) {
      return {
        error,
        explanation: 'NestJS: Circular dependency detected in the injection tree.',
        suggestedFix: 'Use forwardRef() in module imports or constructor injections (@Inject(forwardRef(() => Service)))',
        beforeCode: error.context.join('\n'),
        afterCode: `// Example:\n// @Inject(forwardRef(() => MyService)) private readonly myService: MyService`,
        confidence: 0.85,
      }
    }

    // 2. Missing @Injectable()
    if (
      error.message.includes('is not a valid provider') ||
      error.message.includes('must be decorated with @Injectable()') ||
      error.message.includes('Injectable')
    ) {
      return {
        error,
        explanation: 'NestJS: Provider class is not decorated with @Injectable().',
        suggestedFix: 'Add the @Injectable() decorator from "@nestjs/common" above the class definition',
        beforeCode: error.context.join('\n'),
        afterCode: `@Injectable()\nexport class MyService {}`,
        confidence: 0.85,
      }
    }

    return null
  }
}

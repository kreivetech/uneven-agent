import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../../interfaces/index.js'
import { findProjectRoot } from './detector.js'
import * as fs from 'fs'
import * as path from 'path'

export const SpringBootStrategy: FixStrategy = {
  name: 'springboot',

  canHandle(error: ParsedError): boolean {
    const ext = error.file.split('.').pop()?.toLowerCase()
    if (ext !== 'java' && ext !== 'kt') return false

    const projRoot = findProjectRoot(error.file)
    const isSpringProject = fs.existsSync(path.join(projRoot, 'pom.xml')) || 
                            fs.existsSync(path.join(projRoot, 'build.gradle')) ||
                            fs.existsSync(path.join(projRoot, 'gradlew'))

    const hasSpringSignature = error.message.includes('Spring') || 
                               error.message.includes('NoSuchBeanDefinitionException') ||
                               error.message.includes('CircularDependencyException') ||
                               error.message.includes('UnsatisfiedDependencyException') ||
                               error.message.includes('Autowired')

    return isSpringProject || hasSpringSignature
  },

  suggest(error: ParsedError): FixSuggestion | null {
    // 1. NoSuchBeanDefinitionException (Autowired/Inject bean missing stereotype annotation)
    if (
      error.message.includes('NoSuchBeanDefinitionException') ||
      (error.message.includes('UnsatisfiedDependencyException') && error.message.includes('NoSuchBeanDefinition'))
    ) {
      const beanMatch = error.message.match(/for\s+bean\s+['"]?(\w+)['"]?/i)
      const beanName = beanMatch?.[1] ?? 'MyService'
      return {
        error,
        explanation: `Spring Boot: Dependency injection failed because the target bean '${beanName}' is not registered in the Application Context.`,
        suggestedFix: `Add a stereotype annotation (@Service, @Component, @Repository, or @RestController) above the class definition of '${beanName}'`,
        beforeCode: error.context.join('\n'),
        afterCode: `@Service\npublic class ${beanName} {\n}`,
        confidence: 0.85,
      }
    }

    // 2. Circular Dependency / Unsatisfied Dependency due to cycles
    if (
      error.message.includes('CircularDependencyException') || 
      (error.message.includes('BeanCurrentlyInCreationException') && error.message.includes('circular'))
    ) {
      return {
        error,
        explanation: 'Spring Boot: Mutual circular dependency injection detected between beans in the application context.',
        suggestedFix: 'Use the @Lazy annotation on one of the autowired constructors/fields to break the cycle, or refactor dependency tree',
        beforeCode: error.context.join('\n'),
        afterCode: `@Autowired\npublic MyConstructor(@Lazy ServiceB serviceB) {\n    this.serviceB = serviceB;\n}`,
        confidence: 0.85,
      }
    }

    return null
  }
}

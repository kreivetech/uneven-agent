import type { FixStrategy, FixSuggestion, ParsedError } from '../../../../interfaces/index.js'

export const JavaStrategy: FixStrategy = {
  name: 'java',

  canHandle(error: ParsedError): boolean {
    return error.code.startsWith('JAVA') || 
           ['NullPointerException', 'ArrayIndexOutOfBoundsException', 'ClassNotFoundException'].includes(error.code) ||
           error.file.endsWith('.java')
  },

  suggest(error: ParsedError): FixSuggestion | null {
    switch (error.code) {
      case 'JAVA_UNDEF': {
        const symMatch = error.message.match(/symbol:\s+(?:class|method|variable)\s+(\S+)/)
        return {
          error,
          explanation: `Java: Cannot find symbol '${symMatch?.[1] ?? 'unknown'}'`,
          suggestedFix: `Check imports, spelling, and ensure the symbol is in scope`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add import or fix spelling of '${symMatch?.[1] ?? 'symbol'}'`,
          confidence: 0.55,
        }
      }
      case 'JAVA_SYNTAX':
        return {
          error,
          explanation: `Java: Syntax error — ${error.message}`,
          suggestedFix: `Check for missing semicolons, parentheses, or braces near line ${error.line}`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Review syntax near line ${error.line}`,
          confidence: 0.7,
        }
      case 'JAVA_TYPE': {
        const typeMatch = error.message.match(/(?:incompatible types|cannot be converted).*?:\s*(.+)/)
        return {
          error,
          explanation: `Java: Type incompatibility — ${typeMatch?.[1] ?? error.message}`,
          suggestedFix: `Add explicit cast or change the variable type to match`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Use explicit cast or change declared type`,
          confidence: 0.6,
        }
      }
      case 'JAVA_RETURN':
        return {
          error,
          explanation: `Java: Missing return statement`,
          suggestedFix: `Add a return statement covering all code paths`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add: return <value>; at end of method`,
          confidence: 0.85,
        }
      case 'NullPointerException':
        return {
          error,
          explanation: `Java: NullPointerException — accessing a method or field on a null reference`,
          suggestedFix: `Add null check before dereferencing the object`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add: if (obj != null) { ... } or use Optional<T>`,
          confidence: 0.75,
        }
      case 'ArrayIndexOutOfBoundsException':
        return {
          error,
          explanation: `Java: Array index out of bounds`,
          suggestedFix: `Validate array index before access: check index < array.length`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add: if (i >= 0 && i < arr.length) { ... }`,
          confidence: 0.8,
        }
      case 'ClassNotFoundException':
        return {
          error,
          explanation: `Java: Class not found — missing from classpath`,
          suggestedFix: `Add the required JAR to classpath or check the fully-qualified class name`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add dependency to pom.xml / build.gradle`,
          confidence: 0.5,
        }
    }
    return null
  }
}

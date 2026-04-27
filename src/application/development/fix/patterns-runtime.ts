import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import type { FixSuggestion } from './context.js'

export function suggestJavaFix(error: ParsedError): FixSuggestion | null {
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

export function suggestPHPFix(error: ParsedError): FixSuggestion | null {
  switch (error.code) {
    case 'PHP_UNDEF_FUNC': {
      const fnMatch = error.message.match(/Call to undefined function (.+?)\(/)
      return {
        error,
        explanation: `PHP: Function '${fnMatch?.[1] ?? 'unknown'}' is not defined`,
        suggestedFix: `Define the function, install the extension, or check the function name spelling`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Define: function ${fnMatch?.[1] ?? 'myFunc'}() { ... }`,
        confidence: 0.6,
      }
    }
    case 'PHP_UNDEF_CLASS': {
      const clsMatch = error.message.match(/Class ".+?" not found|Class '(.+?)' not found/)
      return {
        error,
        explanation: `PHP: Class not found — missing autoload or use statement`,
        suggestedFix: `Add use statement or ensure autoloader covers the class`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add: use Namespace\\${clsMatch?.[1] ?? 'ClassName'};`,
        confidence: 0.65,
      }
    }
    case 'PHP_SYNTAX':
      return {
        error,
        explanation: `PHP: Parse error — ${error.message}`,
        suggestedFix: `Check for missing semicolons, mismatched braces, or unclosed strings near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Review syntax near line ${error.line}`,
        confidence: 0.7,
      }
    case 'PHP_UNDEF_VAR': {
      const varMatch = error.message.match(/Undefined variable:?\s*\$?(\w+)/)
      return {
        error,
        explanation: `PHP: Variable $${varMatch?.[1] ?? 'x'} is used before being defined`,
        suggestedFix: `Initialize the variable before use, or check for typos in variable name`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add: $${varMatch?.[1] ?? 'x'} = null; before first use`,
        confidence: 0.85,
      }
    }
    case 'PHP_FATAL':
      return {
        error,
        explanation: `PHP: Fatal error — ${error.message}`,
        suggestedFix: `Inspect the error message and resolve the root cause`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Fix the underlying cause: ${error.message.slice(0, 60)}`,
        confidence: 0.3,
      }
  }
  return null
}

export function suggestRubyFix(error: ParsedError): FixSuggestion | null {
  switch (error.code) {
    case 'NameError': {
      const nameMatch = error.message.match(/undefined local variable or method [`'](\w+)['`]/)
      return {
        error,
        explanation: `Ruby: '${nameMatch?.[1] ?? 'identifier'}' is not defined in this scope`,
        suggestedFix: `Define the variable or method before using it, or check for typos`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Define: ${nameMatch?.[1] ?? 'x'} = nil`,
        confidence: 0.6,
      }
    }
    case 'NoMethodError': {
      const methodMatch = error.message.match(/undefined method [`'](\w+)['`] for (.+)/)
      if (methodMatch) {
        const isNil = methodMatch[2].includes('nil')
        return {
          error,
          explanation: `Ruby: Method '${methodMatch[1]}' does not exist on ${methodMatch[2]}`,
          suggestedFix: isNil
            ? `Add nil guard before calling '${methodMatch[1]}': use &. safe navigation or check for nil`
            : `Check method spelling or ensure object has method '${methodMatch[1]}'`,
          beforeCode: error.context.join('\n'),
          afterCode: isNil
            ? `# Use safe navigation: obj&.${methodMatch[1]}`
            : `# Check: object.respond_to?(:${methodMatch[1]})`,
          confidence: isNil ? 0.85 : 0.5,
        }
      }
      break
    }
    case 'SyntaxError':
      return {
        error,
        explanation: `Ruby: Syntax error — ${error.message}`,
        suggestedFix: `Check for missing end keywords, mismatched brackets, or unclosed strings near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Review syntax near line ${error.line}`,
        confidence: 0.65,
      }
    case 'LoadError': {
      const libMatch = error.message.match(/cannot load such file -- (.+)/)
      return {
        error,
        explanation: `Ruby: Cannot load '${libMatch?.[1] ?? 'library'}' — gem missing or wrong path`,
        suggestedFix: `Run 'gem install ${libMatch?.[1]?.split('/')[0] ?? 'gem-name'}' or add to Gemfile`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Add to Gemfile: gem '${libMatch?.[1]?.split('/')[0] ?? 'gem-name'}'`,
        confidence: 0.8,
      }
    }
    case 'TypeError':
      return {
        error,
        explanation: `Ruby: Type error — ${error.message}`,
        suggestedFix: `Check object types match expected types before the operation`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Check: obj.is_a?(ExpectedClass)`,
        confidence: 0.5,
      }
  }
  return null
}

export function suggestPythonFix(error: ParsedError): FixSuggestion | null {
  switch (error.code) {
    case 'SyntaxError':
      return {
        error,
        explanation: `Python: Syntax error — ${error.message}`,
        suggestedFix: `Check for missing colons, mismatched brackets, or indentation issues near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `# Review syntax near line ${error.line}`,
        confidence: 0.7,
      }
    case 'IndentationError':
      return {
        error,
        explanation: `Python: Indentation error — mismatched whitespace`,
        suggestedFix: `Ensure consistent use of 4 spaces for indentation`,
        beforeCode: error.context.join('\n'),
        afterCode: `    # Use 4 spaces for this block`,
        confidence: 0.85,
      }
    case 'NameError': {
      const nameMatch = error.message.match(/name ['"](\w+)['"] is not defined/)
      return {
        error,
        explanation: `Python: Variable '${nameMatch?.[1] ?? 'x'}' is not defined`,
        suggestedFix: `Initialize the variable or check for typos`,
        beforeCode: error.context.join('\n'),
        afterCode: `${nameMatch?.[1] ?? 'x'} = None`,
        confidence: 0.6,
      }
    }
  }
  return null
}

export function suggestNodeFix(error: ParsedError): FixSuggestion | null {
  switch (error.code) {
    case 'TypeError':
      if (error.message.includes('is not a function')) {
        return {
          error,
          explanation: `Node.js: Type error — ${error.message}`,
          suggestedFix: `Check if the variable is correctly initialized and is actually a function`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Verify typeof object === 'function' before calling`,
          confidence: 0.65,
        }
      }
      if (error.message.includes('Cannot read properties of undefined') || error.message.includes('Cannot read properties of null')) {
        return {
          error,
          explanation: `Node.js: Cannot read property on null or undefined`,
          suggestedFix: `Add optional chaining (?.) or an explicit null check before accessing the property`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Use optional chaining: obj?.property`,
          confidence: 0.85,
        }
      }
      break
    case 'ReferenceError':
      return {
        error,
        explanation: `Node.js: Reference error — ${error.message}`,
        suggestedFix: `Ensure the variable is declared and in scope before it is accessed, or check for typos`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Ensure variable is imported or defined`,
        confidence: 0.75,
      }
    case 'SyntaxError':
      return {
        error,
        explanation: `Node.js: Syntax error — ${error.message}`,
        suggestedFix: `Check for missing brackets, quotes, or invalid syntax near line ${error.line}`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Review syntax near line ${error.line}`,
        confidence: 0.7,
      }
  }
  return null
}

export function suggestRuntimeFix(error: ParsedError): FixSuggestion | null {
  if (['TypeError', 'ReferenceError', 'SyntaxError', 'Error'].includes(error.code) && (error.file.endsWith('.js') || error.file.endsWith('.ts') || error.file.endsWith('.jsx') || error.file.endsWith('.tsx'))) {
    const r = suggestNodeFix(error); if (r) return r
  }
  const isJava = error.code.startsWith('JAVA') ||
    ['NullPointerException', 'ArrayIndexOutOfBoundsException', 'ClassNotFoundException'].includes(error.code)
  if (isJava) { const r = suggestJavaFix(error); if (r) return r }
  if (error.code.startsWith('PHP')) { const r = suggestPHPFix(error); if (r) return r }
  if (['NameError','NoMethodError','SyntaxError','LoadError','TypeError'].includes(error.code) && error.file.endsWith('.rb')) {
    const r = suggestRubyFix(error); if (r) return r
  }
  if (['SyntaxError','IndentationError','NameError','TypeError','ImportError'].includes(error.code) && error.file.endsWith('.py')) {
    const r = suggestPythonFix(error); if (r) return r
  }

  if (error.message.match(/null|undefined|NoneType/i)) {
    return {
      error,
      explanation: 'Runtime: Accessing property on null/undefined value',
      suggestedFix: `Add null check or optional chaining`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Add: if (obj != null) { ... } or use obj?.property`,
      confidence: 0.7,
    }
  }

  if (error.message.match(/index.*out.*of.*bounds|IndexError/i)) {
    return {
      error,
      explanation: 'Runtime: Array index out of bounds',
      suggestedFix: `Add bounds check before accessing array`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Check: if (index >= 0 && index < arr.length) { ... }`,
      confidence: 0.8,
    }
  }

  return null
}

export function suggestLinterFix(error: ParsedError): FixSuggestion | null {
  if (error.message.match(/unused|not used/i)) {
    return {
      error,
      explanation: 'Linter: Variable is declared but not used',
      suggestedFix: `Remove variable or prefix with underscore if intentional`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Prefix with _: const _unused = ...;`,
      confidence: 0.9,
    }
  }

  if (error.message.match(/line.*too long/i)) {
    return {
      error,
      explanation: 'Linter: Line exceeds maximum length',
      suggestedFix: `Break line into multiple lines`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Split into multiple lines`,
      confidence: 0.7,
    }
  }

  return null
}

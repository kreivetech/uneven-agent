import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import type { FixSuggestion } from './context.js'

export function suggestTypeScriptFix(error: ParsedError): FixSuggestion | null {
  if (error.code === 'TS2339') {
    const propMatch = error.message.match(/Property '(.+?)' does not exist/)
    if (propMatch) {
      return {
        error,
        explanation: `TypeScript: Property '${propMatch[1]}' is not defined on this type`,
        suggestedFix: `Add property to interface or check type definition`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add property or use type assertion`,
        confidence: 0.3,
      }
    }
  }

  if (error.code === 'TS1005' && error.message.includes("'}' expected")) {
    return {
      error,
      explanation: 'TypeScript: Missing closing brace',
      suggestedFix: `Add closing brace } before line ${error.line}`,
      beforeCode: error.context.slice(0, 2).join('\n'),
      afterCode: `// Line ${error.line - 1}\n  }\n// Line ${error.line}`,
      confidence: 0.8,
    }
  }

  if (error.code === 'TS2345') {
    return {
      error,
      explanation: `TypeScript: Type mismatch in function argument`,
      suggestedFix: `Check argument type matches parameter type`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Convert argument to correct type`,
      confidence: 0.4,
    }
  }

  return null
}

export function suggestRustFix(error: ParsedError): FixSuggestion | null {
  if (error.code === 'E0425') {
    const varMatch = error.message.match(/cannot find value `(.+?)` in this scope/)
    if (varMatch) {
      return {
        error,
        explanation: `Rust: Variable '${varMatch[1]}' is not defined`,
        suggestedFix: `Define variable or import it from another module`,
        beforeCode: error.context.join('\n'),
        afterCode: `let ${varMatch[1]} = ...;`,
        confidence: 0.4,
      }
    }
  }

  if (error.code === 'E0277') {
    return {
      error,
      explanation: `Rust: Type does not implement required trait`,
      suggestedFix: `Add trait implementation or convert type`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Add trait impl or type conversion`,
      confidence: 0.3,
    }
  }

  return null
}

export function suggestGoFix(error: ParsedError): FixSuggestion | null {
  if (error.code === 'GO_UNDEF') {
    const undefinedMatch = error.message.match(/undefined:\s+(\S+)/)
    const unusedMatch   = error.message.match(/(\S+) declared (and|but) not used/)
    const importMatch   = error.message.match(/"(.+?)" imported and not used/)

    if (undefinedMatch) {
      return {
        error,
        explanation: `Go: '${undefinedMatch[1]}' is not defined in this scope`,
        suggestedFix: `Import the package or define '${undefinedMatch[1]}' before use`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Add import or define: var ${undefinedMatch[1]} = ...`,
        confidence: 0.5,
      }
    }
    if (unusedMatch) {
      return {
        error,
        explanation: `Go: Variable '${unusedMatch[1]}' is declared but never used`,
        suggestedFix: `Remove the variable or use it (Go requires all declared variables to be used)`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Remove: ${unusedMatch[1]} declaration, or use _ assignment`,
        confidence: 0.9,
      }
    }
    if (importMatch) {
      return {
        error,
        explanation: `Go: Package '${importMatch[1]}' is imported but not used`,
        suggestedFix: `Remove the unused import`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Remove: import "${importMatch[1]}"`,
        confidence: 0.95,
      }
    }
  }

  if (error.code === 'GO_SYNTAX') {
    return {
      error,
      explanation: `Go: Syntax error — ${error.message}`,
      suggestedFix: `Check for missing brackets, braces, or semicolons near line ${error.line}`,
      beforeCode: error.context.join('\n'),
      afterCode: `// Review syntax near line ${error.line}`,
      confidence: 0.6,
    }
  }

  if (error.code === 'GO_TYPE') {
    const typeMatch = error.message.match(/cannot use (.+?) \((?:variable of )?type (.+?)\) as (?:type )?(.+?)(?:\s|$)/)
    if (typeMatch) {
      return {
        error,
        explanation: `Go: Type mismatch — got ${typeMatch[2]}, expected ${typeMatch[3]}`,
        suggestedFix: `Convert '${typeMatch[1]}' to ${typeMatch[3]}, e.g. ${typeMatch[3]}(${typeMatch[1]})`,
        beforeCode: error.context.join('\n'),
        afterCode: `// Use type conversion: ${typeMatch[3]}(${typeMatch[1]})`,
        confidence: 0.7,
      }
    }
  }

  return null
}

export function suggestCobolFix(error: ParsedError): FixSuggestion | null {
  if (error.message.toLowerCase().includes('syntax error')) {
    return {
      error,
      explanation: `COBOL: Syntax error near line ${error.line}`,
      suggestedFix: `Check for missing periods (.), correct division/section headers, or invalid picture clauses`,
      beforeCode: error.context.join('\n'),
      afterCode: `      * Ensure valid COBOL syntax and area margins`,
      confidence: 0.5,
    }
  }
  return null
}

export function suggestAssemblyFix(error: ParsedError): FixSuggestion | null {
  if (error.message.toLowerCase().includes('undefined') || error.message.toLowerCase().includes('symbol')) {
    return {
      error,
      explanation: `Assembly: Undefined symbol or label`,
      suggestedFix: `Ensure the label or variable is defined in the data/bss section or imported correctly`,
      beforeCode: error.context.join('\n'),
      afterCode: `; Define the label or variable`,
      confidence: 0.5,
    }
  }
  return null
}

export function suggestSvelteFix(error: ParsedError): FixSuggestion | null {
  return {
    error,
    explanation: `Svelte: Error during compilation — ${error.message}`,
    suggestedFix: `Check Svelte specific syntax: unclosed {#if} blocks, invalid $: reactive statements, or unclosed HTML tags`,
    beforeCode: error.context.join('\n'),
    afterCode: `<!-- Fix Svelte template syntax -->`,
    confidence: 0.6,
  }
}

export function suggestVueFix(error: ParsedError): FixSuggestion | null {
  return {
    error,
    explanation: `Vue: Error during compilation — ${error.message}`,
    suggestedFix: `Check Vue specific syntax: unclosed <template> tags, invalid v-bind/v-on directives, or Setup script errors`,
    beforeCode: error.context.join('\n'),
    afterCode: `<!-- Fix Vue template syntax -->`,
    confidence: 0.6,
  }
}

export function suggestAstroFix(error: ParsedError): FixSuggestion | null {
  return {
    error,
    explanation: `Astro: Error during compilation — ${error.message}`,
    suggestedFix: `Check Astro specific syntax: unclosed frontmatter (---), invalid JSX within HTML, or missing component imports`,
    beforeCode: error.context.join('\n'),
    afterCode: `// Fix Astro component syntax`,
    confidence: 0.6,
  }
}

export function suggestReactFix(error: ParsedError): FixSuggestion | null {
  return {
    error,
    explanation: `React/JSX: Error during compilation — ${error.message}`,
    suggestedFix: `Check JSX specific syntax: unclosed tags, 'className' instead of 'class', or invalid inline styles`,
    beforeCode: error.context.join('\n'),
    afterCode: `{/* Fix JSX syntax */}`,
    confidence: 0.6,
  }
}

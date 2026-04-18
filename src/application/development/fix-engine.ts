/**
 * Fix engine for Uneven - Phase 3
 *
 * Generates and applies fixes for detected errors
 */

import { Logger } from '../../infrastructure/io/logger/index.js'
import { ParsedError, readCodeBlockFromFile } from '../../infrastructure/utils/error-parser.js'
import { SnapshotManager } from '../../domain/entities/snapshot.js'
import { GitManager } from '../../infrastructure/io/git-manager.js'
import { TestRunner, TestResult } from './test-runner.js'
import { KnowledgeRetriever, RetrievalContext } from '../orchestration/knowledge-retriever.js'
import { llmInfer, isNativeAvailable } from '../../infrastructure/adapters/bridge.js'
import { SafetyGuard } from '../../domain/services/safety-guard.js'

export interface FixSuggestion {
  error: ParsedError
  explanation: string
  suggestedFix: string
  beforeCode: string
  afterCode: string
  confidence: number // 0-1
  /** Set when this suggestion was grounded in KB retrieval */
  groundedInKB?: boolean
  /** KB sources used to produce this suggestion */
  kbSources?: string[]
}

export interface FixOptions {
  createBranch?: boolean    // default: true (when in git repo)
  commitFix?: boolean       // default: true (when in git repo)
  runTests?: boolean        // default: true (when framework detected)
  revertOnFailure?: boolean // default: true — revert fix if tests fail
  /** SHA-256 of the file at the time the error was detected.
   *  When provided, applyFix aborts if the file changed between detection
   *  and the write — prevents overwriting concurrent agent edits. */
  expectedChecksum?: string
}

/** Callbacks that forward write-lock operations to the SessionManager.
 *  Injected from the Engine so FixEngine stays decoupled from session state. */
export interface LockCallbacks {
  acquire: (name: string) => Promise<string>
  release: (lockId: string) => void
}

export interface FixApplyResult {
  applied: boolean
  snapshotId: string | null
  branch: string | null
  commitHash: string | null
  testResult: TestResult | null
  testValidated: boolean
  revertedDueToFailure: boolean
}

export class FixEngine {
  private logger: Logger
  private snapshots: SnapshotManager
  private git: GitManager
  private testRunner: TestRunner
  private retriever: KnowledgeRetriever | null
  private fixAttempts: Map<string, number> = new Map()
  private readonly MAX_RETRIES = 5
  private safetyGuard: SafetyGuard
  private lock: LockCallbacks | null

  constructor(logger: Logger, retriever?: KnowledgeRetriever, lock?: LockCallbacks) {
    this.logger = logger
    this.snapshots = new SnapshotManager()
    this.git = new GitManager(logger)
    this.testRunner = new TestRunner(logger)
    this.retriever = retriever ?? null
    this.safetyGuard = new SafetyGuard(this.logger)
    this.lock = lock ?? null
  }

  /**
   * Suggest fix for an error
   */
  async suggestFix(error: ParsedError): Promise<FixSuggestion | null> {
    this.logger.debug(`Fix: Analyzing error in ${error.file}:${error.line}`)

    // ── 1. Retrieval-Augmented Fix: search KB before pattern matching ─────────
    if (this.retriever) {
      try {
        const context = await this.retriever.retrieveForError(error)
        if (context.hasRelevantDocs) {
          const rafFix = await this.suggestRAFFix(error, context)
          if (rafFix) {
            // 🛡️ Safety Check: Sanitize suggestion
            rafFix.afterCode = this.safetyGuard.sanitizeResponse(rafFix.afterCode)
            rafFix.explanation = this.safetyGuard.sanitizeResponse(rafFix.explanation)
            
            this.logger.info(
              `Fix: RAF grounded fix (confidence=${rafFix.confidence.toFixed(2)}, ` +
              `sources=${context.sources.join(', ') || 'embedded'})`
            )
            return rafFix
          }
        }
      } catch (err) {
        // RAF failure must never block pattern-match fallback
        this.logger.warning(`Fix: RAF retrieval error — falling back to heuristics: ${err}`)
      }
    }

    // ── 2. Pattern-match heuristics (fallback) ────────────────────────────────
    let suggestion: FixSuggestion | null = null
    
    if (error.type === 'compiler') suggestion = this.suggestCompilerFix(error)
    else if (error.type === 'runtime')  suggestion = this.suggestRuntimeFix(error)
    else if (error.type === 'linter')   suggestion = this.suggestLinterFix(error)

    if (suggestion) {
      // 🛡️ Safety Check: Sanitize heuristic results
      suggestion.afterCode = this.safetyGuard.sanitizeResponse(suggestion.afterCode)
      suggestion.explanation = this.safetyGuard.sanitizeResponse(suggestion.explanation)
    }

    return suggestion
  }

  /**
   * Retrieval-Augmented Fix — uses KB context to produce a grounded suggestion.
   *
   * Confidence mapping:
   *  avgScore ≥ 0.85 → 0.92 (very strong KB match)
   *  avgScore ≥ 0.70 → 0.78 (good KB match)
   *  avgScore ≥ 0.60 → 0.65 (moderate KB match)
   *
   * The LLM prompt explicitly instructs the model to use ONLY the provided
   * context and to refuse speculation — this is the hallucination fence.
   */
  private async suggestRAFFix(
    error: ParsedError,
    context: RetrievalContext
  ): Promise<FixSuggestion | null> {
    // Determine confidence from retrieval score before calling LLM
    const score = context.avgScore
    const confidence = score >= 0.85 ? 0.92 : score >= 0.70 ? 0.78 : 0.65

    // Format context chunks — cap total size to avoid prompt overflow
    const contextBlock = context.chunks
      .slice(0, 5)
      .map((c, i) => {
        const src = c.source !== 'unknown' ? ` [source: ${c.source}, score: ${c.score.toFixed(3)}]` : ''
        return `--- Context ${i + 1}${src} ---\n${c.content.slice(0, 600)}`
      })
      .join('\n\n')

    // Prefer real code block from disk over the 2-line terminal context
    let codeContextLines = error.context
    let contextStartLine = Math.max(1, error.line - error.context.length)

    if (error.file) {
      const block = await readCodeBlockFromFile(error.file, error.line)
      if (block) {
        codeContextLines = block.lines
        contextStartLine = block.startLine
      }
    }

    // Strip control characters and newlines from the error message before injecting
    // into the LLM prompt — prevents prompt injection via crafted error output
    const safeMessage = error.message.slice(0, 500).replace(/\r?\n/g, ' ').replace(/[\x00-\x1F\x7F]/g, '')

    const errorBlock = [
      `Error code   : ${error.code}`,
      `Error type   : ${error.type}`,
      `File         : ${error.file}:${error.line}`,
      `Message      : ${safeMessage}`,
      codeContextLines.length > 0
        ? `Code context :\n${codeContextLines.map((l, i) => `  ${contextStartLine + i} | ${l}`).join('\n')}`
        : '',
    ].filter(Boolean).join('\n')

    const prompt = `You are a precise code-fix assistant. You MUST base your answer exclusively on the project context provided below. Do NOT invent solutions that are not grounded in the context. If the context is insufficient to produce a confident fix, say exactly: INSUFFICIENT_CONTEXT.

=== PROJECT KNOWLEDGE BASE CONTEXT ===
${contextBlock}

=== ERROR TO FIX ===
${errorBlock}

=== INSTRUCTIONS ===
Using ONLY the project context above, respond in this exact format (no extra text):
EXPLANATION: <one sentence explaining why the error occurs, referencing the context>
FIX: <specific code change or action required>
AFTER_CODE: <the corrected code snippet, or the key line to add/change>`

    if (!isNativeAvailable()) {
      // No LLM available — build a KB-grounded suggestion from context text alone
      return this.buildContextOnlySuggestion(error, context, confidence)
    }

    try {
      const response = await llmInfer(prompt, 256)
      const text = response.content.trim()

      if (text.includes('INSUFFICIENT_CONTEXT')) {
        this.logger.debug('Fix: RAF — LLM reported insufficient context, falling back')
        return null
      }

      const explanation = extractField(text, 'EXPLANATION') ?? `${error.code}: ${error.message}`
      const suggestedFix = extractField(text, 'FIX') ?? 'See context for relevant patterns'
      const afterCode = extractField(text, 'AFTER_CODE') ?? ''

      if (!explanation && !suggestedFix) {
        this.logger.debug('Fix: RAF — LLM response missing required fields (EXPLANATION/FIX), falling back')
        return null
      }

      return {
        error,
        explanation,
        suggestedFix,
        beforeCode: error.context.join('\n'),
        afterCode,
        confidence,
        groundedInKB: true,
        kbSources: context.sources,
      }
    } catch (err) {
      this.logger.warning(`Fix: RAF LLM inference failed: ${err}`)
      // Fall through to context-only suggestion without LLM
      return this.buildContextOnlySuggestion(error, context, confidence)
    }
  }

  /**
   * When the LLM is unavailable, build a suggestion directly from the top KB
   * chunk — no inference, just structured retrieval. Confidence is capped at 0.70.
   */
  private buildContextOnlySuggestion(
    error: ParsedError,
    context: RetrievalContext,
    maxConfidence: number
  ): FixSuggestion {
    const top = context.chunks[0]
    const src = top.source !== 'unknown' ? ` (from ${top.source})` : ''

    return {
      error,
      explanation: `${error.code}: ${error.message} — relevant KB context found${src}`,
      suggestedFix: `Review the following project pattern and apply it to fix this error`,
      beforeCode: error.context.join('\n'),
      afterCode: top.content.slice(0, 500),
      confidence: Math.min(maxConfidence, 0.70),
      groundedInKB: true,
      kbSources: context.sources,
    }
  }

  /**
   * Suggest fix for compiler errors (TypeScript, Rust, Go, Java, PHP, Ruby)
   */
  private suggestCompilerFix(error: ParsedError): FixSuggestion | null {
    if (error.code.startsWith('TS')) return this.suggestTypeScriptFix(error)
    if (error.code.startsWith('E0') || error.code.startsWith('E4') || error.code.startsWith('E')) {
      // Rust codes are E followed by 4 digits
      if (/^E\d{4}$/.test(error.code)) return this.suggestRustFix(error)
    }
    if (error.code.startsWith('GO')) return this.suggestGoFix(error)
    if (error.code.startsWith('JAVA')) return this.suggestJavaFix(error)
    if (error.code === 'PHP_SYNTAX') return this.suggestPHPFix(error)
    if (error.code === 'SyntaxError') return this.suggestRubyFix(error)

    return null
  }

  /**
   * Suggest TypeScript compiler fixes
   */
  private suggestTypeScriptFix(error: ParsedError): FixSuggestion | null {
    // TS2339: Property does not exist
    if (error.code === 'TS2339') {
      const propMatch = error.message.match(/Property '(.+?)' does not exist/)

      if (propMatch) {
        return {
          error,
          explanation: `TypeScript: Property '${propMatch[1]}' is not defined on this type`,
          suggestedFix: `Add property to interface or check type definition`,
          beforeCode: error.context.join('\n'),
          afterCode: `// Add property or use type assertion`,
          confidence: 0.3, // Low confidence, needs user verification
        }
      }
    }

    // TS1005: '}' expected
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

    // TS2345: Argument of type X is not assignable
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

  /**
   * Suggest Rust compiler fixes
   */
  private suggestRustFix(error: ParsedError): FixSuggestion | null {
    // E0425: Cannot find value in scope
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

    // E0277: Trait bound not satisfied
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

  /**
   * Suggest Go compiler fixes
   */
  private suggestGoFix(error: ParsedError): FixSuggestion | null {
    // Undefined symbol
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

    // Syntax error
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

    // Type mismatch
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

  /**
   * Suggest Java compiler / runtime fixes
   */
  private suggestJavaFix(error: ParsedError): FixSuggestion | null {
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

  /**
   * Suggest PHP fixes
   */
  private suggestPHPFix(error: ParsedError): FixSuggestion | null {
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

  /**
   * Suggest Ruby fixes
   */
  private suggestRubyFix(error: ParsedError): FixSuggestion | null {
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

      case 'TypeError': {
        return {
          error,
          explanation: `Ruby: Type error — ${error.message}`,
          suggestedFix: `Check object types match expected types before the operation`,
          beforeCode: error.context.join('\n'),
          afterCode: `# Check: obj.is_a?(ExpectedClass)`,
          confidence: 0.5,
        }
      }
    }

    return null
  }

  /**
   * Suggest runtime error fixes (generic + language-specific dispatch)
   */
  private suggestRuntimeFix(error: ParsedError): FixSuggestion | null {
    // Route Java/PHP/Ruby runtime errors to their handlers
    if (error.code.startsWith('JAVA') || ['NullPointerException','ArrayIndexOutOfBoundsException','ClassNotFoundException'].includes(error.code)) {
      const res = this.suggestJavaFix(error)
      if (res) return res
    }
    if (error.code.startsWith('PHP')) {
      const res = this.suggestPHPFix(error)
      if (res) return res
    }
    if (['NameError','NoMethodError','SyntaxError','LoadError','TypeError'].includes(error.code) && error.file.endsWith('.rb')) {
      const res = this.suggestRubyFix(error)
      if (res) return res
    }

    // Null reference error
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

    // Index out of bounds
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

  /**
   * Suggest linter error fixes
   */
  private suggestLinterFix(error: ParsedError): FixSuggestion | null {
    // Unused variable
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

    // Line too long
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

  /**
   * Apply fix to file with full lifecycle:
   * snapshot → git branch → write → run tests → commit (or revert on failure)
   */
  async applyFix(
    fix: FixSuggestion,
    filePath: string,
    opts: FixOptions = {}
  ): Promise<FixApplyResult> {
    const useGit = this.git.isGitRepo()
    const createBranch = useGit && (opts.createBranch ?? true)
    const commitFix = useGit && (opts.commitFix ?? true)
    const runTests = opts.runTests ?? true
    const revertOnFailure = opts.revertOnFailure ?? true
    const originalBranch = useGit ? this.git.currentBranch() : null

    const result: FixApplyResult = {
      applied: false,
      snapshotId: null,
      branch: null,
      commitHash: null,
      testResult: null,
      testValidated: true,
      revertedDueToFailure: false,
    }

    // Attempt Limit Guard
    const problemKey = `${filePath}:${fix.error.line}:${fix.error.code}`
    const attempts = this.fixAttempts.get(problemKey) || 0
    if (attempts >= this.MAX_RETRIES) {
      this.logger.warning(`Fix: Max retries (${this.MAX_RETRIES}) reached for ${problemKey}. Skipping to avoid loop.`)
      return result
    }
    this.fixAttempts.set(problemKey, attempts + 1)

    try {
      const fs = await import('fs/promises')
      const { resolve: resolvePath, sep } = await import('path')
      this.logger.info(`Fix: Applying fix to ${filePath}`)

      // 0. Path traversal guard — refuse to write outside the working directory
      const resolvedTarget = resolvePath(filePath)
      const cwd = resolvePath(process.cwd())
      if (!resolvedTarget.startsWith(cwd + sep) && resolvedTarget !== cwd) {
        this.logger.warning(`Fix: Refusing to modify file outside working directory: ${filePath}`)
        return result
      }

      // 1. Git branch (before lock — doesn't touch file content)
      if (createBranch) {
        result.branch = await this.git.createFixBranch(fix.error.code || 'unknown')
        this.logger.info(`Fix: Working on branch ${result.branch}`)
      }

      // 2. Acquire write lock → snapshot → read → checksum verify → write → release
      //    Snapshot is taken INSIDE the lock so it always reflects the exact state
      //    we are about to overwrite — prevents stale snapshot if another agent
      //    modifies the file between detection and the write window.
      let lockId: string | null = null
      try {
        if (this.lock) {
          lockId = await this.lock.acquire('uneven-autofix')
        }

        // Snapshot taken here, under the lock
        const snapshot = await this.snapshots.take(
          filePath,
          `autofix ${fix.error.code} — ${fix.error.message.slice(0, 80)}`
        )
        result.snapshotId = snapshot.id
        this.logger.debug(`Fix: Snapshot created (id=${snapshot.id})`)

        const content = await fs.readFile(filePath, 'utf-8')
        const errorLine = fix.error.line - 1

        if (errorLine < 0 || errorLine >= content.split('\n').length) {
          this.logger.warning(`Fix: Error line ${fix.error.line} out of range`)
          await this.rollbackBranch(result.branch, originalBranch)
          return result
        }

        // ── Concurrent-edit guard ──────────────────────────────────────────
        // If a checksum was recorded at error-detection time, verify the file
        // hasn't been modified since then (e.g. by the user or another agent).
        if (opts.expectedChecksum) {
          const { createHash } = await import('crypto')
          const currentChecksum = createHash('sha256').update(content).digest('hex')
          if (currentChecksum !== opts.expectedChecksum) {
            this.logger.warning(
              `Fix: ${filePath} was modified after error detection — aborting to avoid overwrite`
            )
            await this.rollbackBranch(result.branch, originalBranch)
            return result
          }
        }

        // 4. Write fix
        //    - RAF + LLM fix with real afterCode → replace the error line
        //    - Heuristic fix with comment-only afterCode → skip file write
        const trimmedAfter = fix.afterCode?.trim() ?? ''
        const isRealCode = trimmedAfter !== ''
          && !trimmedAfter.startsWith('//')  // JS/TS line comment
          && !trimmedAfter.startsWith('/*')  // JS/TS block comment
          && !trimmedAfter.startsWith('*')   // continuation of block comment
          && !trimmedAfter.startsWith('"""') // Python docstring
          && !trimmedAfter.startsWith("'''") // Python docstring (single-quote)

        if (!isRealCode) {
          this.logger.info(
            `Fix: Suggestion available but no auto-apply code — manual action needed: ${fix.suggestedFix}`
          )
          await this.rollbackBranch(result.branch, originalBranch)
          return result
        }

        const contentLines = content.split('\n')

        // Smart replacement: handle multiline fixes; preserve indentation
        const originalLine = contentLines[errorLine]
        const indentation = originalLine.match(/^\s*/)?.[0] || ''
        const fixedLines = fix.afterCode.split('\n').map((line, idx) =>
          idx === 0 ? line : indentation + line
        )

        contentLines.splice(errorLine, 1, ...fixedLines)
        const fixedContent = contentLines.join('\n')

        await fs.writeFile(filePath, fixedContent, 'utf-8')
        result.applied = true
        this.logger.info(`Fix: Applied to ${filePath} (line ${fix.error.line} replaced with ${fixedLines.length} lines)`)
      } finally {
        if (this.lock && lockId) {
          this.lock.release(lockId)
        }
      }

      // 5. Run tests
      if (runTests) {
        this.logger.info('Fix: Running tests to validate...')
        const validation = await this.testRunner.validateFix(filePath)
        result.testResult = validation.result
        result.testValidated = validation.validated

        if (!validation.validated) {
          this.logger.warning(`Fix: Tests failed after fix — ${validation.reason}`)
          this.logTestReport(validation.result)

          if (revertOnFailure) {
            this.logger.info('Fix: Reverting fix due to test failures...')
            await this.snapshots.restoreLatest(filePath)
            await this.rollbackBranch(result.branch, originalBranch)
            result.applied = false
            result.revertedDueToFailure = true
            this.logger.warning('Fix: Fix reverted — snapshot restored, branch deleted')
            return result
          }
        } else {
          this.logTestReport(validation.result)
        }
      }

      // 6. Commit
      if (commitFix && result.branch && result.applied) {
        const commit = await this.git.commitFix({
          files: [filePath],
          errorCode: fix.error.code || 'unknown',
          errorMessage: fix.error.message,
          filePath,
          line: fix.error.line,
          confidence: fix.confidence,
        })
        result.commitHash = commit.commitHash
        this.logger.info(`Git: Committed ${commit.commitHash.slice(0, 8)} on ${commit.branch}`)
        this.logger.info(`Git: Run 'uneven undo' to revert`)
      }

      // Fix applied (and tests passed if enabled) — clear attempt counter so a
      // future regression on the same line can be retried from scratch
      this.fixAttempts.delete(problemKey)
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warning(`Fix: Failed — ${message}`)
      await this.rollbackBranch(result.branch, originalBranch)
      return result
    }
  }

  private async rollbackBranch(
    fixBranch: string | null,
    originalBranch: string | null
  ): Promise<void> {
    if (fixBranch && originalBranch) {
      try {
        await this.git.checkout(originalBranch)
        await this.git.deleteBranch(fixBranch, true)
        this.logger.debug(`Git: Rolled back branch ${fixBranch}`)
      } catch (err) {
        this.logger.warning(
          `Git: Branch rollback failed (${fixBranch} → ${originalBranch}): ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
  }

  private logTestReport(result: TestResult): void {
    if (result.framework === 'unknown') return
    const icon = result.passed ? '✓' : '✗'
    this.logger.info(
      `Tests [${result.framework}]: ${icon} ${result.passing}/${result.total} passed in ${result.duration}ms`
    )
    if (result.failedTests.length > 0) {
      for (const t of result.failedTests.slice(0, 5)) {
        this.logger.warning(`  ✗ ${t}`)
      }
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Extract a named field from structured LLM output.
 * Handles single-line and multi-line values.
 *
 * Example input:
 *   EXPLANATION: The type 'string' is not assignable to 'number'
 *   FIX: Convert the value using Number(count)
 *   AFTER_CODE: const result: number = Number(count)
 */
function extractField(text: string, field: string): string | null {
  // Stop only at the next KNOWN field name, not at any all-caps word followed by colon.
  // The previous `[A-Z_]+:` lookahead would incorrectly truncate multiline values that
  // contained comment lines like "// IMPORTANT_NOTE: ..." or Python type annotations.
  const regex = new RegExp(
    `^${field}:\\s*(.+?)(?=\\n(?:EXPLANATION|FIX|AFTER_CODE):|$)`,
    'ms'
  )
  const match = text.match(regex)
  return match ? match[1].trim() : null
}

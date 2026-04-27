import * as fs from 'fs/promises'
import * as path from 'path'
import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import { readCodeBlockFromFile } from '../../../infrastructure/utils/error-parser/index.js'
import type { RetrievalContext } from '../../orchestration/knowledge-retriever.js'
import { llmInfer, isNativeAvailable } from '../../../infrastructure/adapters/bridge.js'
import type { FixSuggestion, FixCtx } from './context.js'
import { extractField } from './helpers.js'
import { suggestTypeScriptFix, suggestRustFix, suggestGoFix, suggestCobolFix, suggestAssemblyFix, suggestSvelteFix, suggestVueFix, suggestAstroFix, suggestReactFix } from './patterns-compiled.js'
import { suggestJavaFix, suggestPHPFix, suggestRubyFix, suggestRuntimeFix, suggestLinterFix } from './patterns-runtime.js'

export async function doSuggestFix(ctx: FixCtx, error: ParsedError): Promise<FixSuggestion | null> {
  if (typeof ctx.logger?.debug === 'function') {
    ctx.logger.debug(`Fix: Analyzing error in ${error.file}:${error.line}`)
  } else {
    console.error(`[DEBUG-FALLBACK] Fix: Analyzing error in ${error.file}:${error.line}`)
  }

  if (ctx.retriever) {
    try {
      const context = await ctx.retriever.retrieveForError(error)
      if (context.hasRelevantDocs) {
        const rafFix = await suggestRAFFix(ctx, error, context)
        if (rafFix) {
          rafFix.afterCode = ctx.safetyGuard.sanitizeResponse(rafFix.afterCode)
          rafFix.explanation = ctx.safetyGuard.sanitizeResponse(rafFix.explanation)
          ctx.logger.info(
            `Fix: RAF grounded fix (confidence=${rafFix.confidence.toFixed(2)}, ` +
            `sources=${context.sources.join(', ') || 'embedded'})`
          )
          return rafFix
        }
      }
    } catch (err) {
      ctx.logger.warning(`Fix: RAF retrieval error — falling back to heuristics: ${err}`)
    }
  }

  let suggestion: FixSuggestion | null = null
  const errorType = error.type as string

  if (errorType === 'compiler')      suggestion = suggestCompilerFix(error)
  else if (errorType === 'runtime') suggestion = suggestRuntimeFix(error)
  else if (errorType === 'linter')  suggestion = suggestLinterFix(error)
  else if (errorType === 'proactive-scan') {
    suggestion = await suggestProactiveScan(ctx, error)
  }

  if (suggestion) {
    suggestion.afterCode = ctx.safetyGuard.sanitizeResponse(suggestion.afterCode)
    suggestion.explanation = ctx.safetyGuard.sanitizeResponse(suggestion.explanation)
  }

  // General LLM fallback for unhandled errors or low-confidence heuristics
  if (!suggestion || (suggestion.confidence < 0.6)) {
    try {
      const llmSuggestion = await suggestGeneralLLMFix(ctx, error)
      if (llmSuggestion && (!suggestion || llmSuggestion.confidence > suggestion.confidence)) {
        suggestion = llmSuggestion
      }
    } catch (err) {
      ctx.logger.debug(`Fix: general LLM fallback failed: ${err}`)
    }
  }

  return suggestion
}

/**
 * General LLM fix suggestion for any error type.
 */
async function suggestGeneralLLMFix(ctx: FixCtx, error: ParsedError): Promise<FixSuggestion | null> {
  const content = error.file !== 'unknown' 
    ? await fs.readFile(error.file, 'utf-8').catch(() => '') 
    : ''
  
  const prompt = `You are an expert software engineer. Fix the following error.
  
### ERROR:
Type    : ${error.type}
Code    : ${error.code}
Message : ${error.message}
File    : ${error.file}:${error.line}

### CONTEXT:
\`\`\`
${content.slice(Math.max(0, error.line - 1000), Math.min(content.length, error.line + 1000))}
\`\`\`

### INSTRUCTIONS:
Respond in this exact format (no extra text):
EXPLANATION: <one sentence explaining the fix>
FIX: <specific change required>
AFTER_CODE: <the corrected version of the code block>
CONFIDENCE: <number between 0.0 and 1.0>`

  const response = await llmInfer(prompt, 512)
  const text = response.content.trim()

  const explanation = extractField(text, 'EXPLANATION') ?? ''
  const suggestedFix = extractField(text, 'FIX') ?? ''
  const afterCode = extractField(text, 'AFTER_CODE') ?? ''
  const confidence = parseFloat(extractField(text, 'CONFIDENCE') ?? '0.0')

  if (!explanation || !suggestedFix) return null

  return {
    error,
    explanation,
    suggestedFix,
    beforeCode: error.context.join('\n'),
    afterCode,
    confidence: isNaN(confidence) ? 0.8 : confidence,
  }
}

/**
 * Special handling for proactive code analysis on file save.
 * It asks the LLM to find bugs, logic errors, or style violations.
 */
async function suggestProactiveScan(ctx: FixCtx, error: ParsedError): Promise<FixSuggestion | null> {
  if (!error.file) return null

  // Read the file to analyze its content
  const content = await fs.readFile(error.file, 'utf-8').catch(() => '')
  if (!content.trim()) return null

  const prompt = `You are a Senior Software Engineer and Security Auditor. 
Analyze the following code for:
1. Logical bugs or edge cases not handled.
2. Performance bottlenecks or memory leaks.
3. Security vulnerabilities (SQLi, XSS, etc.).
4. Style or consistency issues with modern best practices.

### CODE TO ANALYZE (${path.basename(error.file)}):
\`\`\`
${content.slice(0, 4000)}
\`\`\`

### INSTRUCTIONS:
- If you find NO issues, respond exactly with: NO_ISSUES_FOUND.
- If you find a potential issue, respond in this exact format (no extra text):
EXPLANATION: <one sentence describing the issue found>
FIX: <specific change required>
AFTER_CODE: <the corrected version of the affected code block>
CONFIDENCE: <number between 0.0 and 1.0>`

  try {
    const response = await llmInfer(prompt, 512)
    const text = response.content.trim()

    if (text.includes('NO_ISSUES_FOUND')) {
      return null
    }

    const explanation = extractField(text, 'EXPLANATION') ?? ''
    const suggestedFix = extractField(text, 'FIX') ?? ''
    const afterCode = extractField(text, 'AFTER_CODE') ?? ''
    const confidence = parseFloat(extractField(text, 'CONFIDENCE') ?? '0.0')

    if (!explanation || !suggestedFix) return null

    return {
      error,
      explanation,
      suggestedFix,
      beforeCode: '', // Not used for proactive scan
      afterCode,
      confidence: isNaN(confidence) ? 0.7 : confidence,
    }
  } catch (err) {
    ctx.logger.debug(`Proactive: LLM analysis failed: ${err}`)
    return null
  }
}

async function suggestRAFFix(
  ctx: FixCtx,
  error: ParsedError,
  context: RetrievalContext
): Promise<FixSuggestion | null> {
  const score = context.avgScore
  const confidence = score >= 0.85 ? 0.92 : score >= 0.70 ? 0.78 : 0.65

  const contextBlock = context.chunks
    .slice(0, 5)
    .map((c, i) => {
      const src = c.source !== 'unknown' ? ` [source: ${c.source}, score: ${c.score.toFixed(3)}]` : ''
      return `--- Context ${i + 1}${src} ---\n${c.content.slice(0, 600)}`
    })
    .join('\n\n')

  let codeContextLines = error.context
  let contextStartLine = Math.max(1, error.line - error.context.length)

  if (error.file) {
    const block = await readCodeBlockFromFile(error.file, error.line)
    if (block) {
      codeContextLines = block.lines
      contextStartLine = block.startLine
    }
  }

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
    return buildContextOnlySuggestion(error, context, confidence)
  }

  try {
    const response = await llmInfer(prompt, 256)
    const text = response.content.trim()

      if (text.includes('INSUFFICIENT_CONTEXT')) {
        if (typeof ctx.logger?.debug === 'function') {
          ctx.logger.debug('Fix: RAF — LLM reported insufficient context, falling back')
        }
        return null
      }

    const explanation = extractField(text, 'EXPLANATION') ?? `${error.code}: ${error.message}`
    const suggestedFix = extractField(text, 'FIX') ?? 'See context for relevant patterns'
    const afterCode = extractField(text, 'AFTER_CODE') ?? ''

      if (!explanation && !suggestedFix) {
        if (typeof ctx.logger?.debug === 'function') {
          ctx.logger.debug('Fix: RAF — LLM response missing required fields (EXPLANATION/FIX), falling back')
        }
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
    ctx.logger.warning(`Fix: RAF LLM inference failed: ${err}`)
    return buildContextOnlySuggestion(error, context, confidence)
  }
}

function buildContextOnlySuggestion(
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

function suggestCompilerFix(error: ParsedError): FixSuggestion | null {
  if (error.code.startsWith('TS')) return suggestTypeScriptFix(error)
  if (/^E\d{4}$/.test(error.code)) return suggestRustFix(error)
  if (error.code.startsWith('GO')) return suggestGoFix(error)
  if (error.code.startsWith('JAVA')) return suggestJavaFix(error)
  if (error.code === 'PHP_SYNTAX') return suggestPHPFix(error)
  if (error.code === 'SyntaxError') return suggestRubyFix(error)
  if (error.code === 'COBOL_ERR') return suggestCobolFix(error)
  if (error.code === 'ASM_ERR') return suggestAssemblyFix(error)
  if (error.code === 'SVELTE_ERR') return suggestSvelteFix(error)
  if (error.code === 'VUE_ERR') return suggestVueFix(error)
  if (error.code === 'ASTRO_ERR') return suggestAstroFix(error)
  if (error.code === 'TSX_ERR' || error.code === 'JSX_ERR') return suggestReactFix(error)
  return null
}

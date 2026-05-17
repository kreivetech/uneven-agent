import * as fs from 'fs/promises'
import * as path from 'path'
import type { ParsedError } from '../../../infrastructure/utils/error-parser/index.js'
import { readCodeBlockFromFile } from '../../../infrastructure/utils/error-parser/index.js'
import type { RetrievalContext } from '../../orchestration/knowledge-retriever.js'
import { isNativeAvailable, getContext } from '../../../infrastructure/adapters/bridge.js'
import type { FixSuggestion, FixCtx } from './context.js'
import { extractField } from './helpers.js'
import { StrategyRegistry } from './strategy-registry.js'

import { EngineBrain } from '../../orchestration/engine/ask/brain.js'

/**
 * Suggests a fix for a given error using heuristics, project context (RAF), or LLM fallback.
 */
export async function doSuggestFix(ctx: FixCtx, error: ParsedError): Promise<FixSuggestion | null> {
  ctx.logger.debug?.(`Fix: Analyzing error in ${error.file}:${error.line}`)

  // 1. Project Context (Retrieval Augmented Fixing)
  if (ctx.retriever) {
    try {
      const context = await ctx.retriever.retrieveForError(error)
      if (context.hasRelevantDocs) {
        const rafFix = await suggestRAFFix(ctx, error, context)
        if (rafFix) {
          rafFix.afterCode = ctx.safetyGuard.sanitizeResponse(rafFix.afterCode)
          rafFix.explanation = ctx.safetyGuard.sanitizeResponse(rafFix.explanation)
          ctx.logger.info?.(
            `Fix: RAF grounded fix (confidence=${rafFix.confidence.toFixed(2)}, ` +
            `sources=${context.sources.join(', ') || 'embedded'})`
          )
          return rafFix
        }
      }
    } catch (err) {
      ctx.logger.warn?.(`Fix: RAF retrieval error — falling back to heuristics: ${err}`)
    }
  }

  // 2. Specialized Heuristic Strategies
  let suggestion: FixSuggestion | null = null
  
  if (error.type === 'proactive-scan') {
    suggestion = await suggestProactiveScan(ctx, error)
  } else {
    suggestion = StrategyRegistry.findHeuristicFix(error)
  }

  if (suggestion) {
    suggestion.afterCode = ctx.safetyGuard.sanitizeResponse(suggestion.afterCode)
    suggestion.explanation = ctx.safetyGuard.sanitizeResponse(suggestion.explanation)
  }

  // 3. General LLM Fallback (for unhandled errors or low-confidence heuristics)
  if (!suggestion || (suggestion.confidence < 0.6)) {
    try {
      const llmSuggestion = await suggestGeneralLLMFix(ctx, error)
      if (llmSuggestion && (!suggestion || llmSuggestion.confidence > suggestion.confidence)) {
        suggestion = llmSuggestion
      }
    } catch (err) {
      ctx.logger.debug?.(`Fix: general LLM fallback failed: ${err}`)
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

  // Build a window of ±40 lines around the error line (line-number based, not byte-offset).
  const contextWindow = (() => {
    if (!content || !error.line) return content.slice(0, 2000)
    const lines = content.split('\n')
    const start = Math.max(0, error.line - 40)
    const end   = Math.min(lines.length, error.line + 40)
    return lines.slice(start, end).join('\n')
  })()

  const prompt = `You are an expert software engineer. Fix the following error.

### ERROR:
Type    : ${error.type}
Code    : ${error.code}
Message : ${error.message}
File    : ${error.file}:${error.line}

### CONTEXT:
\`\`\`
${contextWindow}
\`\`\`

### INSTRUCTIONS:
Respond in this exact format (no extra text):
EXPLANATION: <one sentence explaining the fix>
FIX: <specific change required>
AFTER_CODE: <the corrected version of the code block>
CONFIDENCE: <number between 0.0 and 1.0>`

  const result = await executeInference(ctx, prompt, 512, 0.8)
  if (!result || !result.explanation || !result.suggestedFix) return null

  return {
    error,
    explanation: result.explanation,
    suggestedFix: result.suggestedFix,
    beforeCode: error.context.join('\n'),
    afterCode: result.afterCode,
    confidence: result.confidence,
  }
}

/**
 * Special handling for proactive code analysis on file save.
 * Optimized to send only the changed region (incremental scan).
 */
async function suggestProactiveScan(ctx: FixCtx, error: ParsedError): Promise<FixSuggestion | null> {
  if (!error.file) return null

  const currentContent = await fs.readFile(error.file, 'utf-8').catch(() => '')
  if (!currentContent.trim()) return null

  // 1. Try to find the changed region via snapshots to save tokens
  let scanContent = ''
  let startLine = 1
  
  try {
    const snapshots = await ctx.snapshots.list(error.file)
    if (snapshots.length > 0) {
      const oldContent = await fs.readFile(snapshots[0].backupPath, 'utf-8').catch(() => '')
      if (oldContent) {
        const oldLines = oldContent.split('\n')
        const newLines = currentContent.split('\n')
        
        let firstDiff = -1
        for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) {
          if (oldLines[i] !== newLines[i]) {
            firstDiff = i
            break
          }
        }

        if (firstDiff !== -1) {
          let lastDiff = -1
          for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) {
            const oIdx = oldLines.length - 1 - i
            const nIdx = newLines.length - 1 - i
            if (oIdx < 0 || nIdx < 0 || oldLines[oIdx] !== newLines[nIdx]) {
              lastDiff = nIdx
              break
            }
          }

          // Window of ±40 lines around the change
          const windowStart = Math.max(0, firstDiff - 40)
          const windowEnd   = Math.min(newLines.length, lastDiff + 40)
          scanContent = newLines.slice(windowStart, windowEnd).join('\n')
          startLine = windowStart + 1
          ctx.logger.debug?.(`Proactive: Incremental scan on ${path.basename(error.file)} (lines ${windowStart+1}-${windowEnd})`)
        }
      }
    }
  } catch (err) {
    ctx.logger.debug?.(`Proactive: Snapshot diff failed, falling back to full scan: ${err}`)
  }

  // Fallback: if no diff found or snapshot failed, take the first 4000 chars
  if (!scanContent) {
    scanContent = currentContent.slice(0, 4000)
    ctx.logger.debug?.(`Proactive: Full scan (fallback) on ${path.basename(error.file)}`)
  }

  const prompt = `You are a Senior Software Engineer and Security Auditor. 
Analyze the following code for:
1. Logical bugs or edge cases not handled.
2. Performance bottlenecks or memory leaks.
3. Security vulnerabilities (SQLi, XSS, etc.).
4. Style or consistency issues with modern best practices.

### CODE TO ANALYZE (${path.basename(error.file)} - Lines ${startLine} onwards):
\`\`\`
${scanContent}
\`\`\`

### INSTRUCTIONS:
- If you find NO issues, respond exactly with: NO_ISSUES_FOUND.
- If you find a potential issue, respond in this exact format (no extra text):
EXPLANATION: <one sentence describing the issue found>
FIX: <specific change required>
BEFORE_CODE: <the original version of the affected code block>
AFTER_CODE: <the corrected version of the affected code block>
CONFIDENCE: <number between 0.0 and 1.0>`

  try {
    const result = await executeInference(ctx, prompt, 512, 0.7)
    if (!result) return null

    if (result.text.includes('NO_ISSUES_FOUND')) {
      return null
    }

    if (!result.explanation || !result.suggestedFix || !result.afterCode) return null

    return {
      error,
      explanation: result.explanation,
      suggestedFix: result.suggestedFix,
      beforeCode: result.beforeCode,
      afterCode: result.afterCode,
      confidence: result.confidence,
    }
  } catch (err) {
    ctx.logger.debug?.(`Proactive: LLM analysis failed: ${err}`)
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
    const result = await executeInference(ctx, prompt, 256, confidence)
    if (!result) {
      ctx.logger.debug?.('Fix: RAF — LLM response missing required fields (EXPLANATION/FIX), falling back')
      return null
    }

    if (result.text.includes('INSUFFICIENT_CONTEXT')) {
      ctx.logger.debug?.('Fix: RAF — LLM reported insufficient context, falling back')
      return null
    }

    const explanation = result.explanation || `${error.code}: ${error.message}`
    const suggestedFix = result.suggestedFix || 'See context for relevant patterns'

    return {
      error,
      explanation,
      suggestedFix,
      beforeCode: error.context.join('\n'),
      afterCode: result.afterCode,
      confidence,
      groundedInKB: true,
      kbSources: context.sources,
    }
  } catch (err) {
    ctx.logger.warn?.(`Fix: RAF LLM inference failed: ${err}`)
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

interface LLMInferenceResult {
  text: string
  explanation: string
  suggestedFix: string
  beforeCode: string
  afterCode: string
  confidence: number
}

async function executeInference(
  ctx: FixCtx,
  prompt: string,
  maxTokens: number,
  defaultConfidence: number
): Promise<LLMInferenceResult | null> {
  const brain = new EngineBrain(ctx as any)
  const response = await brain.infer(prompt, undefined, maxTokens, getContext('fix'))
  const text = response.trim()

  const explanation = extractField(text, 'EXPLANATION') ?? ''
  const suggestedFix = extractField(text, 'FIX') ?? ''
  const beforeCode = extractField(text, 'BEFORE_CODE') ?? ''
  const afterCode = extractField(text, 'AFTER_CODE') ?? ''
  const confidenceVal = parseFloat(extractField(text, 'CONFIDENCE') ?? 'NaN')

  if (!explanation && !suggestedFix) return null

  return {
    text,
    explanation,
    suggestedFix,
    beforeCode,
    afterCode,
    confidence: isNaN(confidenceVal) ? defaultConfidence : Math.max(0, Math.min(1, confidenceVal)),
  }
}

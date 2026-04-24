import * as fs from 'fs/promises'
import * as fsSync from 'fs'
import * as path from 'path'
import {
  isNativeAvailable,
  llmEmbed,
  llmInfer,
  llmInferStream,
  retrievalSearch,
  externalInfer,
} from '../../../infrastructure/adapters/bridge.js'
import { ExternalProviders } from '../../../infrastructure/adapters/providers/index.js'
import { resetUnloadTimer } from './lifecycle.js'
import { FixEngine } from '../../development/fix/index.js'
import { KnowledgeRetriever } from '../knowledge-retriever.js'
import type { EngineCtx } from './context.js'

/**
 * doAsk — Knowledge Map Strategy
 * 
 * 1. Generate project file map.
 * 2. Phase 1: Ask LLM which paths are relevant.
 * 3. Phase 2: Read relevant files and generate final answer.
 */
export async function doAsk(
  ctx: EngineCtx,
  question: string,
  onToken?: (token: string) => void,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
  fixEngineOverride?: FixEngine,
): Promise<string> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  try {
    ctx.logger.info(`Question: ${question}`)
    resetUnloadTimer(ctx)

    if (!isNativeAvailable()) throw new Error('Native binding not available')

    // 1. Get Knowledge Map
    const filesMap = ctx.incrementalIndex.getFilesMap(ctx.projectRoot)
    ctx.logger.debug(`Knowledge Map generated (${filesMap.split('\n').length} files)`)

    // 2. Phase 1: Routing (Detect relevant paths)
    const relevantPaths = await detectRelevantPaths(ctx, filesMap, question)
    ctx.logger.debug(`Relevant paths detected: ${relevantPaths.join(', ') || 'none'}`)

    // 3. Phase 2: Context Assembly (Read files)
    let context = '## RELEVANT CONTEXT (KNOWLEDGE MAP)\n\n'
    const isAuditRequest = /audit|scan|scanear|analis|bug|error|erro|corrig|fix/i.test(question)

    if (relevantPaths.length > 0) {
      const retriever = new KnowledgeRetriever(ctx.logger)
      const fixEngine = fixEngineOverride ?? new FixEngine(ctx.logger, ctx.projectRoot, retriever)

      for (const relPath of relevantPaths) {
        try {
          let absPath = path.resolve(ctx.projectRoot, relPath)

          // Fallback: If LLM returned only filename, try to find it in the files map
          if (!fsSync.existsSync(absPath)) {
            const fullMap = filesMap.split('\n')
            const found = fullMap.find(p => p.endsWith(relPath) || p.endsWith('/' + relPath))
            if (found) {
              absPath = path.resolve(ctx.projectRoot, found)
            }
          }

          const content = await fs.readFile(absPath, 'utf8')
          context += `**File: ${relPath}**\n\`\`\`\n${content}\n\`\`\`\n\n`

          // Agentic Autonomy: If it's an audit request, run a proactive scan too
          if (isAuditRequest) {
            const virtualError = {
              type: 'proactive-scan',
              severity: 'info',
              code: 'SCAN',
              message: 'Agentic audit request.',
              file: absPath,
              line: 0,
              column: 0,
              context: [],
              fullOutput: 'AGENTIC_AUDIT_TRIGGERED'
            }
            const suggestion = await fixEngine.suggestFix(virtualError as any)
            if (suggestion && suggestion.confidence > 0.6) {
              context += `**[MARIA AUDIT FINDING for ${relPath}]**\n`
              context += `ISSUE: ${suggestion.explanation}\n`
              context += `PROPOSED_FIX: ${suggestion.suggestedFix}\n`
              context += `CODE_CHANGE:\n${suggestion.afterCode}\n\n`
            }
          }
        } catch (e) {
          ctx.logger.warning(`Failed to read or audit relevant file ${relPath}: ${e}`)
        }
      }
    } else {
      // Fallback to vector search if no explicit paths found OR as a backup
      ctx.logger.debug('No specific paths identified, falling back to vector search...')
      const questionEmbedding = await llmEmbed(question)
      const searchResults = await retrievalSearch(questionEmbedding, 3)
      if (searchResults.documents.length > 0) {
        searchResults.documents.forEach((doc, i) => {
          context += `**Context Chunk ${i + 1}**\n\n${doc}\n\n---\n\n`
        })
      } else {
        context += '(No relevant context found)\n\n'
      }
    }

    const safetyCheck = ctx.safetyGuard.validateIntent(question)
    if (!safetyCheck.safe) {
      ctx.emitEvent('warning', { message: `SafetyGuard: ${safetyCheck.reason}` })
      return `⚠️ [POLÍTICA DE SEGURANÇA]: ${safetyCheck.reason}`
    }

    const historySection = history.length > 0
      ? '\n## CONVERSATION HISTORY\n\n' +
        history.map(t => t.role === 'user' ? `User: ${t.content}` : `Assistant: ${t.content}`).join('\n') +
        '\n'
      : ''

    const SafetyGuard = (ctx.safetyGuard.constructor as any)
    const sysInstructions = SafetyGuard.SYSTEM_INSTRUCTIONS ?? ''
    const fullPrompt = `${sysInstructions}\n\n${context}${historySection}\nQuestion: ${question}\n\nAnswer:`

    const provider = ctx.config.brain?.provider || 'local'
    const model = ctx.config.brain?.model || 'llama3.2'
    const maxTokens = ctx.config.brain?.maxTokens || 1024 // Increased for richer answers
    const inferTimeoutMs = (ctx.config.brain?.local as any)?.inferTimeoutMs ?? 120_000

    const withInferTimeout = <T>(p: Promise<T>): Promise<T> =>
      Promise.race([
        p,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`LLM inference timed out after ${inferTimeoutMs}ms`)), inferTimeoutMs)
        ),
      ])

    let response: string

    if (provider === 'local') {
      const threads     = ctx.config.brain?.local?.threads ?? 4
      const temperature = ctx.config.brain?.temperature    ?? 0.0
      if (onToken) {
        const result = await withInferTimeout(llmInferStream(fullPrompt, onToken, maxTokens, threads, temperature))
        response = result.content
      } else {
        const result = await withInferTimeout(llmInfer(fullPrompt, maxTokens, threads, temperature))
        response = result.content
      }
    } else {
      const extProviders = new ExternalProviders(ctx.logger)
      const apiKey = ctx.config.brain?.apiKey
      const result = await withInferTimeout(extProviders.infer(fullPrompt, provider as any, model, maxTokens, onToken, apiKey))
      response = result.content
    }

    response = ctx.safetyGuard.sanitizeResponse(response)

    ctx.logger.info(`Answer: ${response}`)
    ctx.emitEvent('info', { type: 'ask', question, pathsFound: relevantPaths.length, responseLength: response.length })

    return response
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.error(`Ask failed: ${message}`)
    throw error
  }
}

/**
 * Phase 1: Knowledge Router
 * Asks the LLM to identify relevant files from the project map.
 */
async function detectRelevantPaths(ctx: EngineCtx, filesMap: string, question: string): Promise<string[]> {
  const routerPrompt = `
You are a context router for a coding assistant.
Given the following list of files in the project and the user's question, identify which files (MAX 5) are necessary to answer the question.

### PROJECT FILES:
${filesMap}

### QUESTION:
${question}

### INSTRUCTIONS:
- Identify files that likely contain the answer.
- Answer ONLY with a JSON array of relative paths.
- If no files are relevant, return [].
- Example: ["src/controllers/user.js", "src/models/user.ts"]
`.trim()

  const provider = ctx.config.brain?.provider || 'local'
  const model = ctx.config.brain?.model || 'llama3.2'
  const apiKey = ctx.config.brain?.apiKey

  try {
    let result: string
    if (provider === 'local') {
      const threads = ctx.config.brain?.local?.threads ?? 4
      const res = await llmInfer(routerPrompt, 256, threads, 0.0, 1.1)
      result = res.content
    } else {
      const extProviders = new ExternalProviders(ctx.logger)
      const res = await extProviders.infer(routerPrompt, provider as any, model, 256, undefined, apiKey)
      result = res.content
    }

    // Extract JSON array
    const match = result.match(/\[\s*".*?"\s*(?:,\s*".*?"\s*)*\]/)
    if (match) {
      return JSON.parse(match[0])
    }
    
    // Fallback if the LLM returned raw paths without brackets
    const lines = result.split('\n').map(l => l.trim().replace(/^["']|["']$/g, '')).filter(l => l.includes('/') || l.includes('.'))
    return lines.slice(0, 5)
  } catch (e) {
    ctx.logger.warning(`Context routing failed: ${e}`)
    return []
  }
}

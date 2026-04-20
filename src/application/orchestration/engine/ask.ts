import {
  isNativeAvailable,
  llmEmbed,
  llmInfer,
  llmInferStream,
  retrievalSearch,
  externalInfer,
} from '../../../infrastructure/adapters/bridge.js'
import { ExternalProviders } from '../../../infrastructure/adapters/external-providers.js'
import { resetUnloadTimer } from './lifecycle.js'
import type { EngineCtx } from './context.js'

export async function doAsk(
  ctx: EngineCtx,
  question: string,
  onToken?: (token: string) => void,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
): Promise<string> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  try {
    ctx.logger.info(`Question: ${question}`)
    resetUnloadTimer(ctx)

    if (!isNativeAvailable()) throw new Error('Native binding not available')

    ctx.logger.debug('Generating question embedding...')
    const questionEmbedding = await llmEmbed(question)
    ctx.logger.debug(`Embedding generated: ${questionEmbedding.length} dimensions`)

    ctx.logger.debug('Searching vector store...')
    const searchResults = await retrievalSearch(questionEmbedding, 5)
    ctx.logger.debug(`Found ${searchResults.documents.length} relevant documents`)

    let context = '## RELEVANT CONTEXT\n\n'
    if (searchResults.documents.length > 0) {
      searchResults.documents.forEach((doc, i) => {
        const relevance = (searchResults.scores[i] * 100).toFixed(1)
        context += `**Document ${i + 1} (Relevance: ${relevance}%)**\n\n`
        context += doc + '\n\n---\n\n'
      })
    } else {
      context += '(No relevant documents found in knowledge base)\n\n'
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

    // SafetyGuard.SYSTEM_INSTRUCTIONS injected via ctx.safetyGuard
    const SafetyGuard = (ctx.safetyGuard.constructor as any)
    const sysInstructions = SafetyGuard.SYSTEM_INSTRUCTIONS ?? ''
    const fullPrompt = `${sysInstructions}\n\n${context}${historySection}\nQuestion: ${question}\n\nAnswer:`

    const provider = ctx.config.brain?.provider || 'local'
    const model = ctx.config.brain?.model || 'llama3.2'
    const maxTokens = ctx.config.brain?.maxTokens || 512
    const inferTimeoutMs = (ctx.config.brain?.local as any)?.inferTimeoutMs ?? 60_000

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
    ctx.emitEvent('info', { type: 'ask', question, docsFound: searchResults.documents.length, responseLength: response.length })

    return response
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.error(`Ask failed: ${message}`)
    throw error
  }
}

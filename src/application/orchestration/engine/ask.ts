/**
 * doAsk — Ask Engine Orchestrator
 * Coordinates context assembly, safety validation, and brain inference.
 * Phase 2 Refactor: Decoupled into specialized components (Brain, ContextAssembler).
 */

import { isNativeAvailable } from '../../../infrastructure/adapters/bridge.js'
import { resetUnloadTimer } from './lifecycle.js'
import { FixEngine } from '../../development/fix/index.js'
import type { EngineCtx } from './context.js'
import { SYSTEM_INSTRUCTIONS_HEADER } from './prompts.js'
import { EngineBrain } from './brain.js'
import { ContextAssembler } from './context-assembler.js'

/**
 * Executes the 'ask' command lifecycle.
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
    ctx.logger.info(`Ask: Processing question "${question.slice(0, 50)}..."`)
    resetUnloadTimer(ctx)

    if (!isNativeAvailable()) throw new Error('Native binding not available')

    // 1. Safety Guard Validation (Shield)
    const safetyCheck = ctx.safetyGuard.validateIntent(question)
    if (!safetyCheck.safe) {
      ctx.emitEvent('warning', { message: `SafetyGuard: ${safetyCheck.reason}` })
      return `⚠️ [POLÍTICA DE SEGURANÇA]: ${safetyCheck.reason}`
    }

    // 2. Initialize specialized components
    const brain = new EngineBrain(ctx)
    const assembler = new ContextAssembler(ctx, fixEngineOverride)

    // 3. Context Assembly (Data Diet)
    const context = await assembler.assemble(question, brain)

    // 4. Prompt Synthesis
    const historySection = formatHistory(history)
    const SafetyGuard = (ctx.safetyGuard.constructor as any)
    const sysInstructions = SafetyGuard.SYSTEM_INSTRUCTIONS ?? SYSTEM_INSTRUCTIONS_HEADER
    const fullPrompt = `${sysInstructions}\n\n${context}${historySection}\nQuestion: ${question}\n\nAnswer:`

    // 5. Brain Inference (Thought Process)
    let response = await brain.infer(fullPrompt, onToken)

    // 6. Sanitization & Finalization
    response = ctx.safetyGuard.sanitizeResponse(response)
    ctx.logger.info(`Ask: Generated answer (${response.length} chars)`)
    
    ctx.emitEvent('info', { 
      type: 'ask', 
      question, 
      responseLength: response.length 
    })

    return response
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.logger.error(`Ask failed: ${message}`)
    throw error
  }
}

/**
 * Formats conversation history for the prompt.
 */
function formatHistory(history: Array<{ role: 'user' | 'assistant'; content: string }>): string {
  if (history.length === 0) return ''
  return '\n## CONVERSATION HISTORY\n\n' +
    history.map(t => t.role === 'user' ? `User: ${t.content}` : `Assistant: ${t.content}`).join('\n') +
    '\n'
}

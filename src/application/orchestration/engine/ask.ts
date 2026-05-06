/**
 * doAsk — Ask Engine Orchestrator
 * Coordinates context assembly, safety validation, and brain inference.
 */

import { isNativeAvailable } from '../../../infrastructure/adapters/bridge.js'
import { resetUnloadTimer } from './lifecycle.js'
import { FixEngine } from '../../development/fix/index.js'
import type { EngineCtx } from './context.js'
import { SYSTEM_INSTRUCTIONS_HEADER } from './ask/prompts.js'
import { EngineBrain } from './ask/brain.js'
import { ContextAssembler } from './ask/context-assembler.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'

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
    const SafetyGuard = (ctx.safetyGuard.constructor as any)
    const sysInstructions = SafetyGuard.SYSTEM_INSTRUCTIONS ?? SYSTEM_INSTRUCTIONS_HEADER
    const userContent = `${context}\nQuestion: ${question}`
    const chatHistory = history.map(t => ({ role: t.role, content: t.content }))

    // 5. Brain Inference (Thought Process)
    let response = await brain.infer(userContent, onToken, undefined, sysInstructions, chatHistory)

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
    ctx.logger.error(`Ask failed: ${sanitizeEngineError(error)}`)
    throw error
  }
}


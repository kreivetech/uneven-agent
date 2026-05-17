/**
 * doExplain — Explain Engine Orchestrator
 * Coordinates file reading, safety validation, and brain inference for file explanations.
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import { isNativeAvailable, getContext } from '../../../infrastructure/adapters/bridge.js'
import { resetUnloadTimer } from './lifecycle.js'
import type { EngineCtx } from './context.js'
import { EngineBrain } from './ask/brain.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'

export const MAX_FILE_CHARS = 15_000

export function truncateFileContent(
  content: string,
  maxChars: number = MAX_FILE_CHARS
): string {
  if (content.length <= maxChars) return content
  return (
    content.slice(0, maxChars) +
    `\n\n[file truncated — showing first ${maxChars} of ${content.length} chars]`
  )
}

export function buildExplainPrompt(
  filePath: string,
  content: string,
  focus: string
): string {
  const truncated = truncateFileContent(content)

  const focusSection = focus.trim()
    ? `## Question\nExplain specifically: ${focus.trim()}\n`
    : `## Task\nProvide a clear explanation of this file covering:\n` +
      `1. What it does and why it exists\n` +
      `2. Key functions, classes, or exports and their responsibilities\n` +
      `3. Notable design decisions or patterns\n` +
      `4. Any potential issues or areas worth noting\n`

  return `You are a senior software engineer explaining code to a colleague. Be clear and concise.

## File: ${filePath}

\`\`\`
${truncated}
\`\`\`

---
${focusSection}`
}

export interface ExplainOptions {
  provider?: string
  model?: string
  noGuardian?: boolean
}

export async function doExplain(
  ctx: EngineCtx,
  filePath: string,
  focus: string = '',
  onToken?: (token: string) => void,
  _options: ExplainOptions = {}
): Promise<string> {
  if (!ctx.initialized) throw new Error('Uneven not initialized')

  try {
    ctx.logger.info(`Explain: Processing file "${filePath}"`)
    resetUnloadTimer(ctx)

    if (!isNativeAvailable()) throw new Error('Native binding not available')

    // 1. Resolve path and read physical file content
    const absPath = path.resolve(ctx.projectRoot, filePath)
    const content = await fs.readFile(absPath, 'utf-8')
    const relPath = path.relative(ctx.projectRoot, absPath)

    // 2. Safety Guard Validation (Shield)
    const safetyCheck = ctx.safetyGuard.validateIntent(`Explain file: ${relPath}`)
    if (!safetyCheck.safe) {
      ctx.emitEvent('warning', { message: `SafetyGuard: ${safetyCheck.reason}` })
      return `⚠️ [POLÍTICA DE SEGURANÇA]: ${safetyCheck.reason}`
    }

    // 3. Prompt Synthesis
    const prompt = buildExplainPrompt(relPath, content, focus)
    const sysInstructions = getContext('explain')

    // 4. Initialize specialized Brain
    const brain = new EngineBrain(ctx)

    // 5. Brain Inference (Direct execution, avoiding ContextAssembler entirely)
    const response = await brain.infer(prompt, onToken, undefined, sysInstructions)

    ctx.logger.info(`Explain: Generated explanation for ${relPath} (${response.length} chars)`)
    ctx.emitEvent('info', {
      type: 'explain',
      filePath: relPath,
      responseLength: response.length
    })

    return response
  } catch (error) {
    ctx.logger.error(`Explain failed: ${sanitizeEngineError(error)}`)
    throw error
  }
}

/**
 * Intent classifier — keyword fallback
 *
 * Used only when the configured brain is unavailable (local provider or
 * network failure). Matches exact command names and a small set of aliases.
 * Natural language handling is the brain's responsibility.
 *
 * Priority: exit → help → log → undo → docs → index → scan → watch → review
 *         → explain (file present) → ask (question mark) → unknown
 */

export type ShellAction =
  | 'index' | 'scan'  | 'watch'   | 'ask'  | 'askf'
  | 'explain' | 'review' | 'docs'
  | 'log' | 'undo' | 'help' | 'exit' | 'unknown'

export interface ClassifiedIntent {
  action: ShellAction
  args:   Record<string, string | boolean>
  confidence: 'high' | 'low'
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hasAny(low: string, words: string[]): boolean {
  return words.some(w => new RegExp(`\\b${w}\\b`).test(low))
}

// ─── File-path extraction ─────────────────────────────────────────────────────

export function extractFilePath(input: string): string | undefined {
  const m = input.match(
    /(?:^|\s)((?:\.{1,2}\/)?(?:[\w.-]+\/)*[\w.-]+\.[\w]{1,6})(?=\s|$|[?!,.])/
  )
  return m?.[1]
}

// ─── Main classifier ──────────────────────────────────────────────────────────

export function classifyIntent(raw: string): ClassifiedIntent {
  const input = raw.trim()
  const low   = input.toLowerCase()

  if (hasAny(low, ['exit', 'quit', 'bye']))
    return { action: 'exit',    args: {},               confidence: 'high' }

  if (hasAny(low, ['help']))
    return { action: 'help',    args: {},               confidence: 'high' }

  if (/\blog\b/.test(low))
    return { action: 'log',     args: {},               confidence: 'high' }

  if (hasAny(low, ['undo']))
    return { action: 'undo',    args: {},               confidence: 'high' }

  if (hasAny(low, ['docs', 'documenta', 'generate doc', 'gera doc'])) {
    const file = extractFilePath(input)
    return { action: 'docs', args: { ...(file ? { file } : {}) }, confidence: 'high' }
  }

  if (hasAny(low, ['index', 'indexa', 'indexar']))
    return { action: 'index',   args: {},               confidence: 'high' }

  if (hasAny(low, ['scan']))
    return { action: 'scan',    args: {},               confidence: 'high' }

  if (hasAny(low, ['watch']))
    return { action: 'watch',   args: {},               confidence: 'high' }

  if (/\breview\b/.test(low) || hasAny(low, ['revisa', 'revisar'])) {
    const hash   = input.match(/\b([0-9a-f]{7,40})\b/)?.[1]
    const from   = input.match(/\b(main|master|HEAD~\d+|HEAD\^\d*)\b/)?.[1]
    const staged = low.includes('staged')
    return {
      action: 'review',
      args: {
        ...(hash           ? { commit: hash } : {}),
        ...(from && !hash  ? { from }         : {}),
        ...(staged         ? { staged: true } : {}),
      },
      confidence: 'high',
    }
  }

  if (hasAny(low, ['askf', 'crie', 'cria', 'criação', 'escreva', 'faça', 'make', 'create']))
    return { action: 'askf', args: { task: input }, confidence: 'high' }

  const file = extractFilePath(input)
  if (file || hasAny(low, ['explain', 'explica']))
    return { action: 'explain', args: { ...(file ? { file } : {}) }, confidence: file ? 'high' : 'low' }

  if (input.includes('?'))
    return { action: 'ask', args: { question: input }, confidence: 'high' }

  return { action: 'unknown', args: {}, confidence: 'low' }
}

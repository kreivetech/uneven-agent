export type ShellAction =
  | 'index' | 'scan'  | 'watch'   | 'ask'  | 'askf'
  | 'explain' | 'review' | 'docs'
  | 'log' | 'undo' | 'help' | 'exit' | 'none' | 'unknown'

export interface ClassifiedIntent {
  action: ShellAction
  args:   Record<string, string | boolean>
  confidence: 'high' | 'low'
}

function hasAny(low: string, words: string[]): boolean {
  return words.some(w => new RegExp(`\\b${w}\\b`).test(low))
}

export function extractFilePath(input: string): string | undefined {
  const m = input.match(
    /(?:^|\s)((?:\.{1,2}\/)?(?:[\w.-]+\/)*[\w.-]+\.[\w]{1,6})(?=\s|$|[?!,.])/
  )
  return m?.[1]
}

const QUESTION_STARTERS = [
  // English
  'what ', 'how ', 'why ', 'when ', 'where ', 'who ', 'which ', 'is ', 'are ', 'does ',
  'do ', 'can ', 'could ', 'should ', 'would ', 'will ',
  // Portuguese
  'o que ', 'como ', 'por que ', 'porque ', 'quando ', 'onde ', 'quem ', 'qual ', 'quais ',
  'é ', 'são ', 'será ', 'existe ', 'tem ', 'há ',
  // Spanish
  'qué ', 'cómo ', 'por qué ', 'cuándo ', 'dónde ', 'quién ', 'cuál ',
]

function looksLikeQuestion(low: string, raw: string): boolean {
  if (raw.trim().endsWith('?')) return true
  return QUESTION_STARTERS.some(s => low.startsWith(s))
}

export function classifyIntent(raw: string): ClassifiedIntent {
  const input = raw.trim()
  const low   = input.toLowerCase()
  const first = low.split(/\s+/)[0]

  // Unambiguous utility commands — never need LLM interpretation
  if (hasAny(low, ['exit', 'quit', 'bye']))
    return { action: 'exit', args: {}, confidence: 'high' }
  if (hasAny(low, ['help']))
    return { action: 'help', confidence: 'high', args: {} }
  if (/\blog\b/.test(low))
    return { action: 'log', args: {}, confidence: 'high' }
  if (hasAny(low, ['undo']))
    return { action: 'undo', args: {}, confidence: 'high' }

  // Exact first-word matches for commands that take optional args
  if (first === 'index')  return { action: 'index', args: {}, confidence: 'high' }
  if (first === 'scan')   return { action: 'scan',  args: {}, confidence: 'high' }
  if (first === 'watch')  return { action: 'watch', args: {}, confidence: 'high' }

  if (first === 'review') {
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

  if (first === 'docs') {
    const file = extractFilePath(input)
    return { action: 'docs', args: { ...(file ? { file } : {}) }, confidence: 'high' }
  }

  if (first === 'explain') {
    const file = extractFilePath(input)
    return { action: 'explain', args: { ...(file ? { file } : {}) }, confidence: 'high' }
  }

  // A bare file path with a known extension → explain
  const file = extractFilePath(input)
  if (file && input === file)
    return { action: 'explain', args: { file }, confidence: 'high' }

  // Binary fallback — removes keyword dependency so any language / phrasing works:
  //   question → ask    (ends with ? or starts with interrogative word)
  //   everything else → askf  (imperative, natural language task in any language)
  if (looksLikeQuestion(low, input))
    return { action: 'ask', args: { question: input }, confidence: 'high' }

  return { action: 'askf', args: { task: input }, confidence: 'high' }
}

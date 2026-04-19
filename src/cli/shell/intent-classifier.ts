/**
 * Intent Classifier — shell mode
 *
 * Maps free-form user input (English or Portuguese) to a structured Uneven command.
 * Pure — no I/O, no LLM, no side effects. Suitable for unit testing.
 *
 * Priority order (first match wins):
 *   exit → help → log → undo → index → scan → watch →
 *   review → docs → explain → ask (question) → unknown
 */

export type ShellAction =
  | 'index' | 'scan'  | 'watch'   | 'ask'  | 'askf'
  | 'explain' | 'review' | 'docs'
  | 'log' | 'undo' | 'help' | 'exit' | 'unknown'

export interface ClassifiedIntent {
  action: ShellAction
  /** Extracted args to forward to the underlying CLI command */
  args: Record<string, string | boolean>
  /** high = confident match; low = heuristic guess */
  confidence: 'high' | 'low'
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Returns true if the lowercased input contains any of the given keywords. */
function hasAny(low: string, keywords: string[]): boolean {
  return keywords.some(k => low.includes(k))
}

const QUESTION_RE = /^(como|por que|porqu[eê]|qual|quando|onde|quem|o que|what|how|why|which|when|where|who)\b/i

/** Returns true for inputs that read as a question. */
function isQuestion(input: string): boolean {
  return input.includes('?') || QUESTION_RE.test(input.trim())
}

// ─── File-path extraction ─────────────────────────────────────────────────────

/**
 * Extracts the first file-path-like token from the input.
 * Matches patterns like `src/app.ts`, `./utils/parser.ts`, `index.js`.
 * Returns undefined when no file is found.
 * Pure — suitable for unit testing.
 */
export function extractFilePath(input: string): string | undefined {
  const m = input.match(
    /(?:^|\s)((?:\.{1,2}\/)?(?:[\w.-]+\/)*[\w.-]+\.[\w]{1,6})(?=\s|$|[?!,.])/
  )
  return m?.[1]
}

// ─── Commit / ref extraction ──────────────────────────────────────────────────

function extractCommitHash(input: string): string | undefined {
  return input.match(/\b([0-9a-f]{7,40})\b/)?.[1]
}

function extractFromRef(input: string): string | undefined {
  return input.match(/\b(main|master|HEAD~\d+|HEAD\^\d*)\b/)?.[1]
}

// ─── Main classifier ──────────────────────────────────────────────────────────

/**
 * Classifies a raw user input string into a structured intent.
 * Accepts both English and Portuguese keywords.
 * Returns `{ action: 'unknown', confidence: 'low' }` when nothing matches.
 */
export function classifyIntent(raw: string): ClassifiedIntent {
  const input = raw.trim()
  const low   = input.toLowerCase()

  // ── exit ───────────────────────────────────────────────────────────────────
  if (hasAny(low, ['sair', 'exit', 'quit', 'bye', 'tchau', 'fechar', 'close'])) {
    return { action: 'exit', args: {}, confidence: 'high' }
  }

  // ── help ───────────────────────────────────────────────────────────────────
  if (hasAny(low, ['ajuda', 'help', 'comandos', 'menu', 'opções', 'opcoes']) ||
      /o que (você|voce) (pode )?faz/i.test(low)) {
    return { action: 'help', args: {}, confidence: 'high' }
  }

  // ── log ────────────────────────────────────────────────────────────────────
  if (/\blog\b/.test(low) || hasAny(low, ['histórico', 'historico', 'atividade', 'ações', 'acoes']) ||
      /o que (você|voce) fez/i.test(low)) {
    return { action: 'log', args: {}, confidence: 'high' }
  }

  // ── undo ───────────────────────────────────────────────────────────────────
  if (hasAny(low, ['undo', 'desfaz', 'reverte', 'desfazer', 'volta o fix', 'reverter', 'voltar o fix'])) {
    return { action: 'undo', args: {}, confidence: 'high' }
  }

  // ── docs — checked before askf so "generate docs" doesn't hit creation verbs
  if (hasAny(low, ['docs', 'documenta', 'gera doc', 'generate doc', 'documentação', 'documentacao', 'documentar'])) {
    const file = extractFilePath(input)
    return {
      action: 'docs',
      args: { ...(file ? { file } : {}) },
      confidence: 'high',
    }
  }

  // ── askf — creation verbs checked before index to avoid collision ──────────
  // e.g. "faça um index.ts que inicie um servidor" must not hit the index branch
  if (hasAny(low, [
    'cria ', 'crie ', 'escreve ', 'escreva ', 'gera o código', 'gera codigo',
    'implementa ', 'implemente ', 'adiciona ', 'adicione ',
    'faça ', 'faz um', 'faz uma', 'desenvolve ', 'desenvolva ', 'constrói ', 'construa ',
    'create ', 'write ', 'generate ', 'implement ', 'add ', 'build ', 'make ',
  ])) {
    return { action: 'askf', args: { task: input }, confidence: 'high' }
  }

  // ── index ──────────────────────────────────────────────────────────────────
  if (hasAny(low, ['index', 'indexa', 'reindexar', 'aprende', 'ler meu', 'lê meu', 'leia meu', 'indexar'])) {
    return { action: 'index', args: {}, confidence: 'high' }
  }

  // ── scan ───────────────────────────────────────────────────────────────────
  if (hasAny(low, ['scan', 'verifica', 'vulnerabilid', 'vulnerabilit', 'malware', 'segurança', 'comprometido', 'cve', 'virus'])) {
    return { action: 'scan', args: {}, confidence: 'high' }
  }

  // ── watch ──────────────────────────────────────────────────────────────────
  if (hasAny(low, ['watch', 'observa', 'monitora', 'watcher', 'observar', 'monitorar', 'corrige erros', 'corrigir erros'])) {
    return { action: 'watch', args: {}, confidence: 'high' }
  }

  // ── review ─────────────────────────────────────────────────────────────────
  if (/\breview\b/.test(low) || hasAny(low, ['revisa', 'revisão', 'revisao', 'code review', 'analisa o commit', 'analisa commit', 'revisar'])) {
    const hash   = extractCommitHash(input)
    const from   = extractFromRef(input)
    const staged = low.includes('staged') || low.includes('stage')
    return {
      action: 'review',
      args: {
        ...(hash            ? { commit: hash } : {}),
        ...(from && !hash   ? { from }         : {}),
        ...(staged          ? { staged: true }  : {}),
      },
      confidence: 'high',
    }
  }

  // ── explain — explicit keyword OR file path present ────────────────────────
  const file = extractFilePath(input)
  if (file || hasAny(low, ['explica', 'explain', 'o que faz', 'o que é o arquivo', 'what does', 'me explica'])) {
    return {
      action: 'explain',
      args: { ...(file ? { file } : {}) },
      confidence: file ? 'high' : 'low',
    }
  }

  // ── ask — generic question ─────────────────────────────────────────────────
  if (isQuestion(low)) {
    return { action: 'ask', args: { question: input }, confidence: 'high' }
  }

  return { action: 'unknown', args: {}, confidence: 'low' }
}

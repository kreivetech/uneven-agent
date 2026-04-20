/**
 * Brain-based shell classifier
 *
 * Sends the user's free-form input to the configured external brain and asks
 * it to decide which Uneven command to run. Falls back to the keyword
 * classifier when the brain is not configured, is a local model (requires
 * engine init that is too expensive for the interactive shell), or fails.
 *
 * The brain responds with a small JSON object — no native tool-use API needed,
 * so it works identically across OpenAI, Claude, Gemini, and Ollama.
 */

import { ExternalProviders }                          from '../../infrastructure/adapters/external-providers.js'
import { Logger }                                     from '../../infrastructure/io/logger/index.js'
import { loadConfig }                                 from '../../infrastructure/utils/config-loader.js'
import { classifyIntent, type ClassifiedIntent }      from './intent-classifier.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BrainTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface BrainClassification {
  intent:  ClassifiedIntent
  message: string           // conversational reply to show the user before execution
}

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM = `You are the interactive shell assistant for Uneven AI, a developer tool.
The user types free-form messages (any language). You must:
  1. Understand their intent.
  2. Reply conversationally in the same language they used.
  3. Return ONLY a valid JSON object — no markdown, no extra text.

Available commands:
  index              — learn/index the codebase
  scan               — check for vulnerabilities and malware
  watch              — monitor errors and fix them automatically
  explain <file>     — explain a file in plain English
  review             — review the latest commit (optional: --commit <hash>, --from <ref>, --staged)
  docs <file>        — generate Markdown documentation for a file
  askf <task>        — create or edit files for the described task (runs in background)
  ask <question>     — ask a question about the project (uses RAG over the indexed codebase)
  log                — show Uneven activity history
  undo               — revert the last fix applied by Uneven
  help               — list available commands
  exit               — leave the interactive shell
  none               — no command needed; just reply conversationally

JSON schema (respond ONLY with this, no markdown fences):
{
  "command": "<one of the commands above>",
  "args": ["<arg1>", "<arg2>"],
  "message": "<your conversational reply in the user's language>"
}

Rules:
- args is always an array of strings (empty [] when the command takes no arguments).
- For askf: args[0] is the full task description in English, concise and clear.
- For explain/docs: args[0] is the file path extracted from the user's message.
- For review: args may contain "--commit <hash>", "--from <ref>", or "--staged".
- For ask: args[0] is the user's question verbatim.
- For none: args is [].
- Never invent file paths or commit hashes — only use what the user provided.`

// ─── Helpers ──────────────────────────────────────────────────────────────────

function buildPrompt(history: BrainTurn[], input: string): string {
  const lines: string[] = [SYSTEM, '']
  for (const turn of history) {
    lines.push(turn.role === 'user' ? `User: ${turn.content}` : `Assistant (JSON): ${turn.content}`)
  }
  lines.push(`User: ${input}`)
  return lines.join('\n')
}

function extractJson(text: string): Record<string, unknown> | null {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch { return null }
}

function jsonToIntent(parsed: Record<string, unknown>): ClassifiedIntent {
  const command = (parsed.command as string | undefined) ?? 'unknown'
  const args    = (parsed.args    as string[]  | undefined) ?? []

  switch (command) {
    case 'index':   return { action: 'index',   args: {},                          confidence: 'high' }
    case 'scan':    return { action: 'scan',    args: {},                          confidence: 'high' }
    case 'watch':   return { action: 'watch',   args: {},                          confidence: 'high' }
    case 'log':     return { action: 'log',     args: {},                          confidence: 'high' }
    case 'undo':    return { action: 'undo',    args: {},                          confidence: 'high' }
    case 'help':    return { action: 'help',    args: {},                          confidence: 'high' }
    case 'exit':    return { action: 'exit',    args: {},                          confidence: 'high' }
    case 'none':    return { action: 'unknown', args: {},                          confidence: 'high' }
    case 'explain': return { action: 'explain', args: { file: args[0] ?? '' },    confidence: 'high' }
    case 'docs':    return { action: 'docs',    args: { file: args[0] ?? '' },    confidence: 'high' }
    case 'askf':    return { action: 'askf',    args: { task: args[0] ?? '' },    confidence: 'high' }
    case 'ask':     return { action: 'ask',     args: { question: args[0] ?? '' }, confidence: 'high' }
    case 'review': {
      const intent: ClassifiedIntent = { action: 'review', args: {}, confidence: 'high' }
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--commit' && args[i + 1]) { intent.args.commit = args[++i]; continue }
        if (args[i] === '--from'   && args[i + 1]) { intent.args.from   = args[++i]; continue }
        if (args[i] === '--staged')                { intent.args.staged = true;      continue }
      }
      return intent
    }
    default: return { action: 'unknown', args: {}, confidence: 'low' }
  }
}

// ─── Config cache ─────────────────────────────────────────────────────────────
// Loaded once per shell session — avoids 2-3 fs syscalls on every keystroke.
// Cleared by resetConfigCache() in tests or when the user changes provider.

import type { UnevenConfig } from '../../../types/index.js'

let _configCache: UnevenConfig | null = null

export function resetConfigCache(): void { _configCache = null }

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Classifies `input` using the configured external brain.
 * Returns null when the brain is unavailable or fails — caller should fall back
 * to the keyword classifier.
 */
export async function classifyWithBrain(
  input:   string,
  history: BrainTurn[],
): Promise<BrainClassification | null> {
  try {
    if (!_configCache) _configCache = await loadConfig()
    const config = _configCache

    // Local provider requires engine init — skip brain for shell performance.
    if (!config.brain.provider || config.brain.provider === 'local') return null

    const providers = new ExternalProviders(new Logger('./.uneven/logs/shell.md'))
    const prompt    = buildPrompt(history, input)

    const result = await providers.infer(
      prompt,
      config.brain.provider as 'openai' | 'claude' | 'gemini' | 'ollama',
      config.brain.model ?? '',
      config.brain.maxTokens ?? 2048,
    )

    const parsed = extractJson(result.content)
    if (!parsed) return null

    const intent  = jsonToIntent(parsed)
    const message = (parsed.message as string | undefined) ?? ''
    return { intent, message }

  } catch {
    return null
  }
}

/**
 * Classifies `input`, trying the brain first and falling back to keywords.
 * Always returns a valid ClassifiedIntent.
 */
export async function classify(
  input:   string,
  history: BrainTurn[],
): Promise<BrainClassification> {
  const brain = await classifyWithBrain(input, history)
  if (brain) return brain
  return { intent: classifyIntent(input), message: '' }
}

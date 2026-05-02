import type { ParsedError } from '../../infrastructure/index.js'

const LANG_HINT: Record<string, string> = {
  ts: 'typescript', js: 'javascript', go: 'golang', java: 'java',
  php: 'php', rb: 'ruby', py: 'python', rs: 'rust',
}

/**
 * Builds a semantic search query from a ParsedError.
 * Leads with error code → clean message → first context line → language hint.
 */
export function buildErrorQuery(error: ParsedError): string {
  const parts: string[] = []

  if (error.code && error.code !== 'unknown') parts.push(error.code)

  const cleanMessage = error.message
    .replace(/at\s+\S+:\d+:\d+/g, '')
    .replace(/in\s+\S+\.(?:ts|js|go|java|php|rb)\s+on\s+line\s+\d+/g, '')
    .replace(/File\s+"[^"]+",\s*line\s+\d+/g, '')
    .trim()

  if (cleanMessage) parts.push(cleanMessage)

  const codeContext = error.context.find(l => l.trim().length > 3)
  if (codeContext) parts.push(codeContext.trim())

  const ext = error.file.split('.').pop()
  if (ext && LANG_HINT[ext]) parts.push(LANG_HINT[ext])

  parts.push('fix example')
  return parts.join(' ')
}

/**
 * Extracts a source file path from a stored chunk.
 * Chunks may contain a leading marker like `// source: src/types/index.ts`.
 * Length-capped \S{1,500} prevents ReDoS via pathologically long non-whitespace input.
 */
export function extractSource(content: string): string {
  const match = content.match(/^(?:\/\/|#)\s*source:\s*(\S{1,500})/m)
  return match?.[1] ?? 'unknown'
}

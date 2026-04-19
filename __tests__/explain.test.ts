import { describe, it, expect } from '@jest/globals'
import {
  buildExplainPrompt,
  truncateFileContent,
  MAX_FILE_CHARS,
} from '../src/cli/commands/explain.js'

// ─── truncateFileContent ──────────────────────────────────────────────────────

describe('truncateFileContent', () => {
  it('returns content unchanged when within limit', () => {
    const content = 'const x = 1\n'.repeat(10)
    expect(truncateFileContent(content, 500)).toBe(content)
  })

  it('truncates content exceeding the limit', () => {
    const content = 'a'.repeat(200)
    const result = truncateFileContent(content, 100)
    expect(result.startsWith('a'.repeat(100))).toBe(true)
    expect(result.length).toBeGreaterThan(100)
  })

  it('appends a truncation marker', () => {
    const content = 'x'.repeat(500)
    const result = truncateFileContent(content, 100)
    expect(result).toContain('[file truncated')
  })

  it('includes original length in the truncation marker', () => {
    const content = 'y'.repeat(500)
    const result = truncateFileContent(content, 100)
    expect(result).toContain('500')
  })

  it('uses MAX_FILE_CHARS as default when maxChars is omitted', () => {
    const short = 'hello world'
    expect(truncateFileContent(short)).toBe(short)

    const long = 'z'.repeat(MAX_FILE_CHARS + 1)
    expect(truncateFileContent(long)).toContain('[file truncated')
  })
})

// ─── buildExplainPrompt ───────────────────────────────────────────────────────

describe('buildExplainPrompt', () => {
  const FILE = 'src/utils/parser.ts'
  const CONTENT = 'export function parse(s: string) { return JSON.parse(s) }'

  it('includes the file path in the prompt', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '')
    expect(result).toContain(FILE)
  })

  it('includes the file content in the prompt', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '')
    expect(result).toContain(CONTENT)
  })

  it('includes general task section when focus is empty', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '')
    expect(result).toContain('## Task')
  })

  it('omits task section when focus is provided', () => {
    const result = buildExplainPrompt(FILE, CONTENT, 'what does parse() do?')
    expect(result).not.toContain('## Task')
  })

  it('includes question section when focus is provided', () => {
    const result = buildExplainPrompt(FILE, CONTENT, 'what does parse() do?')
    expect(result).toContain('## Question')
    expect(result).toContain('what does parse() do?')
  })

  it('omits question section when focus is empty', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '')
    expect(result).not.toContain('## Question')
  })

  it('trims whitespace-only focus and treats it as empty', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '   ')
    expect(result).toContain('## Task')
    expect(result).not.toContain('## Question')
  })

  it('wraps file content in a code block', () => {
    const result = buildExplainPrompt(FILE, CONTENT, '')
    expect(result).toContain('```\n' + CONTENT)
  })

  it('truncates content exceeding MAX_FILE_CHARS', () => {
    const longContent = 'x'.repeat(MAX_FILE_CHARS + 1000)
    const result = buildExplainPrompt(FILE, longContent, '')
    expect(result).toContain('[file truncated')
    expect(result.length).toBeLessThan(longContent.length + 2000)
  })
})

// ─── MAX_FILE_CHARS ───────────────────────────────────────────────────────────

describe('MAX_FILE_CHARS', () => {
  it('is a positive integer', () => {
    expect(MAX_FILE_CHARS).toBeGreaterThan(0)
    expect(Number.isInteger(MAX_FILE_CHARS)).toBe(true)
  })
})

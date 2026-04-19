import { describe, it, expect } from '@jest/globals'
import {
  buildDocsPrompt,
  truncateDocsContent,
  MAX_DOCS_FILE_CHARS,
  type DocsFormat,
} from '../src/cli/commands/docs.js'

// ─── truncateDocsContent ──────────────────────────────────────────────────────

describe('truncateDocsContent', () => {
  it('returns content unchanged when within limit', () => {
    const content = 'export function foo() {}\n'.repeat(20)
    expect(truncateDocsContent(content, 1000)).toBe(content)
  })

  it('truncates content that exceeds the limit', () => {
    const content = 'a'.repeat(300)
    const result = truncateDocsContent(content, 100)
    expect(result.startsWith('a'.repeat(100))).toBe(true)
    expect(result.length).toBeGreaterThan(100)
  })

  it('appends a truncation marker', () => {
    const content = 'x'.repeat(500)
    expect(truncateDocsContent(content, 100)).toContain('[file truncated')
  })

  it('includes the original length in the marker', () => {
    const content = 'y'.repeat(500)
    expect(truncateDocsContent(content, 100)).toContain('500')
  })

  it('uses MAX_DOCS_FILE_CHARS as default', () => {
    const short = 'const x = 1'
    expect(truncateDocsContent(short)).toBe(short)

    const long = 'z'.repeat(MAX_DOCS_FILE_CHARS + 1)
    expect(truncateDocsContent(long)).toContain('[file truncated')
  })
})

// ─── buildDocsPrompt — shared invariants ─────────────────────────────────────

describe('buildDocsPrompt (shared)', () => {
  const FILE = 'src/utils/parser.ts'
  const CONTENT = 'export function parse(s: string) { return JSON.parse(s) }'

  it('includes the file path', () => {
    expect(buildDocsPrompt(FILE, CONTENT, '', 'md')).toContain(FILE)
  })

  it('includes the file content', () => {
    expect(buildDocsPrompt(FILE, CONTENT, '', 'md')).toContain(CONTENT)
  })

  it('wraps content in a code block', () => {
    expect(buildDocsPrompt(FILE, CONTENT, '', 'md')).toContain('```typescript\n' + CONTENT)
  })

  it('truncates content exceeding MAX_DOCS_FILE_CHARS', () => {
    const longContent = 'a'.repeat(MAX_DOCS_FILE_CHARS + 500)
    const result = buildDocsPrompt(FILE, longContent, '', 'md')
    expect(result).toContain('[file truncated')
  })
})

// ─── buildDocsPrompt — symbol targeting ──────────────────────────────────────

describe('buildDocsPrompt (symbol targeting)', () => {
  const FILE = 'src/utils/parser.ts'
  const CONTENT = 'export function parse(s: string) {}'

  it('targets all exported symbols when symbol is empty', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'md')
    expect(result).toContain('all exported symbols')
  })

  it('targets the named symbol when symbol is provided', () => {
    const result = buildDocsPrompt(FILE, CONTENT, 'parse', 'md')
    expect(result).toContain('`parse`')
    expect(result).not.toContain('all exported symbols')
  })

  it('trims whitespace from symbol before using it', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '  parse  ', 'md')
    expect(result).toContain('`parse`')
  })

  it('treats whitespace-only symbol as "all exports"', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '   ', 'md')
    expect(result).toContain('all exported symbols')
  })
})

// ─── buildDocsPrompt — Markdown format ───────────────────────────────────────

describe('buildDocsPrompt (format=md)', () => {
  const FILE = 'src/app.ts'
  const CONTENT = 'export class App {}'

  it('mentions Markdown in the task', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'md')
    expect(result.toLowerCase()).toContain('markdown')
  })

  it('asks for a parameters table', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'md')
    expect(result).toContain('table')
  })

  it('asks for a code example block', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'md')
    expect(result).toContain('example')
  })

  it('does not ask for @param tags (those belong to jsdoc)', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'md')
    expect(result).not.toContain('@param')
  })
})

// ─── buildDocsPrompt — JSDoc format ──────────────────────────────────────────

describe('buildDocsPrompt (format=jsdoc)', () => {
  const FILE = 'src/app.ts'
  const CONTENT = 'export function greet(name: string): string { return `Hello, ${name}` }'

  it('mentions TSDoc or JSDoc in the task', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('TSDoc')
  })

  it('asks for @param tags', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('@param')
  })

  it('asks for @returns tag', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('@returns')
  })

  it('asks for @example tag', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('@example')
  })

  it('asks for @throws tag', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('@throws')
  })

  it('requests /** ... */ comment style', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).toContain('/**')
  })

  it('does not ask for Markdown tables (those belong to md)', () => {
    const result = buildDocsPrompt(FILE, CONTENT, '', 'jsdoc')
    expect(result).not.toContain('table')
  })
})

// ─── MAX_DOCS_FILE_CHARS ──────────────────────────────────────────────────────

describe('MAX_DOCS_FILE_CHARS', () => {
  it('is a positive integer', () => {
    expect(MAX_DOCS_FILE_CHARS).toBeGreaterThan(0)
    expect(Number.isInteger(MAX_DOCS_FILE_CHARS)).toBe(true)
  })
})

import { KnowledgeRetriever } from '../src/core/knowledge-retriever'
import { Logger } from '../src/core/logger'
import type { ParsedError } from '../src/core/error-parser'

// Bridge is mocked via jest.config.js moduleNameMapper
// isNativeAvailable() returns false → retrieval gracefully degrades

describe('KnowledgeRetriever', () => {
  let retriever: KnowledgeRetriever
  let logger: Logger

  beforeEach(() => {
    logger = new Logger('/dev/null')
    retriever = new KnowledgeRetriever(logger)
  })

  // ── Query builder ────────────────────────────────────────────────────────────

  describe('buildErrorQuery()', () => {
    it('includes error code as first token', () => {
      const error = makeError({ code: 'TS2339', message: "Property 'foo' does not exist" })
      const query = retriever.buildErrorQuery(error)
      expect(query.startsWith('TS2339')).toBe(true)
    })

    it('includes cleaned message', () => {
      const error = makeError({ code: 'TS2322', message: "Type 'string' is not assignable to type 'number'" })
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('string')
      expect(query).toContain('number')
    })

    it('strips file path noise from message', () => {
      const error = makeError({
        code: 'GO_UNDEF',
        message: 'undefined: myFunc in main.go on line 10',
        file: 'main.go',
      })
      const query = retriever.buildErrorQuery(error)
      // Should not contain raw "on line 10" or "in main.go" fragments
      expect(query).not.toMatch(/\bin\s+\S+\.go\s+on\s+line\s+\d+/)
    })

    it('appends language hint for TypeScript files', () => {
      const error = makeError({ file: 'src/index.ts' })
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('typescript')
    })

    it('appends language hint for Go files', () => {
      const error = makeError({ file: 'main.go' })
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('golang')
    })

    it('appends language hint for Java files', () => {
      const error = makeError({ file: 'Main.java' })
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('java')
    })

    it('always appends "fix example"', () => {
      const error = makeError({})
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('fix example')
    })

    it('includes first non-empty context line', () => {
      const error = makeError({ context: ['', '  const x: number = count'] })
      const query = retriever.buildErrorQuery(error)
      expect(query).toContain('const x: number = count')
    })

    it('handles error with no code gracefully', () => {
      const error = makeError({ code: 'unknown' })
      const query = retriever.buildErrorQuery(error)
      expect(query).toBeTruthy()
      expect(query).not.toContain('unknown') // 'unknown' code should not be added
    })
  })

  // ── Graceful degradation ─────────────────────────────────────────────────────

  describe('retrieve() without native binding', () => {
    it('returns empty context when native not available', async () => {
      const ctx = await retriever.retrieve('test query')
      expect(ctx.hasRelevantDocs).toBe(false)
      expect(ctx.chunks).toHaveLength(0)
      expect(ctx.query).toBe('test query')
    })

    it('returns the query that was used', async () => {
      const ctx = await retriever.retrieve('my specific query')
      expect(ctx.query).toBe('my specific query')
    })
  })

  describe('retrieveForError() without native binding', () => {
    it('returns empty context without throwing', async () => {
      const error = makeError({ code: 'TS2339', message: "Property 'x' does not exist" })
      const ctx = await retriever.retrieveForError(error)
      expect(ctx.hasRelevantDocs).toBe(false)
    })
  })
})

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeError(partial: Partial<ParsedError>): ParsedError {
  return {
    type: 'compiler',
    severity: 'error',
    file: 'src/index.ts',
    line: 1,
    column: 1,
    message: 'Test error message',
    code: 'TEST001',
    context: [],
    fullOutput: '',
    ...partial,
  }
}

/**
 * KnowledgeRetriever — Retrieval-Augmented Fix (RAF)
 *
 * Given a ParsedError, builds a semantic query, embeds it via the local Candle
 * model, searches the in-process vector store, and returns ranked context chunks
 * that are above a minimum similarity threshold.
 *
 * This is the only layer that talks to the native LLM bridge. FixEngine consumes
 * the RetrievalContext without knowing how it was produced.
 */

import { llmEmbed, retrievalSearch, isNativeAvailable } from '../../infrastructure/index.js'
import { Logger } from '../../infrastructure/index.js'
import type { ParsedError } from '../../infrastructure/index.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RetrievedChunk {
  content: string
  source: string   // file path or URL from which the chunk was indexed
  score: number    // cosine similarity 0..1
}

export interface RetrievalContext {
  /** Chunks above MIN_SIMILARITY_THRESHOLD, sorted by score desc */
  chunks: RetrievedChunk[]
  /** Unique source file paths */
  sources: string[]
  /** Average similarity of returned chunks */
  avgScore: number
  /** True when at least one chunk is above threshold */
  hasRelevantDocs: boolean
  /** The query that was used — useful for debugging */
  query: string
}

// Documents below this score are discarded before being handed to FixEngine.
// Set intentionally conservative to avoid using loosely-related chunks.
const MIN_SIMILARITY_THRESHOLD = 0.60

// How many candidates to request from the vector store before thresholding
const CANDIDATE_TOP_K = 8

// ─── KnowledgeRetriever ───────────────────────────────────────────────────────

export class KnowledgeRetriever {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * High-level entry point: builds a query from a ParsedError, searches the KB,
   * and returns a RetrievalContext ready for FixEngine to consume.
   */
  async retrieveForError(error: ParsedError): Promise<RetrievalContext> {
    const query = this.buildErrorQuery(error)
    return this.retrieve(query)
  }

  /**
   * Low-level retrieval: embeds `query`, searches the vector store, filters
   * by similarity threshold, and returns ranked RetrievalContext.
   */
  async retrieve(query: string, topK: number = CANDIDATE_TOP_K): Promise<RetrievalContext> {
    const empty: RetrievalContext = {
      chunks: [],
      sources: [],
      avgScore: 0,
      hasRelevantDocs: false,
      query,
    }

    if (!isNativeAvailable()) {
      this.logger.debug('RAF: Native binding not available — skipping KB retrieval')
      return empty
    }

    try {
      this.logger.debug(`RAF: Embedding query "${query.slice(0, 80)}…"`)
      const embedding = await llmEmbed(query)

      const raw = await retrievalSearch(embedding, topK)

      if (!raw.documents?.length) {
        this.logger.debug('RAF: Vector store returned 0 candidates')
        return empty
      }

      // Warn when the Rust side returns a mismatched documents/scores array
      // (defensive: missing scores default to 0 and would drop below threshold)
      if (raw.scores?.length !== raw.documents.length) {
        this.logger.warning(
          `RAF: documents/scores length mismatch (${raw.documents.length} docs, ${raw.scores?.length ?? 0} scores) — missing scores default to 0`
        )
      }

      // Pair documents with scores, filter and sort
      const pairs = raw.documents
        .map((doc: string, i: number) => ({ content: doc, score: raw.scores?.[i] ?? 0 }))
        .filter((p: { score: number }) => p.score >= MIN_SIMILARITY_THRESHOLD)
        .sort((a: { score: number }, b: { score: number }) => b.score - a.score)

      if (pairs.length === 0) {
        this.logger.debug(
          `RAF: All ${raw.documents.length} candidates below threshold (${MIN_SIMILARITY_THRESHOLD})`
        )
        return empty
      }

      // Parse source path from the stored document content when available.
      // Convention: chunks stored via storeDocument() have content that may
      // include a header comment or the source is embedded in the doc_path
      // field returned by the Rust side. Since the current retrievalSearch
      // returns raw content strings we extract any "// source: <path>" marker
      // or fall back to "unknown".
      const chunks: RetrievedChunk[] = pairs.map((p: { content: string, score: number }) => ({
        content: p.content,
        source: extractSource(p.content),
        score: p.score,
      }))

      const avgScore = chunks.reduce((sum, c) => sum + c.score, 0) / chunks.length
      const sources = [...new Set(chunks.map(c => c.source).filter(s => s !== 'unknown'))]

      this.logger.debug(
        `RAF: Retrieved ${chunks.length} relevant chunks ` +
        `(avg score: ${avgScore.toFixed(3)}, sources: ${sources.join(', ') || 'embedded'})`
      )

      return {
        chunks,
        sources,
        avgScore,
        hasRelevantDocs: true,
        query,
      }
    } catch (err) {
      this.logger.warning(`RAF: Retrieval failed — ${err}`)
      return empty
    }
  }

  /**
   * Build a semantic search query from a ParsedError.
   *
   * Strategy:
   *  1. Lead with the error code so code-indexed docs rank high
   *  2. Include the short human message (strips file/line noise)
   *  3. Add the first context line if it contains meaningful code
   *
   * Example output for TS2322:
   *  "TS2322 type not assignable fix example const result: number = count"
   */
  buildErrorQuery(error: ParsedError): string {
    const parts: string[] = []

    // 1. Error code
    if (error.code && error.code !== 'unknown') {
      parts.push(error.code)
    }

    // 2. Clean message — strip redundant file references
    const cleanMessage = error.message
      .replace(/at\s+\S+:\d+:\d+/g, '')
      .replace(/in\s+\S+\.(?:ts|js|go|java|php|rb)\s+on\s+line\s+\d+/g, '')
      .replace(/File\s+"[^"]+",\s*line\s+\d+/g, '')
      .trim()

    if (cleanMessage) {
      parts.push(cleanMessage)
    }

    // 3. First non-empty context line (the actual problematic code)
    const codeContext = error.context.find(l => l.trim().length > 3)
    if (codeContext) {
      parts.push(codeContext.trim())
    }

    // 4. Language hint from file extension
    const ext = error.file.split('.').pop()
    const langHint: Record<string, string> = {
      ts: 'typescript', js: 'javascript', go: 'golang', java: 'java',
      php: 'php', rb: 'ruby', py: 'python', rs: 'rust',
    }
    if (ext && langHint[ext]) {
      parts.push(langHint[ext])
    }

    parts.push('fix example')

    return parts.join(' ')
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Try to extract a source file path from stored chunk content.
 * Chunks may contain a leading comment like:
 *   // source: src/types/index.ts
 *   # source: app/models/user.rb
 */
function extractSource(content: string): string {
  // Length-capped \S{1,500} prevents ReDoS via pathologically long non-whitespace input
  const match = content.match(/^(?:\/\/|#)\s*source:\s*(\S{1,500})/m)
  return match?.[1] ?? 'unknown'
}

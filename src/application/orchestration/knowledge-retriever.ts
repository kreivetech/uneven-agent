import { llmEmbed, retrievalSearch, isNativeAvailable, Logger } from '../../infrastructure/index.js'
import type { ParsedError } from '../../infrastructure/index.js'
import { buildErrorQuery, extractSource } from './retriever-utils.js'

export interface RetrievedChunk {
  content: string
  source: string
  score: number
}

export interface RetrievalContext {
  chunks: RetrievedChunk[]
  sources: string[]
  avgScore: number
  hasRelevantDocs: boolean
  query: string
}

// Documents below this score are discarded — conservative to avoid loosely-related chunks.
const MIN_SIMILARITY_THRESHOLD = 0.60

// Candidates requested from the vector store before thresholding.
const CANDIDATE_TOP_K = 8

export class KnowledgeRetriever {
  constructor(private logger: Logger) {}

  async retrieveForError(error: ParsedError): Promise<RetrievalContext> {
    return this.retrieve(buildErrorQuery(error))
  }

  async retrieve(query: string, topK: number = CANDIDATE_TOP_K): Promise<RetrievalContext> {
    const empty: RetrievalContext = {
      chunks: [], sources: [], avgScore: 0, hasRelevantDocs: false, query,
    }

    if (!isNativeAvailable()) {
      this.logger.debug?.('RAF: Native binding not available — skipping KB retrieval')
      return empty
    }

    try {
      this.logger.debug?.(`RAF: Embedding query "${query.slice(0, 80)}…"`)
      const embedding = await llmEmbed(query)
      const raw       = await retrievalSearch(embedding, topK)

      if (!raw.documents?.length) {
        this.logger.debug?.('RAF: Vector store returned 0 candidates')
        return empty
      }

      if (raw.scores?.length !== raw.documents.length) {
        this.logger.warn?.(
          `RAF: documents/scores length mismatch (${raw.documents.length} docs, ${raw.scores?.length ?? 0} scores) — missing scores default to 0`
        )
      }

      const pairs = raw.documents
        .map((doc: string, i: number) => ({ content: doc, score: raw.scores?.[i] ?? 0 }))
        .filter((p: { score: number }) => p.score >= MIN_SIMILARITY_THRESHOLD)
        .sort((a: { score: number }, b: { score: number }) => b.score - a.score)

      if (pairs.length === 0) {
        this.logger.debug?.(
          `RAF: All ${raw.documents.length} candidates below threshold (${MIN_SIMILARITY_THRESHOLD})`
        )
        return empty
      }

      const chunks: RetrievedChunk[] = pairs.map((p: { content: string; score: number }) => ({
        content: p.content,
        source:  extractSource(p.content),
        score:   p.score,
      }))

      const avgScore = chunks.reduce((sum, c) => sum + c.score, 0) / chunks.length
      const sources  = [...new Set(chunks.map(c => c.source).filter(s => s !== 'unknown'))]

      this.logger.debug?.(
        `RAF: Retrieved ${chunks.length} relevant chunks ` +
        `(avg score: ${avgScore.toFixed(3)}, sources: ${sources.join(', ') || 'embedded'})`
      )

      return { chunks, sources, avgScore, hasRelevantDocs: true, query }
    } catch (err) {
      this.logger.warn?.(`RAF: Retrieval failed — ${err}`)
      return empty
    }
  }
}

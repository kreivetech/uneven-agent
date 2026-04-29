import { Logger, SecurityFinding } from '../../interfaces/index.js'
import { ReviewedFinding, ReviewVerdict } from '../../interfaces/security-review.js'
import { SKIP_LLM_REVIEW_TYPES } from '../../utils/security-definitions.js'
import { extractFileContext, sanitizeSecurityContext } from '../../utils/security-helpers.js'
import { buildSecurityReviewPrompt } from '../../utils/ai-prompts.js'

const MAX_FINDINGS_TO_REVIEW = 20 // cap LLM calls per run to save cost/time

/**
 * LLMSecurityReviewer — uses AI to review ambiguous security findings.
 * Refactored for clean architecture, modular prompts, and centralized helpers.
 */
export class LLMSecurityReviewer {
  private logger: Logger
  private inferFn: (prompt: string) => Promise<string>

  /**
   * @param logger — system logger
   * @param inferFn — the engine's inference function (already initialized)
   */
  constructor(logger: Logger, inferFn: (prompt: string) => Promise<string>) {
    this.logger = logger
    this.inferFn = inferFn
  }

  /**
   * Reviews a list of security findings using LLM inference.
   * Only processes high-severity ambiguous findings with valid file references.
   */
  async reviewFindings(findings: SecurityFinding[]): Promise<ReviewedFinding[]> {
    const candidates = findings
      .filter(f =>
        (f.severity === 'critical' || f.severity === 'high') &&
        f.file && f.line &&
        !SKIP_LLM_REVIEW_TYPES.has(f.type)
      )
      .slice(0, MAX_FINDINGS_TO_REVIEW)

    if (candidates.length === 0) {
      return findings.map(f => ({ ...f }))
    }

    await this.logger.info(`LLM review: auditing ${candidates.length} ambiguous findings...`)

    // Build a map of reviewed results to apply back to the main list
    const verdicts = new Map<string, ReviewVerdict>()

    for (const finding of candidates) {
      const key = this.getFindingKey(finding)
      try {
        const context = await extractFileContext(finding.file!, finding.line!)
        if (!context) continue

        const reviewResult = await this.performReview(finding, context)
        verdicts.set(key, reviewResult)

        await this.logger.info(`LLM review: [${reviewResult.verdict}] ${finding.type} @ ${finding.file}:${finding.line}`)
      } catch (err) {
        await this.logger.error(`LLM review failed for ${finding.type}: ${err}`)
      }
    }

    // Apply verdicts and potentially downgrade false positives
    return findings.map(f => {
      const key = this.getFindingKey(f)
      const review = verdicts.get(key)
      if (!review) return { ...f }

      return {
        ...f,
        // False positives are downgraded to info to avoid noise
        severity: review.verdict === 'false_positive' ? 'info' : f.severity,
        llmVerdict: review.verdict,
        llmNote: review.note,
      } as ReviewedFinding
    })
  }

  private async performReview(finding: SecurityFinding, context: string): Promise<ReviewVerdict> {
    const safeContext = sanitizeSecurityContext(context)
    const prompt = buildSecurityReviewPrompt(
      finding.type,
      finding.severity,
      finding.message,
      finding.match ?? 'N/A',
      safeContext
    )

    const response = await this.inferFn(prompt)
    return this.parseVerdict(response)
  }

  private parseVerdict(response: string): ReviewVerdict {
    const verdictMatch = /VERDICT:\s*(confirmed|false_positive|uncertain)/i.exec(response)
    const noteMatch = /NOTE:\s*(.+)/i.exec(response)

    const verdict = (verdictMatch?.[1]?.toLowerCase() ?? 'uncertain') as ReviewedFinding['llmVerdict']
    const note = noteMatch?.[1]?.trim() ?? 'No explanation provided.'

    return { verdict, note }
  }

  private getFindingKey(f: SecurityFinding): string {
    return `${f.type}|${f.file}|${f.line}`
  }
}

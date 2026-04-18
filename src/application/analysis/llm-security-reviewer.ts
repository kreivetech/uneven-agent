/**
 * LLM Security Reviewer — Phase 4
 *
 * Uses the configured brain to review ambiguous security findings.
 * Reads ±15 lines of context around each finding, sends to LLM,
 * and classifies the result as: confirmed | false_positive | uncertain
 *
 * Only reviews findings that:
 *   - Have severity critical or high
 *   - Have a file + line reference (so we can extract context)
 *   - Are not already clearly deterministic (AWS keys, PEM headers, etc.)
 *
 * Skips review if no brain is configured or inference fails.
 */

import * as fs from 'fs/promises'
import { type SecurityFinding } from './security-analyzer.js'
import { Logger } from '../../infrastructure/index.js'

export interface ReviewedFinding extends SecurityFinding {
  llmVerdict?: 'confirmed' | 'false_positive' | 'uncertain'
  llmNote?: string
}

// Finding types that are always deterministic — skip LLM review
const SKIP_TYPES = new Set([
  'Secret: AWS Access Key',
  'Secret: Private Key (PEM)',
  'Secret: Anthropic API Key',
  'Secret: OpenAI API Key',
  'Secret: GitHub Token',
  'Secret: Stripe Secret Key',
  'Secret: JWT Token (hardcoded)',
])

const CONTEXT_LINES = 15
const MAX_FINDINGS_TO_REVIEW = 20  // cap LLM calls per run

export class LLMSecurityReviewer {
  private logger: Logger
  private inferFn: (prompt: string) => Promise<string>

  /**
   * @param inferFn — the engine's inference function (already initialized)
   */
  constructor(logger: Logger, inferFn: (prompt: string) => Promise<string>) {
    this.logger = logger
    this.inferFn = inferFn
  }

  async reviewFindings(findings: SecurityFinding[]): Promise<ReviewedFinding[]> {
    // Select candidates: critical/high with file+line, not deterministic
    const candidates = findings
      .filter(f =>
        (f.severity === 'critical' || f.severity === 'high') &&
        f.file && f.line &&
        !SKIP_TYPES.has(f.type)
      )
      .slice(0, MAX_FINDINGS_TO_REVIEW)

    if (candidates.length === 0) {
      return findings.map(f => ({ ...f }))
    }

    await this.logger.info(`LLM review: reviewing ${candidates.length} ambiguous findings`)

    // Build a map of reviewed results
    const verdicts = new Map<string, { verdict: ReviewedFinding['llmVerdict']; note: string }>()

    for (const finding of candidates) {
      const key = `${finding.type}|${finding.file}|${finding.line}`
      try {
        const context = await this.extractContext(finding.file!, finding.line!)
        if (!context) continue

        const verdict = await this.review(finding, context)
        verdicts.set(key, verdict)

        await this.logger.info(`LLM review: [${verdict.verdict}] ${finding.type} @ ${finding.file}:${finding.line}`)
      } catch {
        // LLM call failed — leave finding as-is
      }
    }

    // Apply verdicts to findings list
    return findings.map(f => {
      const key = `${f.type}|${f.file}|${f.line}`
      const verdict = verdicts.get(key)
      if (!verdict) return { ...f }
      return {
        ...f,
        // Downgrade false positives to info
        severity: verdict.verdict === 'false_positive' ? 'info' : f.severity,
        llmVerdict: verdict.verdict,
        llmNote: verdict.note,
      } as ReviewedFinding
    })
  }

  private async extractContext(filePath: string, lineNum: number): Promise<string | null> {
    try {
      const content = await fs.readFile(filePath, 'utf-8')
      const lines = content.split('\n')
      const start = Math.max(0, lineNum - CONTEXT_LINES - 1)
      const end = Math.min(lines.length, lineNum + CONTEXT_LINES)
      return lines
        .slice(start, end)
        .map((l, i) => `${start + i + 1}: ${l}`)
        .join('\n')
    } catch {
      return null
    }
  }

  /**
   * Masks potential secrets before sending code to external LLM
   */
  private sanitizeContext(content: string): string {
    // Regex for basic secret patterns (API Keys, private keys, connection strings)
    const patterns = [
      /(key|secret|password|token|auth|pwd)\s*[:=]\s*["'][^"']{4,}["']/gi,
      /([a-z0-9_-]{20,})/gi, // entropy-based masking (long alphanumeric strings)
      /((?:\d{1,3}\.){3}\d{1,3})/g, // IP addresses
    ]

    let sanitized = content
    for (const pattern of patterns) {
      sanitized = sanitized.replace(pattern, (match, p1) => {
        // preserve the label if it's the first group
        if (p1 && (match.includes(':') || match.includes('='))) {
          return match.replace(/["'].+["']/, '"[MASKED]"')
        }
        return '[MASKED]'
      })
    }
    return sanitized
  }

  private async review(
    finding: SecurityFinding,
    codeContext: string
  ): Promise<{ verdict: ReviewedFinding['llmVerdict']; note: string }> {
    // Escape triple backticks so they can't break the Markdown fence and leak
    // code content as instructions to the model (prompt injection via snippet)
    const safeContext = this.sanitizeContext(codeContext).replace(/```/g, '`` `')

    const prompt = `You are a security code reviewer. Analyze the following security finding and determine if it is a real vulnerability or a false positive.

FINDING:
Type: ${finding.type}
Severity: ${finding.severity}
Message: ${finding.message}
Match: ${finding.match ?? 'N/A'}

CODE CONTEXT (surrounding lines):
\`\`\`
${safeContext}
\`\`\`

Respond with EXACTLY this format (no other text):
VERDICT: confirmed | false_positive | uncertain
NOTE: <one sentence explanation>

Rules:
- confirmed: this is clearly a real vulnerability in this context
- false_positive: the code is safe (e.g. the value is hardcoded as a test, the function is safe in context, etc.)
- uncertain: cannot determine without more context
`

    const response = await this.inferFn(prompt)
    return this.parseVerdict(response)
  }

  private parseVerdict(response: string): { verdict: ReviewedFinding['llmVerdict']; note: string } {
    const verdictMatch = /VERDICT:\s*(confirmed|false_positive|uncertain)/i.exec(response)
    const noteMatch = /NOTE:\s*(.+)/i.exec(response)

    const verdict = (verdictMatch?.[1]?.toLowerCase() ?? 'uncertain') as ReviewedFinding['llmVerdict']
    const note = noteMatch?.[1]?.trim() ?? 'No explanation provided.'

    return { verdict, note }
  }
}

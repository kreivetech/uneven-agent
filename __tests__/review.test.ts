import { describe, it, expect } from '@jest/globals'
import { parseDiffStats, buildReviewPrompt, MAX_DIFF_CHARS } from '../src/cli/commands/review.js'

// ─── parseDiffStats ───────────────────────────────────────────────────────────

describe('parseDiffStats', () => {
  const SAMPLE_DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1234567..abcdefg 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,5 +1,7 @@
 const x = 1
-const y = 2
-const z = 3
+const y = 20
+const z = 30
+const w = 40
diff --git a/src/utils.ts b/src/utils.ts
index 1111111..2222222 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -10,3 +10,2 @@
 export function foo() {}
-export function bar() {}
`

  it('counts unique changed files from +++ b/ headers', () => {
    const stats = parseDiffStats(SAMPLE_DIFF)
    expect(stats.filesChanged).toBe(2)
  })

  it('counts added lines (+ but not +++)', () => {
    const stats = parseDiffStats(SAMPLE_DIFF)
    expect(stats.linesAdded).toBe(3)
  })

  it('counts removed lines (- but not ---)', () => {
    const stats = parseDiffStats(SAMPLE_DIFF)
    expect(stats.linesRemoved).toBe(3)
  })

  it('returns zeros for empty diff', () => {
    expect(parseDiffStats('')).toEqual({ filesChanged: 0, linesAdded: 0, linesRemoved: 0 })
  })

  it('does not count +++ or --- header lines as code changes', () => {
    const diff = `--- a/file.ts\n+++ b/file.ts\n+added line\n-removed line\n`
    const stats = parseDiffStats(diff)
    expect(stats.linesAdded).toBe(1)
    expect(stats.linesRemoved).toBe(1)
  })

  it('deduplicates the same file appearing in multiple hunks', () => {
    const diff = `+++ b/src/app.ts\n+line\n+++ b/src/app.ts\n+another\n`
    const stats = parseDiffStats(diff)
    expect(stats.filesChanged).toBe(1)
  })
})

// ─── buildReviewPrompt ────────────────────────────────────────────────────────

describe('buildReviewPrompt', () => {
  it('includes the diff in the prompt', () => {
    const diff = 'diff --git a/x.ts b/x.ts\n+const x = 1'
    const result = buildReviewPrompt(diff, '')
    expect(result).toContain(diff)
  })

  it('includes context section when context is provided', () => {
    const result = buildReviewPrompt('diff', 'Fixes auth bug in login flow')
    expect(result).toContain('## Context')
    expect(result).toContain('Fixes auth bug in login flow')
  })

  it('omits context section when context is empty', () => {
    const result = buildReviewPrompt('diff', '')
    expect(result).not.toContain('## Context')
  })

  it('truncates diff exceeding MAX_DIFF_CHARS', () => {
    const longDiff = '+' + 'a'.repeat(MAX_DIFF_CHARS + 500)
    const result = buildReviewPrompt(longDiff, '')
    expect(result).toContain('[diff truncated')
    expect(result.length).toBeLessThan(longDiff.length + 2000)
  })

  it('does not truncate diff within MAX_DIFF_CHARS', () => {
    const shortDiff = '+const x = 1'
    const result = buildReviewPrompt(shortDiff, '')
    expect(result).not.toContain('[diff truncated')
    expect(result).toContain(shortDiff)
  })

  it('includes required severity and category labels', () => {
    const result = buildReviewPrompt('diff', '')
    expect(result).toContain('CRITICAL')
    expect(result).toContain('HIGH')
    expect(result).toContain('security')
    expect(result).toContain('bug')
  })

  it('includes verdict section instruction', () => {
    const result = buildReviewPrompt('diff', '')
    expect(result).toContain('## Verdict')
    expect(result).toContain('APPROVE')
    expect(result).toContain('REQUEST CHANGES')
  })
})

describe('MAX_DIFF_CHARS', () => {
  it('is a positive integer', () => {
    expect(MAX_DIFF_CHARS).toBeGreaterThan(0)
    expect(Number.isInteger(MAX_DIFF_CHARS)).toBe(true)
  })
})

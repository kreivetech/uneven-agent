/**
 * Data Security types and interfaces
 */

export interface SecurityPolicy {
  /**
   * Maximum number of rows allowed to be processed in a single analysis.
   */
  maxRowsPerAnalysis?: number

  /**
   * Maximum time (ms) allowed for a single analysis execution.
   */
  maxAnalysisDurationMs?: number

  /**
   * Column name patterns (case-insensitive) that are always blocked.
   * Supports exact match and simple wildcard (*) prefix/suffix.
   */
  blockedColumns?: string[]

  /**
   * Table names (exact, case-insensitive) whose entire schema is hidden.
   */
  blockedTables?: string[]

  /**
   * Value patterns — if a result cell matches these regex patterns it is redacted.
   */
  sensitiveValuePatterns?: RegExp[]

  /**
   * When true, the security report is appended to query output.
   */
  reportRedactions?: boolean
}

export interface AuditResult {
  /** True when the SQL or result was modified */
  wasBlocked: boolean
  /** Human-readable list of what was blocked and why */
  reasons: string[]
}

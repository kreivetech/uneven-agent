/**
 * Types and interfaces for the Data Security and Audit engine.
 */

/**
 * Security policy configuration for data analysis.
 * Defines resource limits and sensitive information patterns.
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
   * Column name patterns (case-insensitive fuzzy match) that are always blocked.
   * Supports exact match and simple wildcard (*) prefix/suffix.
   */
  blockedColumns?: string[]

  /**
   * Table names (exact, case-insensitive) whose entire schema is hidden.
   */
  blockedTables?: string[]

  /**
   * Column name patterns that are visible to AI but redacted in final results.
   */
  maskedColumns?: string[]

  /**
   * Value patterns (Regex) — if a result cell matches these patterns it is redacted.
   */
  sensitiveValuePatterns?: RegExp[]

  /**
   * When true, the security audit results are included in the final report.
   */
  reportRedactions?: boolean
}

/**
 * Result of a security audit operation.
 */
export interface AuditResult {
  /** True when the SQL or result was modified due to security policy violations */
  wasBlocked: boolean
  /** Human-readable explanations of what was blocked and why */
  reasons: string[]
}

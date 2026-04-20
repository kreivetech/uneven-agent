export interface SecurityPolicy {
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

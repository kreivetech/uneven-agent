/**
 * Common types and primitives shared across multiple analysis modules.
 */

/**
 * Standard severity levels for security findings and network alerts.
 */
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/**
 * Overall risk level for analysis summaries.
 */
export type RiskLevel = Severity | 'none';

/**
 * Minimal logger interface for consistent logging across modules.
 */
export interface Logger {
  info(msg: string): void;
  error(msg: string): void;
  warn(msg: string): void;
  debug?(msg: string): void;
}

/**
 * Generic security context for analysis orchestration.
 */
export interface SecurityContext {
  projectRoot: string;
  projectId?: string;
  reportPath?: string;
  [key: string]: any;
}

/**
 * Common structure for any security-related finding.
 */
export interface BaseFinding {
  severity: Severity;
  message: string;
  recommendation: string;
  cvss?: number;
}

/**
 * Detailed security finding with file location and match context.
 */
export interface SecurityFinding extends BaseFinding {
  type: string;
  file?: string;
  line?: number;
  /** Raw matched text (truncated) — used for identification */
  match?: string;
}

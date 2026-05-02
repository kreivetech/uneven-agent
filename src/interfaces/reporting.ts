/**
 * Reporting Interfaces — defining contracts for security report generation.
 */

export type ReportFormat = 'md' | 'html' | 'both'

export interface ReportOptions {
  format?: ReportFormat
  outputDir?: string
  projectName?: string
  target?: string
}

export interface ReportResult {
  mdPath?: string
  htmlPath?: string
}

/**
 * Dependency Audit Interfaces — standardizing vulnerability reports across the engine.
 */

export type VulnSeverity = 'critical' | 'high' | 'moderate' | 'low' | 'info'

export interface DepVulnerability {
  name: string
  severity: VulnSeverity
  isDirect: boolean
  range: string
  fixAvailable: boolean | { name: string; version: string; isSemVerMajor: boolean }
  via: any[]
}

export interface DepAuditResult {
  vulnerabilities: DepVulnerability[]
  skipped: boolean
  error?: string
}

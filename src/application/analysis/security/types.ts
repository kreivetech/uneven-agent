/**
 * Security Finding — Unified across all scanners.
 */
export interface SecurityFinding {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
  type: string
  file?: string
  line?: number
  message: string
  recommendation: string
  cvss?: number
  /** Raw matched text (truncated) — used for dedup */
  match?: string
}

/** File extensions to scan for security vulnerabilities. */
export const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx',
  '.py', '.rb', '.go', '.rs', '.java', '.php',
  '.env', '.env.local', '.env.development', '.env.production',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.conf',
  '.sh', '.bash', '.zsh',
])

/** Maximum file size to scan (skip files > 500 KB). */
export const MAX_FILE_SIZE = 500 * 1024

/** Directories skipped during recursive file collection. */
export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build',
  '.next', '.nuxt', 'coverage', '__pycache__', 'target', 'vendor',
])

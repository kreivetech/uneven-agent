import { SecurityPolicy } from '../interfaces/data-security.js'

/**
 * Default security policy used across the application to detect 
 * and redact sensitive information during analysis.
 */
export const DEFAULT_POLICY: SecurityPolicy = {
  maxRowsPerAnalysis: 1000,
  maxAnalysisDurationMs: 30000,
  
  // Sensitive column name patterns (case-insensitive fuzzy match)
  blockedColumns: [
    'password', 'passwd', 'secret', 'token', 'key', 'hash', 'salt',
    'credit_card', 'cc_number', 'cvv', 'ssn', 'social_security',
    'access_token', 'refresh_token', 'api_key', 'private_key',
    '*_cpf', '*_ssn', '*_pin', '*_cvv',
  ],

  // Tables that should never be introspected or queried
  blockedTables: [
    'sessions', 'user_sessions', 'oauth_tokens', 'refresh_tokens',
    'password_reset_tokens', 'api_keys', 'audit_logs', 'security_events',
    'mfa_codes', 'backup_codes', 'encryption_keys',
  ],

  /**
   * Patterns to detect sensitive values in raw data.
   * Includes hashes, tokens, PII (CPF), and credentials.
   */
  sensitiveValuePatterns: [
    // BCrypt / Argon2 / SCrypt hashes
    /^\$2[aby]\$\d{2}\$.{20,}$/,
    /^\$argon2/,
    /^\$s0\$/,
    
    // JSON Web Tokens (JWT)
    /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    
    // AWS Access Keys
    /^AKIA[0-9A-Z]{16}$/,
    
    // Brazilian CPF (###.###.###-## or 11 digits)
    /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/,
    
    // Credit card numbers (Luhn — 13-19 digits)
    /^(?:\d[ -]?){13,19}$/,
    
    // Private key headers (PEM format)
    /^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    
    // Generic long hex secrets (32+ hex chars)
    /^[0-9a-f]{32,}$/i,
  ],

  reportRedactions: true,
}

/**
 * Directories to skip during project-wide security scans.
 */
export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', '.uneven',
  'coverage', '.nyc_output', '__pycache__', '.pytest_cache',
  'vendor', '.cargo',
])

/**
 * File extensions recognized as text-based source code for scanning.
 */
export const TEXT_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'py', 'rb', 'php', 'go', 'java', 'rs',
  'sh', 'bash', 'zsh', 'ps1',
  'json', 'yaml', 'yml', 'toml',
])

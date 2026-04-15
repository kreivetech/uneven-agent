/**
 * DataSecurityContext — three-layer protection for the data analyst:
 *
 *  Layer 1 — Schema filter:
 *    Sensitive columns are REMOVED from the schema sent to the LLM.
 *    The model never sees them, so it cannot generate queries for them.
 *
 *  Layer 2 — SQL audit:
 *    After the LLM produces SQL (or the user edits it), every column reference
 *    is checked against the blocked list before execution is allowed.
 *    Also re-validates that no DML/DDL slipped through.
 *
 *  Layer 3 — Result masking:
 *    If a sensitive column somehow appears in results (edge case, direct SQL),
 *    its value is replaced with "***REDACTED***" before being shown or exported.
 *
 * Configuration is intentionally simple — a plain object so users can override
 * it per-project without writing code.
 */

import type { TableSchema, QueryResult } from './data-analyst.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SecurityPolicy {
  /**
   * Column name patterns (case-insensitive) that are always blocked.
   * Supports exact match and simple wildcard (*) prefix/suffix.
   * Default covers the most common PII / credential columns.
   */
  blockedColumns?: string[]

  /**
   * Table names (exact, case-insensitive) whose entire schema is hidden from
   * the LLM and whose rows are never returned to the user.
   * Useful for audit_logs, sessions, oauth_tokens, etc.
   */
  blockedTables?: string[]

  /**
   * Value patterns — if a result cell matches these regex patterns it is
   * redacted even if the column name was not in blockedColumns.
   * Useful for catching dynamically-aliased columns or raw credential values.
   */
  sensitiveValuePatterns?: RegExp[]

  /**
   * When true, the security report is appended to every query output so the
   * user knows exactly which columns/tables were hidden.
   */
  reportRedactions?: boolean
}

export interface AuditResult {
  /** True when the SQL or result was modified */
  wasBlocked: boolean
  /** Human-readable list of what was blocked and why */
  reasons: string[]
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

/**
 * Conservative default policy — blocks the most common PII / credential
 * column names. Users can extend or replace this.
 */
export const DEFAULT_POLICY: Required<SecurityPolicy> = {
  blockedColumns: [
    // Authentication & credentials
    'password', 'passwd', 'pwd', 'hash', 'password_hash', 'hashed_password',
    'secret', 'api_key', 'api_secret', 'token', 'access_token', 'refresh_token',
    'auth_token', 'bearer_token', 'jwt', 'session_token', 'session_id',
    'private_key', 'secret_key', 'encryption_key', 'signing_key',
    // PII — Brazil + international
    'cpf', 'rg', 'cnpj', 'ssn', 'sin', 'tax_id', 'national_id',
    'passport', 'passport_number', 'driver_license', 'drivers_license',
    // Payment
    'credit_card', 'card_number', 'cvv', 'cvv2', 'cvc', 'card_cvv',
    'pan', 'card_pan', 'expiry', 'card_expiry', 'pin',
    // Personal contact (opt-in to block)
    'date_of_birth', 'dob', 'birth_date', 'birthdate',
    // OAuth / MFA
    'oauth_token', 'oauth_secret', 'totp_secret', 'mfa_secret',
    'recovery_code', 'backup_code',
    // Wildcards — any column ending with these suffixes
    '*_password', '*_secret', '*_token', '*_key', '*_hash',
    '*_cpf', '*_ssn', '*_pin', '*_cvv',
  ],

  blockedTables: [
    'sessions', 'user_sessions', 'oauth_tokens', 'refresh_tokens',
    'password_reset_tokens', 'api_keys', 'audit_logs', 'security_events',
    'mfa_codes', 'backup_codes', 'encryption_keys',
  ],

  sensitiveValuePatterns: [
    // bcrypt / argon2 / scrypt hashes
    /^\$2[aby]\$\d{2}\$.{20,}$/,
    /^\$argon2/,
    /^\$s0\$/,
    // JWT
    /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    // AWS keys
    /^AKIA[0-9A-Z]{16}$/,
    // Brazilian CPF (###.###.###-## or 11 digits)
    /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/,
    // Credit card numbers (Luhn — 13-19 digits, optionally spaced)
    /^(?:\d[ -]?){13,19}$/,
    // Private key headers
    /^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    // Generic long hex secrets (32+ hex chars)
    /^[0-9a-f]{32,}$/i,
    // UUID used as token (paranoid — opt-in)
    // /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  ],

  reportRedactions: true,
}

// ─── DataSecurityContext ──────────────────────────────────────────────────────

export class DataSecurityContext {
  private policy: Required<SecurityPolicy>
  /** Compiled once at construction — never re-compiled per query */
  private columnPatterns: Array<{ col: string; rx: RegExp }> = []
  private tablePatterns: Array<{ table: string; rx: RegExp }> = []

  constructor(policy: Partial<SecurityPolicy> = {}) {
    this.policy = {
      blockedColumns: [
        ...DEFAULT_POLICY.blockedColumns,
        ...(policy.blockedColumns ?? []),
      ],
      blockedTables: [
        ...DEFAULT_POLICY.blockedTables,
        ...(policy.blockedTables ?? []),
      ],
      sensitiveValuePatterns: [
        ...DEFAULT_POLICY.sensitiveValuePatterns,
        ...(policy.sensitiveValuePatterns ?? []),
      ],
      reportRedactions: policy.reportRedactions ?? DEFAULT_POLICY.reportRedactions,
    }

    // Pre-compile all patterns once
    for (const col of this.policy.blockedColumns) {
      if (col.startsWith('*')) {
        const suffix = col.slice(1)
        // \w* (zero-or-more) instead of \w+ so a column whose name IS the
        // suffix (e.g. a column literally named "_password") is also matched.
        this.columnPatterns.push({ col, rx: new RegExp(`\\w*${escapeRegex(suffix)}\\b`, 'i') })
      } else {
        this.columnPatterns.push({ col, rx: new RegExp(`\\b${escapeRegex(col)}\\b`, 'i') })
      }
    }
    for (const table of this.policy.blockedTables) {
      this.tablePatterns.push({ table, rx: new RegExp(`\\b${escapeRegex(table)}\\b`, 'i') })
    }
  }

  // ── Layer 1: Schema filter ──────────────────────────────────────────────────

  /**
   * Returns a copy of the schema with sensitive tables and columns removed.
   * This is what the LLM sees — it cannot reference what it cannot see.
   */
  filterSchema(schema: TableSchema[]): { filtered: TableSchema[]; audit: AuditResult } {
    const reasons: string[] = []
    const filtered: TableSchema[] = []

    for (const table of schema) {
      if (this.isBlockedTable(table.name)) {
        reasons.push(`Table '${table.name}' is hidden (matches blocked table list)`)
        continue
      }

      const allowedCols = table.columns.filter(col => {
        if (this.isBlockedColumn(col.name)) {
          reasons.push(`Column '${table.name}.${col.name}' is hidden (matches sensitive column pattern)`)
          return false
        }
        return true
      })

      filtered.push({ ...table, columns: allowedCols })
    }

    return {
      filtered,
      audit: { wasBlocked: reasons.length > 0, reasons },
    }
  }

  // ── Layer 2: SQL audit ──────────────────────────────────────────────────────

  /**
   * Inspects generated SQL for any reference to blocked columns or tables.
   * Also re-validates SELECT-only safety.
   * Returns the list of violations — caller decides whether to block or warn.
   */
  auditSQL(sql: string): AuditResult {
    const reasons: string[] = []
    const upper = sql.toUpperCase()

    // Re-check SELECT-only (belt-and-suspenders over isSafeQuery)
    const trimmed = sql.trim().replace(/\s+/g, ' ').toUpperCase()
    if (!/^(SELECT|WITH\s)/.test(trimmed)) {
      reasons.push('SQL does not start with SELECT or WITH — execution blocked')
    }

    const dml = /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE)\b/
    if (dml.test(upper)) {
      reasons.push('SQL contains a DML/DDL keyword — execution blocked')
    }

    // Check for blocked table names (pre-compiled)
    for (const { table, rx } of this.tablePatterns) {
      if (rx.test(sql)) {
        reasons.push(`SQL references blocked table '${table}'`)
      }
    }

    // Check for blocked column names (pre-compiled)
    for (const { col, rx } of this.columnPatterns) {
      const match = sql.match(rx)
      if (match) {
        if (col.startsWith('*')) {
          reasons.push(`SQL references column matching blocked pattern '${col}': found '${match[0]}'`)
        } else {
          reasons.push(`SQL references blocked column '${col}'`)
        }
      }
    }

    return { wasBlocked: reasons.length > 0, reasons }
  }

  // ── Layer 3: Result masking ─────────────────────────────────────────────────

  /**
   * Scans every cell of a QueryResult and replaces sensitive values with
   * "***REDACTED***". Returns the sanitized result and an audit trail.
   */
  maskResult(result: QueryResult): { masked: QueryResult; audit: AuditResult } {
    const reasons: string[] = []
    const maskedRows: Record<string, unknown>[] = []

    for (const row of result.rows) {
      const maskedRow: Record<string, unknown> = {}

      for (const col of result.columns) {
        const value = row[col]

        // Column name check (catches aliased columns that slipped through)
        if (this.isBlockedColumn(col)) {
          maskedRow[col] = '***REDACTED***'
          if (!reasons.some(r => r.includes(col))) {
            reasons.push(`Column '${col}' redacted (blocked column name)`)
          }
          continue
        }

        // Value pattern check
        if (value !== null && value !== undefined) {
          const str = String(value)
          const matchedPattern = this.policy.sensitiveValuePatterns.find(p => p.test(str))
          if (matchedPattern) {
            maskedRow[col] = '***REDACTED***'
            if (!reasons.some(r => r.includes(`'${col}' value`))) {
              reasons.push(`Column '${col}' value redacted (matches sensitive value pattern)`)
            }
            continue
          }
        }

        maskedRow[col] = value
      }

      maskedRows.push(maskedRow)
    }

    return {
      masked: { ...result, rows: maskedRows },
      audit: { wasBlocked: reasons.length > 0, reasons },
    }
  }

  // ── Utility ─────────────────────────────────────────────────────────────────

  /**
   * Build the security section injected into the LLM prompt.
   * Tells the model which columns it must never include in its output.
   */
  buildPromptRules(): string {
    const exactCols = this.policy.blockedColumns.filter(c => !c.startsWith('*'))
    const wildcards = this.policy.blockedColumns.filter(c => c.startsWith('*'))

    const lines = [
      'SECURITY RULES — you MUST follow these unconditionally:',
      '- NEVER SELECT: ' + exactCols.slice(0, 30).join(', '),
      wildcards.length > 0
        ? '- NEVER SELECT any column whose name ends with: ' + wildcards.map(w => w.slice(1)).join(', ')
        : '',
      '- NEVER query these tables: ' + this.policy.blockedTables.join(', '),
      '- If the user request requires any of the above, respond with: SECURITY_BLOCKED',
    ].filter(Boolean)

    return lines.join('\n')
  }

  getPolicy(): Required<SecurityPolicy> { return this.policy }

  // ── Private ──────────────────────────────────────────────────────────────────

  private isBlockedColumn(name: string): boolean {
    const lower = name.toLowerCase()
    return this.policy.blockedColumns.some(pattern => {
      if (pattern.startsWith('*')) {
        return lower.endsWith(pattern.slice(1).toLowerCase())
      }
      return lower === pattern.toLowerCase()
    })
  }

  private isBlockedTable(name: string): boolean {
    return this.policy.blockedTables.some(t => t.toLowerCase() === name.toLowerCase())
  }
}

// ─── Pure helper ─────────────────────────────────────────────────────────────

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

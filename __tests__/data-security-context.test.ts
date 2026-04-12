import { DataSecurityContext, DEFAULT_POLICY, TableSchema, QueryResult } from '../src/application/index.js'

describe('DataSecurityContext', () => {
  let ctx: DataSecurityContext

  beforeEach(() => {
    ctx = new DataSecurityContext()
  })

  // ── Layer 1: Schema filter ───────────────────────────────────────────────────

  describe('filterSchema()', () => {
    const schema: TableSchema[] = [
      {
        name: 'users',
        rowCount: 1000,
        columns: [
          { name: 'id', type: 'integer', nullable: false },
          { name: 'email', type: 'varchar', nullable: false },
          { name: 'password_hash', type: 'varchar', nullable: false },
          { name: 'cpf', type: 'varchar', nullable: true },
          { name: 'created_at', type: 'timestamp', nullable: false },
        ],
      },
      {
        name: 'sessions',
        rowCount: 5000,
        columns: [
          { name: 'id', type: 'uuid', nullable: false },
          { name: 'token', type: 'varchar', nullable: false },
        ],
      },
      {
        name: 'orders',
        rowCount: 200,
        columns: [
          { name: 'id', type: 'integer', nullable: false },
          { name: 'total', type: 'numeric', nullable: false },
        ],
      },
    ]

    it('removes blocked tables entirely', () => {
      const { filtered } = ctx.filterSchema(schema)
      expect(filtered.find((t: TableSchema) => t.name === 'sessions')).toBeUndefined()
    })

    it('removes blocked columns from allowed tables', () => {
      const { filtered } = ctx.filterSchema(schema)
      const users = filtered.find((t: TableSchema) => t.name === 'users')!
      expect(users).toBeDefined()
      expect(users.columns.find((c: any) => c.name === 'password_hash')).toBeUndefined()
      expect(users.columns.find((c: any) => c.name === 'cpf')).toBeUndefined()
    })

    it('keeps allowed columns', () => {
      const { filtered } = ctx.filterSchema(schema)
      const users = filtered.find((t: TableSchema) => t.name === 'users')!
      expect(users.columns.find((c: any) => c.name === 'id')).toBeDefined()
      expect(users.columns.find((c: any) => c.name === 'email')).toBeDefined()
      expect(users.columns.find((c: any) => c.name === 'created_at')).toBeDefined()
    })

    it('keeps non-sensitive tables intact', () => {
      const { filtered } = ctx.filterSchema(schema)
      const orders = filtered.find((t: TableSchema) => t.name === 'orders')!
      expect(orders.columns).toHaveLength(2)
    })

    it('reports audit reasons', () => {
      const { audit } = ctx.filterSchema(schema)
      expect(audit.wasBlocked).toBe(true)
      expect(audit.reasons.length).toBeGreaterThanOrEqual(3)
      expect(audit.reasons.some((r: string) => r.includes('sessions'))).toBe(true)
      expect(audit.reasons.some((r: string) => r.includes('password_hash'))).toBe(true)
    })
  })

  // ── Layer 2: SQL audit ───────────────────────────────────────────────────────

  describe('auditSQL()', () => {
    it('blocks SELECT with password_hash column', () => {
      const { wasBlocked, reasons } = ctx.auditSQL('SELECT id, email, password_hash FROM users')
      expect(wasBlocked).toBe(true)
      expect(reasons.some((r: string) => r.includes('password_hash'))).toBe(true)
    })

    it('allows safe SELECT', () => {
      const { wasBlocked } = ctx.auditSQL('SELECT id, email, created_at FROM users')
      expect(wasBlocked).toBe(false)
    })

    it('blocks INSERT', () => {
      const { wasBlocked } = ctx.auditSQL("INSERT INTO users (email) VALUES ('x')")
      expect(wasBlocked).toBe(true)
    })

    it('blocks UPDATE', () => {
      const { wasBlocked } = ctx.auditSQL('UPDATE users SET email = ? WHERE id = 1')
      expect(wasBlocked).toBe(true)
    })

    it('blocks DROP TABLE', () => {
      const { wasBlocked } = ctx.auditSQL('DROP TABLE users')
      expect(wasBlocked).toBe(true)
    })

    it('blocks reference to blocked table', () => {
      const { wasBlocked } = ctx.auditSQL('SELECT * FROM sessions WHERE id = 1')
      expect(wasBlocked).toBe(true)
    })

    it('blocks wildcard column suffix (*_token)', () => {
      const { wasBlocked } = ctx.auditSQL('SELECT id, auth_token FROM users')
      expect(wasBlocked).toBe(true)
    })

    it('allows WITH (CTE) SELECT', () => {
      const { wasBlocked } = ctx.auditSQL('WITH top AS (SELECT id FROM orders LIMIT 10) SELECT * FROM top')
      expect(wasBlocked).toBe(false)
    })
  })

  // ── Layer 3: Result masking ──────────────────────────────────────────────────

  describe('maskResult()', () => {
    const makeResult = (rows: Record<string, unknown>[]): QueryResult => ({
      columns: Object.keys(rows[0] ?? {}),
      rows,
      rowCount: rows.length,
      durationMs: 10,
    })

    it('redacts blocked column name', () => {
      const result = makeResult([{ id: 1, email: 'a@b.com', password_hash: '$2b$12$abc' }])
      const { masked } = ctx.maskResult(result)
      expect(masked.rows[0]['password_hash']).toBe('***REDACTED***')
      expect(masked.rows[0]['email']).toBe('a@b.com')
    })

    it('redacts bcrypt hash by value pattern', () => {
      const result = makeResult([{ id: 1, secret_col: '$2b$12$VeryLongBcryptHashXYZABCDEFGHIJKLMNOPQRSTUVWX' }])
      const { masked } = ctx.maskResult(result)
      expect(masked.rows[0]['secret_col']).toBe('***REDACTED***')
    })

    it('redacts JWT token by value pattern', () => {
      const result = makeResult([{ id: 1, data: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123def456' }])
      const { masked } = ctx.maskResult(result)
      expect(masked.rows[0]['data']).toBe('***REDACTED***')
    })

    it('does not redact normal values', () => {
      const result = makeResult([{ id: 1, name: 'João', total: 1500 }])
      const { masked, audit } = ctx.maskResult(result)
      expect(masked.rows[0]['name']).toBe('João')
      expect(audit.wasBlocked).toBe(false)
    })

    it('reports redaction audit trail', () => {
      const result = makeResult([{ id: 1, cpf: '123.456.789-00' }])
      const { audit } = ctx.maskResult(result)
      expect(audit.wasBlocked).toBe(true)
    })
  })

  // ── Custom policy ────────────────────────────────────────────────────────────

  describe('custom policy extension', () => {
    it('adds extra blocked columns on top of defaults', () => {
      const custom = new DataSecurityContext({ blockedColumns: ['salary', 'internal_notes'] })
      const { wasBlocked } = custom.auditSQL('SELECT id, salary FROM employees')
      expect(wasBlocked).toBe(true)
    })

    it('adds extra blocked tables', () => {
      const custom = new DataSecurityContext({ blockedTables: ['hr_records'] })
      const { filtered } = custom.filterSchema([
        { name: 'hr_records', columns: [{ name: 'id', type: 'integer', nullable: false }] },
      ])
      expect(filtered).toHaveLength(0)
    })
  })

  // ── Prompt rules ─────────────────────────────────────────────────────────────

  describe('buildPromptRules()', () => {
    it('contains SECURITY RULES header', () => {
      const rules = ctx.buildPromptRules()
      expect(rules).toContain('SECURITY RULES')
    })

    it('mentions NEVER SELECT', () => {
      const rules = ctx.buildPromptRules()
      expect(rules).toContain('NEVER SELECT')
    })

    it('mentions SECURITY_BLOCKED escape hatch', () => {
      const rules = ctx.buildPromptRules()
      expect(rules).toContain('SECURITY_BLOCKED')
    })
  })

  // ── Default policy ───────────────────────────────────────────────────────────

  describe('DEFAULT_POLICY', () => {
    it('blocks common credential columns', () => {
      const cols = ['password', 'passwd', 'api_key', 'token', 'cpf', 'cvv']
      cols.forEach(col => {
        expect(DEFAULT_POLICY.blockedColumns).toContain(col)
      })
    })

    it('blocks common sensitive tables', () => {
      expect(DEFAULT_POLICY.blockedTables).toContain('sessions')
      expect(DEFAULT_POLICY.blockedTables).toContain('oauth_tokens')
    })

    it('has sensitive value patterns', () => {
      expect(DEFAULT_POLICY.sensitiveValuePatterns.length).toBeGreaterThan(0)
    })
  })
})

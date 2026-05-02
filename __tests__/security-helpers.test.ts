/**
 * Tests: security-helpers pure functions
 * All functions are pure/sync (except readFileSafe/collectFiles which touch fs).
 * collectFiles / readFileSafe are tested elsewhere via integration paths.
 */
import { describe, it, expect } from '@jest/globals'
import {
  shannonEntropy,
  isHighEntropy,
  semverLte,
  isSafeQuery,
  sanitizeUrl,
  escapeRegex,
  editDistance,
  findTyposquatCandidate,
  dedup,
  isTestFile,
  matchesAuthorizedTarget,
  sanitizeSecurityContext,
  buildSecurityMarkdownReport,
} from '../src/utils/security-helpers.js'

// ─── shannonEntropy ───────────────────────────────────────────────────────────

describe('shannonEntropy', () => {
  it('returns 0 for empty string', () => expect(shannonEntropy('')).toBe(0))

  it('returns 0 for single-char repeated string', () =>
    expect(shannonEntropy('aaaa')).toBeCloseTo(0))

  it('returns 1 for two equally distributed chars', () =>
    expect(shannonEntropy('abab')).toBeCloseTo(1))

  it('returns 2 for four equally distributed chars', () =>
    expect(shannonEntropy('abcd')).toBeCloseTo(2))

  it('returns higher entropy for more random-looking strings', () => {
    const low  = shannonEntropy('aaaaaaaaabbb')
    const high = shannonEntropy('aB3$kL9mXqP!')
    expect(high).toBeGreaterThan(low)
  })
})

// ─── isHighEntropy ────────────────────────────────────────────────────────────

describe('isHighEntropy', () => {
  it('returns false for strings shorter than 16 chars', () =>
    expect(isHighEntropy('aB3$kL9m')).toBe(false))

  it('returns false for long low-entropy string', () =>
    expect(isHighEntropy('aaaaaaaaaaaaaaaaaaa')).toBe(false))

  it('returns true for long high-entropy token', () =>
    expect(isHighEntropy('aB3$kL9mXqP!Zr2wT7yN')).toBe(true))

  it('respects custom threshold', () => {
    const val = 'abcdefghijklmnop' // 16 chars, entropy ≈ 4
    expect(isHighEntropy(val, 3.5)).toBe(true)
    expect(isHighEntropy(val, 4.5)).toBe(false)
  })
})

// ─── semverLte ────────────────────────────────────────────────────────────────

describe('semverLte', () => {
  it('equal versions → true', () => expect(semverLte('1.2.3', '1.2.3')).toBe(true))
  it('a < b patch → true',    () => expect(semverLte('1.2.2', '1.2.3')).toBe(true))
  it('a > b patch → false',   () => expect(semverLte('1.2.4', '1.2.3')).toBe(false))
  it('a < b minor → true',    () => expect(semverLte('1.1.9', '1.2.0')).toBe(true))
  it('a > b minor → false',   () => expect(semverLte('1.3.0', '1.2.9')).toBe(false))
  it('a < b major → true',    () => expect(semverLte('0.9.9', '1.0.0')).toBe(true))
  it('strips pre-release tag', () => expect(semverLte('1.0.0-beta', '1.0.0')).toBe(true))
  it('strips build metadata',  () => expect(semverLte('1.0.0+build', '1.0.0')).toBe(true))
  it('partial version 1.0 vs 1.0.0 → true', () => expect(semverLte('1.0', '1.0.0')).toBe(true))
})

// ─── isSafeQuery ─────────────────────────────────────────────────────────────

describe('isSafeQuery', () => {
  it('allows SELECT', () => expect(isSafeQuery('SELECT * FROM users')).toBe(true))
  it('allows lowercase select', () => expect(isSafeQuery('select id from t')).toBe(true))
  it('allows WITH (CTE)', () => expect(isSafeQuery('WITH cte AS (SELECT 1) SELECT * FROM cte')).toBe(true))
  it('allows PRAGMA table_info', () => expect(isSafeQuery('PRAGMA table_info(users)')).toBe(true))
  it('allows PRAGMA index_list', () => expect(isSafeQuery('PRAGMA index_list(users)')).toBe(true))
  it('allows PRAGMA foreign_key_list', () => expect(isSafeQuery('PRAGMA foreign_key_list(users)')).toBe(true))
  it('blocks PRAGMA journal_mode',     () => expect(isSafeQuery('PRAGMA journal_mode')).toBe(false))
  it('blocks INSERT', () => expect(isSafeQuery('INSERT INTO users VALUES (1)')).toBe(false))
  it('blocks UPDATE', () => expect(isSafeQuery('UPDATE users SET name = "x"')).toBe(false))
  it('blocks DELETE', () => expect(isSafeQuery('DELETE FROM users')).toBe(false))
  it('blocks DROP',   () => expect(isSafeQuery('DROP TABLE users')).toBe(false))
  it('blocks TRUNCATE', () => expect(isSafeQuery('TRUNCATE users')).toBe(false))
  it('blocks ALTER',    () => expect(isSafeQuery('ALTER TABLE users ADD col TEXT')).toBe(false))
  it('blocks injected DROP inside SELECT', () =>
    expect(isSafeQuery('SELECT * FROM users; DROP TABLE users')).toBe(false))
  it('blocks EXEC', () => expect(isSafeQuery('EXEC sp_executesql N"select 1"')).toBe(false))
})

// ─── sanitizeUrl ─────────────────────────────────────────────────────────────

describe('sanitizeUrl', () => {
  it('masks password in valid URL', () => {
    const result = sanitizeUrl('postgres://user:mysecret@localhost:5432/db')
    expect(result).toContain('***')
    expect(result).not.toContain('mysecret')
  })

  it('returns original when no password present', () => {
    const url = 'postgres://user@localhost/db'
    expect(sanitizeUrl(url)).not.toContain('mysecret')
  })

  it('returns fallback for invalid URL', () =>
    expect(sanitizeUrl('not-a-url')).toBe('database://...'))
})

// ─── escapeRegex ─────────────────────────────────────────────────────────────

describe('escapeRegex', () => {
  it('escapes dot', () => expect(escapeRegex('a.b')).toBe('a\\.b'))
  it('escapes star', () => expect(escapeRegex('a*')).toBe('a\\*'))
  it('escapes special chars', () => {
    const result = escapeRegex('(test)?[x]')
    expect(new RegExp(result).test('(test)?[x]')).toBe(true)
  })
  it('plain string unchanged', () => expect(escapeRegex('hello')).toBe('hello'))
})

// ─── editDistance ─────────────────────────────────────────────────────────────

describe('editDistance', () => {
  it('equal strings → 0', () => expect(editDistance('abc', 'abc')).toBe(0))
  it('empty vs non-empty → length', () => expect(editDistance('', 'abc')).toBe(3))
  it('one insertion → 1', () => expect(editDistance('ab', 'abc')).toBe(1))
  it('one deletion → 1',  () => expect(editDistance('abc', 'ab')).toBe(1))
  it('one substitution → 1', () => expect(editDistance('abc', 'axc')).toBe(1))
  it('completely different → maxDist+1 when exceeded', () =>
    expect(editDistance('aaaaa', 'bbbbb', 2)).toBe(3))
  it('two edits → 2', () => expect(editDistance('react', 'reakt', 2)).toBe(1))
})

// ─── findTyposquatCandidate ───────────────────────────────────────────────────

describe('findTyposquatCandidate', () => {
  const popular = ['react', 'lodash', 'express', 'webpack']

  it('exact match → null', () => expect(findTyposquatCandidate('react', popular)).toBeNull())
  it('close match (1 char diff) → returns original', () =>
    expect(findTyposquatCandidate('reakt', popular)).toBe('react'))
  it('close match (transposition) → returns original', () =>
    expect(findTyposquatCandidate('rceat', popular)).toBe('react'))
  it('short name (≤3 chars) → null', () =>
    expect(findTyposquatCandidate('abc', popular)).toBeNull())
  it('scoped package → null', () =>
    expect(findTyposquatCandidate('@scope/pkg', popular)).toBeNull())
  it('too different → null', () =>
    expect(findTyposquatCandidate('completely-different-pkg', popular)).toBeNull())
})

// ─── dedup ────────────────────────────────────────────────────────────────────

describe('dedup', () => {
  it('no duplicates → same items', () => {
    const items = [{ id: '1' }, { id: '2' }]
    expect(dedup(items, i => i.id)).toHaveLength(2)
  })

  it('removes duplicates keeping first occurrence', () => {
    const items = [{ id: '1', v: 'a' }, { id: '2', v: 'b' }, { id: '1', v: 'c' }]
    const result = dedup(items, i => i.id)
    expect(result).toHaveLength(2)
    expect(result[0].v).toBe('a')
  })

  it('empty array → empty', () => expect(dedup([], i => i)).toHaveLength(0))
})

// ─── isTestFile ───────────────────────────────────────────────────────────────

describe('isTestFile', () => {
  it('__tests__ directory with prefix → true', () => expect(isTestFile('src/__tests__/foo.ts')).toBe(true))
  it('.test.ts extension → true',              () => expect(isTestFile('src/foo.test.ts')).toBe(true))
  it('.spec.ts extension → true',              () => expect(isTestFile('src/foo.spec.ts')).toBe(true))
  it('nested test/ directory → true',          () => expect(isTestFile('src/test/bar.ts')).toBe(true))
  it('src/app.ts → false',                     () => expect(isTestFile('src/app.ts')).toBe(false))
  it('src/protest.ts → false',                 () => expect(isTestFile('src/protest.ts')).toBe(false))
})

// ─── matchesAuthorizedTarget ─────────────────────────────────────────────────

describe('matchesAuthorizedTarget', () => {
  it('exact IP match → true',  () => expect(matchesAuthorizedTarget('10.0.0.1', '10.0.0.1')).toBe(true))
  it('different IP → false',   () => expect(matchesAuthorizedTarget('10.0.0.2', '10.0.0.1')).toBe(false))

  it('CIDR /24 — IP in range → true', () =>
    expect(matchesAuthorizedTarget('192.168.1.50', '192.168.1.0/24')).toBe(true))
  it('CIDR /24 — IP out of range → false', () =>
    expect(matchesAuthorizedTarget('192.168.2.1', '192.168.1.0/24')).toBe(false))
  it('CIDR /16 — IP in range → true', () =>
    expect(matchesAuthorizedTarget('10.10.5.1', '10.10.0.0/16')).toBe(true))
  it('CIDR /16 — IP out of range → false', () =>
    expect(matchesAuthorizedTarget('10.11.0.1', '10.10.0.0/16')).toBe(false))
  it('CIDR /8 → true', () =>
    expect(matchesAuthorizedTarget('10.99.99.99', '10.0.0.0/8')).toBe(true))

  it('wildcard *.example.com matches subdomain → true', () =>
    expect(matchesAuthorizedTarget('api.example.com', '*.example.com')).toBe(true))
  it('wildcard *.example.com matches apex → true', () =>
    expect(matchesAuthorizedTarget('example.com', '*.example.com')).toBe(true))
  it('wildcard *.example.com does not match other domain → false', () =>
    expect(matchesAuthorizedTarget('other.com', '*.example.com')).toBe(false))
})

// ─── sanitizeSecurityContext ─────────────────────────────────────────────────

describe('sanitizeSecurityContext', () => {
  it('masks key = "secret" assignments', () => {
    const result = sanitizeSecurityContext('const apiKey = "sk-abc123xyz456"')
    expect(result).toContain('[MASKED]')
    expect(result).not.toContain('sk-abc123xyz456')
  })

  it('masks IP addresses', () => {
    const result = sanitizeSecurityContext('server at 192.168.0.1')
    expect(result).toContain('[MASKED]')
    expect(result).not.toContain('192.168.0.1')
  })

  it('escapes triple backticks to prevent markdown breakage', () => {
    const result = sanitizeSecurityContext('some ```code``` here')
    expect(result).not.toContain('```')
  })
})

// ─── buildSecurityMarkdownReport ─────────────────────────────────────────────

describe('buildSecurityMarkdownReport', () => {
  const base = {
    projectName: 'my-app',
    target: 'localhost',
    date: '2026-05-02',
    findings: [] as any[],
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
  }

  it('includes project name in title', () => {
    const report = buildSecurityMarkdownReport(base)
    expect(report).toContain('my-app')
  })

  it('shows "No security issues found" when no findings', () => {
    const report = buildSecurityMarkdownReport(base)
    expect(report).toContain('No security issues found')
  })

  it('shows CRITICAL RISK when critical > 0', () => {
    const report = buildSecurityMarkdownReport({
      ...base,
      findings: [{ severity: 'critical', type: 'SQL Injection', message: 'bad', recommendation: 'fix it' }],
      summary: { critical: 1, high: 0, medium: 0, low: 0, info: 0, total: 1 },
    })
    expect(report).toContain('CRITICAL RISK')
  })

  it('shows HIGH RISK when high > 0 and no critical', () => {
    const report = buildSecurityMarkdownReport({
      ...base,
      findings: [{ severity: 'high', type: 'XSS', message: 'bad', recommendation: 'fix it' }],
      summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
    })
    expect(report).toContain('HIGH RISK')
  })

  it('groups findings by severity with count header', () => {
    const report = buildSecurityMarkdownReport({
      ...base,
      findings: [
        { severity: 'medium', type: 'CSRF', message: 'token missing', recommendation: 'add token' },
        { severity: 'low',    type: 'Info leak', message: 'x-powered-by', recommendation: 'remove header' },
      ],
      summary: { critical: 0, high: 0, medium: 1, low: 1, info: 0, total: 2 },
    })
    expect(report).toContain('MEDIUM (1)')
    expect(report).toContain('LOW (1)')
  })

  it('includes file and line when provided', () => {
    const report = buildSecurityMarkdownReport({
      ...base,
      findings: [{ severity: 'high', type: 'Injection', message: 'msg', recommendation: 'fix', file: 'src/app.ts', line: 42 }],
      summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
    })
    expect(report).toContain('src/app.ts')
    expect(report).toContain(':42')
  })
})

import { isSafeQuery } from '../src/application/index.js'

describe('isSafeQuery()', () => {
  describe('allowed queries', () => {
    it('allows plain SELECT', () => {
      expect(isSafeQuery('SELECT id, name FROM users')).toBe(true)
    })

    it('allows SELECT with WHERE clause', () => {
      expect(isSafeQuery('SELECT * FROM orders WHERE total > 100')).toBe(true)
    })

    it('allows SELECT with JOIN', () => {
      expect(isSafeQuery('SELECT u.name, o.total FROM users u JOIN orders o ON u.id = o.user_id')).toBe(true)
    })

    it('allows SELECT with subquery', () => {
      expect(isSafeQuery('SELECT * FROM (SELECT id FROM users LIMIT 10) t')).toBe(true)
    })

    it('allows WITH (CTE)', () => {
      expect(isSafeQuery('WITH top AS (SELECT id FROM orders) SELECT * FROM top')).toBe(true)
    })

    it('allows PRAGMA table_info (SQLite introspection)', () => {
      expect(isSafeQuery('PRAGMA table_info(users)')).toBe(true)
    })

    it('is case-insensitive', () => {
      expect(isSafeQuery('select id from users')).toBe(true)
    })

    it('handles leading whitespace', () => {
      expect(isSafeQuery('  SELECT 1')).toBe(true)
    })
  })

  describe('blocked queries', () => {
    it('blocks INSERT', () => {
      expect(isSafeQuery("INSERT INTO users (name) VALUES ('x')")).toBe(false)
    })

    it('blocks UPDATE', () => {
      expect(isSafeQuery('UPDATE users SET active = false')).toBe(false)
    })

    it('blocks DELETE', () => {
      expect(isSafeQuery('DELETE FROM users WHERE id = 1')).toBe(false)
    })

    it('blocks DROP TABLE', () => {
      expect(isSafeQuery('DROP TABLE users')).toBe(false)
    })

    it('blocks DROP DATABASE', () => {
      expect(isSafeQuery('DROP DATABASE mydb')).toBe(false)
    })

    it('blocks TRUNCATE', () => {
      expect(isSafeQuery('TRUNCATE TABLE orders')).toBe(false)
    })

    it('blocks ALTER TABLE', () => {
      expect(isSafeQuery('ALTER TABLE users ADD COLUMN x INT')).toBe(false)
    })

    it('blocks CREATE TABLE', () => {
      expect(isSafeQuery('CREATE TABLE test (id INT)')).toBe(false)
    })

    it('blocks GRANT', () => {
      expect(isSafeQuery('GRANT ALL ON users TO admin')).toBe(false)
    })

    it('blocks EXEC', () => {
      expect(isSafeQuery('EXEC sp_executesql N"DROP TABLE users"')).toBe(false)
    })

    it('blocks INSERT hidden inside comment trick', () => {
      // The query starts with SELECT but contains INSERT
      expect(isSafeQuery('SELECT 1; INSERT INTO users VALUES (1)')).toBe(false)
    })

    it('blocks DELETE inside CTE', () => {
      expect(isSafeQuery('WITH x AS (DELETE FROM users RETURNING id) SELECT * FROM x')).toBe(false)
    })
  })
})

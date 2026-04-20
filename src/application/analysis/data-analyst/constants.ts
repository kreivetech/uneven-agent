// ─── Timeout budgets ──────────────────────────────────────────────────────────
export const DB_CONNECT_TIMEOUT_MS = 10_000   // initial connection + ping
export const DB_QUERY_TIMEOUT_MS   = 30_000   // any single SELECT
export const DB_SCHEMA_TIMEOUT_MS  = 20_000   // schema introspection (many tables)

// Maximum tables to introspect — prevents token overflow on large databases
export const SCHEMA_TABLE_LIMIT = 80

// LLM SQL generation table limit
export const GENERATE_TABLE_LIMIT = 40

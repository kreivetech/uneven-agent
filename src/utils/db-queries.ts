/**
 * SQL queries for database introspection and discovery.
 * Supports multiple database engines (PostgreSQL, MySQL, SQLite).
 */

/**
 * Detailed introspection for PostgreSQL.
 * Fetches tables, columns, types, and approximate row counts.
 */
export const POSTGRES_INTROSPECTION_QUERY = `
  SELECT
    t.table_name,
    c.column_name,
    c.data_type,
    c.is_nullable,
    s.n_live_tup AS row_count
  FROM information_schema.tables t
  JOIN information_schema.columns c
    ON t.table_name = c.table_name AND t.table_schema = c.table_schema
  LEFT JOIN pg_stat_user_tables s
    ON s.relname = t.table_name
  WHERE t.table_schema = 'public'
    AND t.table_type = 'BASE TABLE'
  ORDER BY t.table_name, c.ordinal_position
`;

/**
 * Detailed introspection for MySQL/MariaDB.
 * Requires the database/schema name as a parameter.
 */
export const MYSQL_INTROSPECTION_QUERY = `
  SELECT
    c.TABLE_NAME AS table_name,
    c.COLUMN_NAME AS column_name,
    c.DATA_TYPE AS data_type,
    c.IS_NULLABLE AS is_nullable,
    t.TABLE_ROWS AS row_count
  FROM information_schema.COLUMNS c
  JOIN information_schema.TABLES t
    ON c.TABLE_NAME = t.TABLE_NAME AND c.TABLE_SCHEMA = t.TABLE_SCHEMA
  WHERE c.TABLE_SCHEMA = ?
  ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION
`;

/**
 * List tables in SQLite.
 */
export const SQLITE_TABLES_QUERY = `
  SELECT name FROM sqlite_master 
  WHERE type = 'table' 
  AND name NOT LIKE 'sqlite_%'
`;

/**
 * Simple table discovery for PostgreSQL.
 */
export const POSTGRES_DISCOVER_TABLES_QUERY = `
  SELECT table_name 
  FROM information_schema.tables 
  WHERE table_schema = 'public' 
  AND table_type = 'BASE TABLE' 
  ORDER BY table_name
`;

/**
 * Simple table discovery for MySQL.
 */
export const MYSQL_DISCOVER_TABLES_QUERY = `
  SELECT TABLE_NAME 
  FROM information_schema.TABLES 
  WHERE TABLE_SCHEMA = ? 
  ORDER BY TABLE_NAME
`;

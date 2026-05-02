import { describe, it, expect } from '@jest/globals';
import { 
  POSTGRES_INTROSPECTION_QUERY, 
  MYSQL_INTROSPECTION_QUERY,
  SQLITE_TABLES_QUERY
} from '../src/utils/db-queries.js';

describe('DB Queries', () => {
  it('should have valid PostgreSQL introspection query', () => {
    expect(POSTGRES_INTROSPECTION_QUERY).toContain('information_schema.tables');
    expect(POSTGRES_INTROSPECTION_QUERY).toContain('pg_stat_user_tables');
  });

  it('should have valid MySQL introspection query with parameter placeholder', () => {
    expect(MYSQL_INTROSPECTION_QUERY).toContain('TABLE_SCHEMA = ?');
  });

  it('should have valid SQLite tables query', () => {
    expect(SQLITE_TABLES_QUERY).toContain('sqlite_master');
  });
});

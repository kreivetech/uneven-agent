export type DbType = 'postgresql' | 'mysql' | 'sqlite' | 'mongodb'

export interface ColumnInfo {
  name: string
  type: string
  nullable: boolean
}

export interface TableSchema {
  name: string
  columns: ColumnInfo[]
  /** Estimated row count from stats (may be approximate) */
  rowCount?: number
}

export interface QueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  durationMs: number
}

export interface GeneratedQuery {
  sql: string
  explanation: string
  /** True when LLM flagged it cannot generate a reliable query */
  cannotGenerate: boolean
}

/**
 * Interface for database-specific operations
 */
export interface DbAdapter {
  type: DbType
  connection: any
  connect(url: string): Promise<void>
  disconnect(): Promise<void>
  introspect(): Promise<TableSchema[]>
  discoverTables(): Promise<string[]>
  execute(sql: string): Promise<Record<string, unknown>[]>
}

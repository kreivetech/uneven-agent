/**
 * Types and interfaces for the Data Analyst engine.
 */

/**
 * Supported database types for the engine.
 */
export type DbType = 'postgresql' | 'mysql' | 'sqlite' | 'mongodb'

/**
 * Information about a single database column.
 */
export interface ColumnInfo {
  name: string
  type: string
  nullable: boolean
}

/**
 * Information about a foreign key relationship.
 */
export interface ForeignKey {
  column: string
  referencedTable: string
  referencedColumn: string
}

/**
 * Schema definition for a database table.
 */
export interface TableSchema {
  name: string
  columns: ColumnInfo[]
  /** Estimated row count from stats (may be approximate) */
  rowCount?: number
  /** Sample rows for data-aware analysis */
  samples?: Record<string, any>[]
  /** Relationships to other tables */
  foreignKeys?: ForeignKey[]
}

/**
 * Standard result set from a database query execution.
 */
export interface QueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  durationMs: number
  metadata?: {
    sql: string
    explanation: string
    executiveReport?: string
    visualSuggestions?: GeneratedQuery['visualSuggestions']
  }
}

/**
 * LLM-generated query with its metadata.
 */
export interface GeneratedQuery {
  sql: string
  explanation: string
  executiveReport?: string
  /** True when LLM flagged it cannot generate a reliable query for the request */
  cannotGenerate: boolean
  /** AI-suggested visualization parameters for professional reports */
  visualSuggestions?: {
    title: string
    explanation?: string
    layout?: any[]
    colors?: string[]
    [key: string]: any
  }
}

/**
 * Abstract interface for database-specific adapters.
 * Implementations should handle connection management and dialect-specific queries.
 */
export interface DbAdapter {
  type: DbType
  connection: any
  connect(url: string): Promise<void>
  disconnect(): Promise<void>
  introspect(tables?: string[]): Promise<TableSchema[]>
  discoverTables(): Promise<string[]>
  execute(sql: string): Promise<Record<string, unknown>[]>
}

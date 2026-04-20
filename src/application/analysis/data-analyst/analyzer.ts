import { Logger, withTimeout, TimeoutError } from '../../../infrastructure/index.js'
import { DataSecurityContext, SecurityPolicy } from '../data-security-context.js'
import { DbType, TableSchema, QueryResult, GeneratedQuery } from './types.js'
import { 
  DB_CONNECT_TIMEOUT_MS, 
  DB_QUERY_TIMEOUT_MS, 
  DB_SCHEMA_TIMEOUT_MS, 
  SCHEMA_TABLE_LIMIT 
} from './constants.js'
import { sanitizeUrl, isSafeQuery, parseMongoWhereClause } from './utils.js'
import { 
  introspectPostgres, 
  introspectMySQL, 
  introspectSQLite, 
  introspectMongo 
} from './introspection.js'
import { suggestAnalyses, generateSQL } from './query-gen.js'

/**
 * DataAnalyst — connects to a database, introspects schema, and executes
 * user-approved SELECT queries.
 */
export class DataAnalyst {
  private logger: Logger
  private connection: any = null
  private dbType: DbType | null = null
  private schema: TableSchema[] = []
  private _connectingPromise: Promise<DbType> | null = null
  readonly security: DataSecurityContext

  constructor(logger: Logger, securityPolicy?: Partial<SecurityPolicy>) {
    this.logger = logger
    this.security = new DataSecurityContext(securityPolicy)
  }

  async connect(url: string): Promise<DbType> {
    if (this._connectingPromise) return this._connectingPromise
    this._connectingPromise = this._doConnect(url).finally(() => {
      this._connectingPromise = null
    })
    return this._connectingPromise
  }

  private async _doConnect(url: string): Promise<DbType> {
    this.logger.info(`DataAnalyst: Connecting to ${sanitizeUrl(url)}`)

    try {
      if (url.startsWith('mongodb')) {
        this.dbType = 'mongodb'
        const { MongoClient } = await import('mongodb')
        this.connection = new MongoClient(url, {
          serverSelectionTimeoutMS: DB_CONNECT_TIMEOUT_MS,
          connectTimeoutMS: DB_CONNECT_TIMEOUT_MS,
        })
        await this.connection.connect()

      } else if (url.startsWith('postgres') || url.startsWith('pg')) {
        this.dbType = 'postgresql'
        const knex = (await import('knex')).default
        this.connection = knex({ client: 'pg', connection: url })
        await withTimeout(this.connection.raw('SELECT 1'), DB_CONNECT_TIMEOUT_MS, 'PostgreSQL connect')

      } else if (url.startsWith('mysql')) {
        this.dbType = 'mysql'
        const knex = (await import('knex')).default
        this.connection = knex({ client: 'mysql2', connection: url })
        await withTimeout(this.connection.raw('SELECT 1'), DB_CONNECT_TIMEOUT_MS, 'MySQL connect')

      } else if (url.startsWith('sqlite') || url.endsWith('.db') || url.endsWith('.sqlite')) {
        this.dbType = 'sqlite'
        const filePath = url.replace(/^sqlite:\/\/\//, '')
        const knex = (await import('knex')).default
        this.connection = knex({ client: 'better-sqlite3', connection: { filename: filePath }, useNullAsDefault: true })
        await withTimeout(this.connection.raw('SELECT 1'), DB_CONNECT_TIMEOUT_MS, 'SQLite connect')

      } else {
        throw new Error(`Unsupported database URL scheme.`)
      }
    } catch (err) {
      if (err instanceof TimeoutError) {
        throw new Error(`Database connection timed out after ${DB_CONNECT_TIMEOUT_MS / 1000}s`)
      }
      throw err
    }

    this.logger.info(`DataAnalyst: Connected to ${this.dbType}`)
    return this.dbType!
  }

  async disconnect(): Promise<void> {
    try {
      if (this.dbType === 'mongodb') {
        await this.connection?.close()
      } else {
        await this.connection?.destroy()
      }
    } catch (err) {
      this.logger.warning(`DataAnalyst: disconnect failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async introspectSchema(allowedTables?: string[]): Promise<TableSchema[]> {
    if (!this.connection || !this.dbType) throw new Error('Not connected')

    this.logger.info('DataAnalyst: Introspecting schema...')

    let raw: TableSchema[]
    try {
      switch (this.dbType) {
        case 'postgresql': raw = await withTimeout(introspectPostgres(this.connection), DB_SCHEMA_TIMEOUT_MS, 'schema (postgresql)'); break
        case 'mysql':      raw = await withTimeout(introspectMySQL(this.connection),    DB_SCHEMA_TIMEOUT_MS, 'schema (mysql)');      break
        case 'sqlite':     raw = await withTimeout(introspectSQLite(this.connection),   DB_SCHEMA_TIMEOUT_MS, 'schema (sqlite)');     break
        case 'mongodb':    raw = await withTimeout(introspectMongo(this.connection),    DB_SCHEMA_TIMEOUT_MS, 'schema (mongodb)');    break
      }
    } catch (err) {
      if (err instanceof TimeoutError) {
        throw new Error(`Schema introspection timed out after ${DB_SCHEMA_TIMEOUT_MS / 1000}s`)
      }
      throw err
    }

    if (allowedTables && allowedTables.length > 0) {
      const allowed = new Set(allowedTables.map(t => t.toLowerCase()))
      raw = raw.filter(t => allowed.has(t.name.toLowerCase()))
    }

    if (raw.length > SCHEMA_TABLE_LIMIT) {
      raw = raw.slice(0, SCHEMA_TABLE_LIMIT)
    }

    const { filtered, audit } = this.security.filterSchema(raw)
    this.schema = filtered
    return this.schema
  }

  async discoverTableNames(): Promise<string[]> {
    if (!this.connection || !this.dbType) throw new Error('Not connected')

    switch (this.dbType) {
      case 'postgresql': {
        const { rows } = await this.connection.raw(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
        )
        return rows.map((r: any) => r.table_name as string)
      }
      case 'mysql': {
        const dbName = await this.connection.raw('SELECT DATABASE() AS db')
        const db = dbName[0][0].db
        const [rows] = await this.connection.raw(
          `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`, [db]
        )
        return rows.map((r: any) => r.TABLE_NAME as string)
      }
      case 'sqlite': {
        const rows = await this.connection.select('name').from('sqlite_master').where({ type: 'table' }).whereNot('name', 'like', 'sqlite_%')
        return rows.map((r: any) => r.name as string)
      }
      case 'mongodb': {
        const db = this.connection.db()
        const cols: { name: string }[] = await db.listCollections().toArray()
        return cols.map(c => c.name)
      }
    }
  }

  async suggestAnalyses(): Promise<string[]> {
    return suggestAnalyses(this.schema)
  }

  async generateSQL(userRequest: string): Promise<GeneratedQuery> {
    return generateSQL(userRequest, this.schema, this.dbType, this.security.buildPromptRules())
  }

  async executeQuery(sql: string): Promise<QueryResult & { securityAudit?: string[] }> {
    if (!isSafeQuery(sql)) throw new Error('BLOCKED: Only SELECT statements are permitted.')

    const sqlAudit = this.security.auditSQL(sql)
    if (sqlAudit.wasBlocked) throw new Error(`Security policy blocked this query`)

    const start = Date.now()
    let rows: Record<string, unknown>[] = []

    try {
      if (this.dbType === 'postgresql') {
        const res = await withTimeout<any>(this.connection.raw(sql), DB_QUERY_TIMEOUT_MS, 'SQL query')
        rows = res.rows
      } else if (this.dbType === 'mysql') {
        const [res] = await withTimeout<any[]>(this.connection.raw(sql), DB_QUERY_TIMEOUT_MS, 'SQL query')
        rows = res
      } else if (this.dbType === 'sqlite') {
        rows = await withTimeout<Record<string, unknown>[]>(this.connection.raw(sql), DB_QUERY_TIMEOUT_MS, 'SQL query')
      } else if (this.dbType === 'mongodb') {
        const fromMatch = /FROM\s+(\w+)/i.exec(sql)
        const limitMatch = /LIMIT\s+(\d+)/i.exec(sql)
        if (!fromMatch) throw new Error('MongoDB: could not extract collection name')
        const collName = fromMatch[1]
        const limit = limitMatch ? parseInt(limitMatch[1]) : 100
        const filter = parseMongoWhereClause(sql)
        const docs = await withTimeout<any[]>(this.connection.db().collection(collName).find(filter).limit(limit).toArray(), DB_QUERY_TIMEOUT_MS, 'Mongo find')
        rows = docs.map((d: any) => {
          const flat: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(d)) flat[k] = typeof v === 'object' && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v
          return flat
        })
      }
    } catch (err) {
      if (err instanceof TimeoutError) throw new Error(`Query timed out`)
      throw err
    }

    const columns = rows.length > 0 ? Object.keys(rows[0]) : []
    const raw: QueryResult = { columns, rows, rowCount: rows.length, durationMs: Date.now() - start }
    const { masked, audit: maskAudit } = this.security.maskResult(raw)

    return { ...masked, securityAudit: maskAudit.reasons }
  }

  getSchema(): TableSchema[] { return this.schema }
  getDbType(): DbType | null { return this.dbType }
}

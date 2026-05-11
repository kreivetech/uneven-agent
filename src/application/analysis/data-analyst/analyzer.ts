import * as path from 'path'
import ora from 'ora'
import chalk from 'chalk'
import { Logger, withTimeout, TimeoutError } from '../../../infrastructure/index.js'
import { 
  dbConnect, 
  dbListTables, 
  dbExecuteQuery, 
  dbIntrospect,
  isNativeAvailable 
} from '../../../infrastructure/adapters/bridge.js'
import { DataSecurityContext, SecurityPolicy } from '../data-security/index.js'
import { DbType, TableSchema, QueryResult, GeneratedQuery, DbAdapter } from '../../../interfaces/data-analyst.js'
import { 
  DB_CONNECT_TIMEOUT_MS, 
  DB_QUERY_TIMEOUT_MS,
  DB_SCHEMA_TIMEOUT_MS, 
  SCHEMA_TABLE_LIMIT 
} from './constants.js'
import { sanitizeUrl, isSafeQuery } from '../../../utils/security-helpers.js'
import { 
  introspectPostgres, 
  introspectMySQL, 
  introspectSQLite, 
  introspectMongo 
} from './introspection.js'
import { suggestAnalyses, generateSQL, extractThemeConfig } from './query-gen.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'
import { 
  POSTGRES_DISCOVER_TABLES_QUERY, 
  MYSQL_DISCOVER_TABLES_QUERY, 
  SQLITE_TABLES_QUERY 
} from '../../../utils/db-queries.js'

/**
 * Strategy for SQL databases using Knex
 */
class KnexAdapter implements DbAdapter {
  connection: any = null
  constructor(public type: DbType, private client: string) {}

  async connect(url: string): Promise<void> {
    const knex = (await import('knex')).default
        const config = this.type === 'sqlite' 
      ? { 
          client: this.client, 
          connection: { 
            filename: url.replace(/^sqlite:(\/\/)?/, '') 
          }, 
          useNullAsDefault: true 
        }
      : { client: this.client, connection: url }
    
    this.connection = knex(config)
    await this.connection.raw('SELECT 1')
  }

  async disconnect(): Promise<void> {
    await this.connection?.destroy()
  }

  async introspect(tables?: string[]): Promise<TableSchema[]> {
    switch (this.type) {
      case 'postgresql': return introspectPostgres(this.connection, tables)
      case 'mysql':      return introspectMySQL(this.connection, tables)
      case 'sqlite':     return introspectSQLite(this.connection, tables)
      default: return []
    }
  }

  async discoverTables(): Promise<string[]> {
    if (this.type === 'postgresql') {
      const { rows } = await this.connection.raw(POSTGRES_DISCOVER_TABLES_QUERY)
      return rows.map((r: any) => r.table_name)
    }
    if (this.type === 'mysql') {
      const dbRes = await this.connection.raw('SELECT DATABASE() AS db')
      const [rows] = await this.connection.raw(MYSQL_DISCOVER_TABLES_QUERY, [dbRes[0][0].db])
      return rows.map((r: any) => r.TABLE_NAME)
    }
    const rows = await this.connection.raw(SQLITE_TABLES_QUERY)
    return rows.map((r: any) => r.name)
  }

  async execute(sql: string): Promise<Record<string, unknown>[]> {
    const res = await this.connection.raw(sql)
    if (this.type === 'postgresql') return res.rows
    if (this.type === 'mysql') return res[0]
    return res // sqlite returns rows directly
  }
}

/**
 * Strategy for MongoDB
 */
class MongoAdapter implements DbAdapter {
  type: DbType = 'mongodb'
  connection: any = null

  async connect(url: string): Promise<void> {
    const { MongoClient } = await import('mongodb')
    this.connection = new MongoClient(url, {
      serverSelectionTimeoutMS: DB_CONNECT_TIMEOUT_MS,
      connectTimeoutMS: DB_CONNECT_TIMEOUT_MS,
    })
    await this.connection.connect()
  }

  async disconnect(): Promise<void> {
    await this.connection?.close()
  }

  async introspect(tables?: string[]): Promise<TableSchema[]> {
    return introspectMongo(this.connection, tables)
  }

  async discoverTables(): Promise<string[]> {
    const cols = await this.connection.db().listCollections().toArray()
    return cols.map((c: any) => c.name)
  }

  async execute(sql: string): Promise<Record<string, unknown>[]> {
    const fromMatch = /FROM\s+(\w+)/i.exec(sql)
    const limitMatch = /LIMIT\s+(\d+)/i.exec(sql)
    if (!fromMatch) throw new Error('MongoDB: could not extract collection name')
    
    const collName = fromMatch[1]
    const limit = limitMatch ? parseInt(limitMatch[1]) : 100
    const filter = parseMongoWhereClause(sql)
    
    const docs = await this.connection.db().collection(collName).find(filter).limit(limit).toArray()
    return docs.map((d: any) => {
      const flat: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(d)) {
        flat[k] = typeof v === 'object' && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v
      }
      return flat
    })
  }
}

/**
 * Strategy for Native Rust Database Access
 */
class NativeDbAdapter implements DbAdapter {
  type: DbType = 'postgresql' // Default, will be updated on connect
  connection: any = null

  async connect(url: string): Promise<void> {
    await dbConnect(url)
    // Infer type for local state
    if (url.startsWith('mongodb')) this.type = 'mongodb'
    else if (url.startsWith('postgres') || url.startsWith('pg')) this.type = 'postgresql'
    else if (url.startsWith('mysql')) this.type = 'mysql'
    else if (url.startsWith('sqlite')) this.type = 'sqlite'
  }

  async disconnect(): Promise<void> {
    // Rust handles connection pooling/closing internally or on drop
  }

  async introspect(tables?: string[]): Promise<TableSchema[]> {
    const raw = await dbIntrospect(tables)
    return raw.map(s => ({
      name: s.name,
      columns: s.columns,
      rowCount: s.rowCount,
      samples: s.samplesJson ? JSON.parse(s.samplesJson) : undefined,
      foreignKeys: s.foreignKeys?.map(fk => ({
        column: fk.column,
        referencedTable: fk.referencedTable,
        referencedColumn: fk.referencedColumn,
      }))
    }))
  }

  async discoverTables(): Promise<string[]> {
    return await dbListTables()
  }

  async execute(sql: string): Promise<Record<string, unknown>[]> {
    const raw = await dbExecuteQuery(sql)
    return JSON.parse(raw)
  }
}

/**
 * DataAnalyst — connects to a database, introspects schema, and executes
 * user-approved SELECT queries.
 */
export class DataAnalyst {
  private logger: Logger
  private adapter: DbAdapter | null = null
  private schema: TableSchema[] = []
  private _connectingPromise: Promise<DbType | undefined> | null = null
  readonly security: DataSecurityContext

  private config?: any

  constructor(logger: Logger, config?: any) {
    this.logger = logger
    this.config = config
    this.security = new DataSecurityContext(config?.security)
  }

  async connect(url: string): Promise<DbType | undefined> {
    if (this._connectingPromise) return this._connectingPromise
    
    this._connectingPromise = this._doConnect(url).finally(() => {
      this._connectingPromise = null
    })
    return this._connectingPromise
  }

  private async _doConnect(url: string): Promise<DbType | undefined> {
    // Normalize SQLite relative paths to absolute paths
    if (url.startsWith('sqlite:') || url.startsWith('sqlite://')) {
      const relPath = url.replace(/^sqlite:(\/\/)?/, '')
      if (!path.isAbsolute(relPath) && relPath !== ':memory:') {
        const prefix = url.startsWith('sqlite://') ? 'sqlite://' : 'sqlite:'
        url = `${prefix}${path.resolve(process.cwd(), relPath)}`
      }
    }

    const dbType = this._inferDbType(url)
    const adapter = this._createAdapter(dbType)
    this.adapter = adapter
    
    const config = this.config
    const dbConfig = config.knowledge?.db
    const allowedTables = dbConfig?.allowedTables || dbConfig?.tables || []

    if (allowedTables.length === 0) {
      this.logger.error(`[UE-03000012] Database access blocked: No whitelisted tables found in uneven.config.ts`)
      console.log(chalk.red('\n  [UE-03000012] ✗ Database access restricted.'))
      console.log(chalk.dim('  To analyze your database, you must explicitly list allowed tables in uneven.config.ts.'))
      console.log(chalk.dim('  Example: knowledge: { db: { allowedTables: ["users", "orders"] } }\n'))
      return
    }

    const spinner = ora('Introspecting database...').start()
    let schema: TableSchema[] = []
    try {
      schema = await adapter.introspect(allowedTables)
      spinner.succeed(`Database schema loaded (${schema.length} tables whitelisted)`)
    } catch (error: any) {
      spinner.fail('Introspection failed')
      this.logger.error(`Introspection failed: ${error.message}`)
      throw error
    }
    
    try {
      await this.adapter.connect(url)
      this.logger.info(`DataAnalyst: Connected to ${dbType}`)
      return dbType
    } catch (err) {
      this.adapter = null
      if (err instanceof TimeoutError) {
        throw new Error(`Database connection timed out after ${DB_CONNECT_TIMEOUT_MS / 1000}s`)
      }
      throw err
    }
  }

  async disconnect(): Promise<void> {
    if (!this.adapter) return
    try {
      await this.adapter.disconnect()
    } catch (err) {
      this.logger.warning(`DataAnalyst: disconnect failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.adapter = null
    }
  }

  async introspectSchema(allowedTables?: string[]): Promise<TableSchema[]> {
    if (!this.adapter) throw new Error('Not connected')

    this.logger.info(`DataAnalyst: Introspecting ${this.adapter.type} schema...`)

    try {
      let raw = await withTimeout(this.adapter.introspect(allowedTables), DB_SCHEMA_TIMEOUT_MS, `schema (${this.adapter.type})`)

      if (allowedTables?.length) {
        const allowed = new Set(allowedTables.map(t => t.toLowerCase()))
        raw = raw.filter(t => allowed.has(t.name.toLowerCase()))
      }

      if (raw.length > SCHEMA_TABLE_LIMIT) {
        raw = raw.slice(0, SCHEMA_TABLE_LIMIT)
      }

      const { filtered } = this.security.filterSchema(raw)
      
      // Mask sample rows in the filtered schema
      this.schema = filtered.map(table => {
        if (table.samples?.length) {
          return { 
            ...table, 
            samples: table.samples.map(s => this.security.maskRow(s, table.name)) 
          }
        }
        return table
      })

      // Relationship validation: if multiple tables are selected, they must have at least one relationship
      if (this.schema.length > 1) {
        const hasRelationship = this.schema.some(t => (t.foreignKeys?.length ?? 0) > 0)
        if (!hasRelationship) {
           const tableList = this.schema.map(t => t.name).join(', ')
           throw new Error(`[UE-03000011] No relationships found between selected tables: ${tableList}. Analysis requires related data to generate insights.`)
        }
      }

      return this.schema
    } catch (err) {
      if (err instanceof TimeoutError) {
        throw new Error(`Schema introspection timed out after ${DB_SCHEMA_TIMEOUT_MS / 1000}s`)
      }
      throw err
    }
  }

  async discoverTableNames(): Promise<string[]> {
    if (!this.adapter) throw new Error('Not connected')
    return this.adapter.discoverTables()
  }

  async suggestAnalyses(): Promise<string[]> {
    return suggestAnalyses(this.schema, this.config, this.logger)
  }

  async generateSQL(userRequest: string): Promise<GeneratedQuery> {
    const { getBlindadosLaws } = await import('../../../infrastructure/adapters/bridge.js');
    const blindados = getBlindadosLaws();
    
    this.logger.debug(`SCHEMA SENT TO AI: ${JSON.stringify(this.schema)}`)
    const result = await generateSQL(
        userRequest, 
        this.schema, 
        this.adapter?.type ?? null, 
        this.security.buildPromptRules(blindados), 
        this.config, 
        this.logger
    );
    this.logger.debug(`AI GENERATED SQL: ${result.sql}`)
    return result;
  }

  async extractVisualTheme(userStylePrompt: string, columns: string[]): Promise<any> {
    return extractThemeConfig(userStylePrompt, columns, this.config, this.logger)
  }

  async executeQuery(sql: string): Promise<QueryResult & { securityAudit?: string[] }> {
    if (!this.adapter) throw new Error('Not connected')
    if (!isSafeQuery(sql)) throw new Error('BLOCKED: Only SELECT statements are permitted.')

    const allowedTables = this.schema.map(t => t.name)
    const sqlAudit = this.security.auditSQL(sql, allowedTables)
    if (sqlAudit.wasBlocked) throw new Error(`Security policy blocked this query: ${sqlAudit.reasons.join(', ')}`)

    const start = Date.now()
    try {
      const rows = await withTimeout(this.adapter.execute(sql), DB_QUERY_TIMEOUT_MS, 'SQL query execution')
      
      const result: QueryResult = {
        columns: rows.length > 0 ? Object.keys(rows[0]) : [],
        rows,
        rowCount: rows.length,
        durationMs: Date.now() - start
      }

      const { masked, audit: maskAudit } = this.security.maskResult(result)
      return { ...masked, securityAudit: maskAudit.reasons }
    } catch (err) {
      if (err instanceof TimeoutError) throw new Error(`Query timed out after ${DB_QUERY_TIMEOUT_MS / 1000}s`)
      throw new Error(`[UE-03000008] Database Error: ${sanitizeEngineError(err)}`)
    }
  }

  getSchema(): TableSchema[] { return this.schema }
  getDbType(): DbType | null { return this.adapter?.type ?? null }

  // ── Helper Factory Methods ──────────────────────────────────────────────────

  private _inferDbType(url: string): DbType {
    if (url.startsWith('mongodb')) return 'mongodb'
    if (url.startsWith('postgres') || url.startsWith('pg')) return 'postgresql'
    if (url.startsWith('mysql')) return 'mysql'
    if (url.startsWith('sqlite') || url.endsWith('.db') || url.endsWith('.sqlite')) return 'sqlite'
    throw new Error('Unsupported database URL scheme.')
  }

  private _createAdapter(type: DbType): DbAdapter {
    if (isNativeAvailable() && type !== 'mongodb') { 
        // Only use native for SQL for now as Mongo is not fully implemented in Rust yet
        return new NativeDbAdapter()
    }

    switch (type) {
      case 'postgresql': return new KnexAdapter('postgresql', 'pg')
      case 'mysql':      return new KnexAdapter('mysql', 'mysql2')
      case 'sqlite':     return new KnexAdapter('sqlite', 'better-sqlite3')
      case 'mongodb':    return new MongoAdapter()
      default: throw new Error(`Adapter for ${type} not implemented.`)
    }
  }
}

/**
 * Extract simple equality conditions from a SQL WHERE clause and convert them
 * to a MongoDB filter document.
 */
function parseMongoWhereClause(sql: string): Record<string, unknown> {
  const whereMatch = /WHERE\s+(.+?)(?:\s+(?:ORDER|LIMIT|GROUP|HAVING)\b|$)/is.exec(sql)
  if (!whereMatch) return {}

  const whereClause = whereMatch[1].trim()
  if (/\bOR\b/i.test(whereClause)) return {}

  const filter: Record<string, unknown> = {}
  const conditionRx = /(\w+)\s*=\s*(?:'([^']*)'|"([^"]*)"|(true|false|null|-?\d+(?:\.\d+)?))/gi
  let match: RegExpExecArray | null
  while ((match = conditionRx.exec(whereClause)) !== null) {
    const field = match[1]
    const strVal = match[2] ?? match[3]
    const literalVal = match[4]

    if (strVal !== undefined) {
      filter[field] = strVal
    } else if (literalVal !== undefined) {
      if (literalVal === 'true')  filter[field] = true
      else if (literalVal === 'false') filter[field] = false
      else if (literalVal === 'null')  filter[field] = null
      else filter[field] = parseFloat(literalVal)
    }
  }

  return filter
}

